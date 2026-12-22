// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros } from "@/lib/organizations";
import { capacity, centsText, parseCents, roundDown, type LimitsInfo } from "@/lib/quotes";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
interface Row { id: string; email: string; firstName: string; lastName: string; group: string; limitCents: number | null; spentUsd: number }
interface OrgLimit { limitCents: number | null; daily: number | null; course: number | null; students: Row[] }
const text = (n: number | null) => (n === null ? "" : String(n));

/** Limite IA d'une organisation, exceptions par élève et consommation du mois. */
export default function OrgLimits({ organizationId }: { organizationId: string }) {
  const [site, setSite] = useState<LimitsInfo | null>(null);
  const [data, setData] = useState<OrgLimit | null>(null);
  const [form, setForm] = useState({ limit: "", daily: "", course: "" });
  const [editing, setEditing] = useState<{ id: string; limit: string } | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const next = await adminRequest<OrgLimit>("org-limits", { organizationId });
    setData(next);
    return next;
  }, [organizationId]);
  useEffect(() => {
    Promise.all([adminRequest<LimitsInfo>("limits"), load()])
      .then(([info, own]) => { setSite(info); setForm({ limit: own.limitCents === null ? "" : centsText(own.limitCents), daily: text(own.daily), course: text(own.course) }); })
      .catch((e) => setError(message(e)));
  }, [load]);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const save = (e: FormEvent) => {
    e.preventDefault();
    const limitCents = form.limit.trim() ? parseCents(form.limit) : null;
    if (form.limit.trim() && limitCents === null) return setError("Montant invalide : écrivez par exemple 1 ou 2,50.");
    void act(async () => { await adminRequest("org-limits-save", { organizationId, limitCents, daily: form.daily, course: form.course }); await load(); setSaved(true); });
  };
  const saveStudent = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const limitCents = editing.limit.trim() ? parseCents(editing.limit) : null;
    if (editing.limit.trim() && limitCents === null) return setError("Montant invalide : écrivez par exemple 1 ou 2,50.");
    void act(async () => { await adminRequest("org-student-limit", { organizationId, studentId: editing.id, limitCents }); setEditing(null); await load(); });
  };
  const set = (key: keyof typeof form) => ({ className: "lexora-admin-input", value: form[key], onChange: (e: { target: { value: string } }) => { setForm({ ...form, [key]: e.target.value }); setSaved(false); } });

  const alert = error && <p role="alert" className="lexora-notice adm-flush">{error}</p>;
  if (!site || !data) return alert || <p className="lexora-muted" role="status">Chargement des limites…</p>;
  const orgCents = data.limitCents ?? site.defaultCents;
  const limitOf = (s: Row) => s.limitCents ?? orgCents;
  const spent = (s: Row) => s.spentUsd * site.eurPerUsd * 100;
  const typed = form.limit.trim() ? parseCents(form.limit) : site.defaultCents;
  const preview = typed === null ? null : capacity(typed, site.costs.explain, Number(form.daily) || site.daily);
  const query = search.trim().toLowerCase();
  const visible = data.students.filter((s) => `${s.firstName} ${s.lastName} ${s.email} ${s.group}`.toLowerCase().includes(query));
  return <>
    {alert}
    <div className="adm-stats">
      <div className="adm-stat adm-stat--money" data-tone="lime"><strong>{euros(data.students.reduce((sum, s) => sum + spent(s), 0))}</strong><span>utilisés ce mois-ci</span></div>
      <div className="adm-stat adm-stat--money"><strong>{euros(data.students.reduce((sum, s) => sum + limitOf(s), 0))}</strong><span>maximum par mois</span></div>
      <div className="adm-stat adm-stat--money"><strong>{euros(orgCents)}</strong><span>par élève et par mois</span></div>
    </div>
    <form className="lexora-card adm-stack" onSubmit={save}>
      <h2 className="adm-flush">Limite de cette organisation</h2>
      <div className="adm-fields">
        <label>Budget IA par élève et par mois (€)<input {...set("limit")} inputMode="decimal" placeholder={`Comme le site (${centsText(site.defaultCents)})`} /></label>
        <label>Explications et questions par jour<input {...set("daily")} type="number" min={1} max={500} placeholder={`Comme le site (${site.daily})`} /></label>
        <label>Mini-cours par jour<input {...set("course")} type="number" min={1} max={500} placeholder={`Comme le site (${site.course})`} /></label>
      </div>
      {preview && <p className="lexora-subtle adm-flush" role="status">Chaque élève aura environ {roundDown(preview.count).toLocaleString("fr-FR")} explications par mois.{preview.cappedByDay && " C'est la limite par jour qui bloque en premier : augmentez-la aussi si l'école paie un budget plus élevé."}</p>}
      <div className="adm-actions">
        {saved && <span role="status" className="adm-tag" data-tone="ok">Enregistré</span>}
        <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
      </div>
    </form>
    <section className="lexora-card" aria-label="Consommation par élève">
      {data.students.length === 0 ? <p className="lexora-muted adm-flush">Importez des élèves pour suivre leur consommation.</p> : <>
        <div className="adm-filters"><input className="lexora-admin-input" type="search" aria-label="Rechercher un élève" placeholder="Rechercher un élève ou une classe…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        {visible.length === 0 && <p className="lexora-muted adm-flush">Aucun élève ne correspond à cette recherche.</p>}
        {visible.map((s) => {
          const limit = limitOf(s), used = spent(s), share = limit ? Math.min(100, (used / limit) * 100) : 0;
          return (
            <div key={s.id} className="adm-row">
              <div className="adm-row-main"><strong className="adm-break">{`${s.firstName} ${s.lastName}`.trim() || s.email}</strong><span className="lexora-subtle adm-break">{s.email}{s.group && ` · ${s.group}`}</span></div>
              {editing?.id === s.id ? (
                <form className="adm-inline" onSubmit={saveStudent}>
                  <label>Limite de cet élève (€)<input className="lexora-admin-input" autoFocus inputMode="decimal" placeholder={`Comme l'organisation (${centsText(orgCents)})`} value={editing.limit} onChange={(e) => setEditing({ id: s.id, limit: e.target.value })} /></label>
                  <button className="lexora-primary" disabled={busy}>Enregistrer</button>
                  <button type="button" className="adm-btn" onClick={() => setEditing(null)}>Annuler</button>
                </form>
              ) : <>
                <div className="adm-usage"><span>{euros(used)} sur {euros(limit)}</span><div className="adm-meter" data-tone={share >= 90 ? "warn" : undefined}><span style={{ width: `${share}%` }} /></div></div>
                {s.limitCents !== null && <span className="adm-tag">Limite personnelle</span>}
                <button type="button" className="adm-btn" disabled={busy} aria-label={`Changer la limite de ${s.email}`} onClick={() => setEditing({ id: s.id, limit: s.limitCents === null ? "" : centsText(s.limitCents) })}>Changer la limite</button>
              </>}
            </div>
          );
        })}
      </>}
    </section>
  </>;
}
