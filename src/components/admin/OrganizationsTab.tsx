// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { downloadFile } from "@/lib/bank/template";
import { BILLING_LABELS, STATUS_LABELS, billingOf, contractAlert, euros, organizationsFile, today, type Billing, type Organization } from "@/lib/organizations";
import type { OrgSection } from "@/lib/overview";
import OrganizationView from "./OrganizationView";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const plural = (n: number, word: string) => `${n.toLocaleString("fr-FR")} ${word}${n > 1 ? "s" : ""}`;

/** Organisations clientes : liste, puis fiche d'une organisation (`start` : fiche à ouvrir en arrivant). */
export default function OrganizationsTab({ start, onChange }: { start?: { id: string; section: OrgSection }; onChange: () => Promise<void> }) {
  const [organizations, setOrganizations] = useState<Organization[] | null>(null);
  const [selected, setSelected] = useState<string | null>(start?.id ?? null);
  const [name, setName] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [billing, setBilling] = useState<Billing | "">("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setOrganizations((await adminRequest<{ organizations: Organization[] }>("org-list")).organizations);
    } catch (e) {
      setOrganizations((current) => current ?? []);
      setError(message(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { organization } = await adminRequest<{ organization: { id: string } }>("org-create", { name });
      setName(null);
      await load();
      setSelected(organization.id);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const all = useMemo(() => organizations ?? [], [organizations]);
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return all.filter((o) => (!billing || billingOf(o) === billing) && (!status || o.status === status) && `${o.name} ${o.contactName} ${o.contactEmail}`.toLowerCase().includes(query));
  }, [all, search, billing, status]);

  const current = all.find((o) => o.id === selected);
  if (start && selected === start.id && organizations === null) return <p className="lexora-muted" role="status">Chargement…</p>;
  if (current) return <OrganizationView key={current.id} start={current.id === start?.id ? start.section : undefined} organization={current} onBack={() => setSelected(null)} onChange={async () => { await load(); void onChange(); }} />;

  return (
    <div className="adm-stack">
      {name === null ? <div className="adm-orghead"><span className="lexora-subtle adm-row-main">Une organisation est créée toute seule quand une école valide son devis.</span><button type="button" className="lexora-secondary" onClick={() => setName("")}>Nouvelle organisation</button></div> : (
        <form className="lexora-card adm-inline" onSubmit={create}>
          <label>Nom de l'organisation
            <input className="lexora-admin-input" required autoFocus minLength={2} maxLength={120} placeholder="Ex : Lycée Pasteur, IUT de Lille…" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="lexora-primary" disabled={busy}>{busy ? "Création…" : "Créer"}</button>
          <button type="button" className="adm-btn" onClick={() => setName(null)}>Annuler</button>
        </form>
      )}
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {organizations === null ? <p className="lexora-muted" role="status">Chargement…</p> : all.length === 0 ? (
        !error && <section className="lexora-card adm-empty"><h2>Aucune organisation</h2><p className="lexora-muted">Créez une école ou une entreprise, ou attendez qu'une école valide son devis.</p></section>
      ) : <>
        <div className="adm-filters adm-flush" role="search">
          <input className="lexora-admin-input" type="search" aria-label="Rechercher une organisation" placeholder="Rechercher une organisation ou un contact…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="lexora-admin-input" aria-label="Filtrer par paiement" value={billing} onChange={(e) => setBilling(e.target.value as Billing | "")}>
            <option value="">Tous les paiements</option>{Object.entries(BILLING_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select className="lexora-admin-input" aria-label="Filtrer par statut" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Tous les statuts</option>{Object.entries(STATUS_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        {visible.length === 0 && <p className="lexora-muted adm-flush">Aucune organisation ne correspond à ces filtres.</p>}
        <div className="adm-orgs">
          {visible.map((o) => {
            const state = billingOf(o);
            const alert = contractAlert(o);
            return (
              <button key={o.id} type="button" className="adm-org" onClick={() => { setError(""); setSelected(o.id); }}>
                <span className="adm-avatar" aria-hidden="true">{o.name[0].toUpperCase()}</span>
                <strong>{o.name}</strong>
                <span className="lexora-subtle">{o.seats ? `${o.students} / ${plural(o.seats, "place")}` : plural(o.students, "élève")}{o.groups > 0 && ` · ${plural(o.groups, "classe")}`}</span>
                <span className="adm-tags">
                  <span className="adm-tag" data-tone={state === "late" || state === "declared" ? "warn" : state === "paid" ? "ok" : undefined}>{BILLING_LABELS[state]}{state === "late" ? ` · ${euros(o.lateCents)}` : state === "declared" ? ` · ${euros(o.declaredCents)}` : state === "pending" ? ` · ${euros(o.pendingCents)}` : ""}</span>
                  {o.status !== "active" && <span className="adm-tag">{STATUS_LABELS[o.status]}</span>}
                </span>
                {alert && <span className="adm-alert">{alert}</span>}
              </button>
            );
          })}
        </div>
        <div><button type="button" className="adm-btn" disabled={!visible.length} onClick={() => { const f = organizationsFile(visible); downloadFile(`organisations-${today()}.xlsx`, f.bytes as BlobPart, f.type); }}>Exporter la liste (Excel)</button></div>
      </>}
    </div>
  );
}
