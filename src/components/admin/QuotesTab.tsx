// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros, frDate, type Organization } from "@/lib/organizations";
import { QUOTE_STATUS, quoteTotals, type LimitsInfo, type Offer, type Quote, type QuoteData, type QuoteSettings, type QuoteStatus } from "@/lib/quotes";
import QuoteEditor from "./QuoteEditor";
import QuoteOffers from "./QuoteOffers";
import QuoteSettingsForm from "./QuoteSettingsForm";
import QuoteSheet from "./QuoteSheet";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Edit = { id: string | null; organizationId: string | null; data: QuoteData | null; offer?: Offer | null };
/** Arrivée depuis le simulateur : faire un devis à ce budget, ou l'ajouter aux offres. */
export interface QuoteStart { mode: "quote" | "offer"; cents: number }

/** Devis : liste, création selon l'école, aperçu imprimable et paramètres des entreprises émettrices. */
export default function QuotesTab({ start }: { start?: QuoteStart }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [settings, setSettings] = useState<QuoteSettings | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [limits, setLimits] = useState<LimitsInfo | null>(null);
  const [view, setView] = useState<"list" | "settings">("list");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // Ouvre l'ajout d'offre une seule fois, à l'arrivée depuis le simulateur.
  const [addCents, setAddCents] = useState(start?.mode === "offer" ? start.cents : undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const data = await adminRequest<{ quotes: Quote[]; settings: QuoteSettings }>("quotes");
    setQuotes(data.quotes);
    setSettings(data.settings);
    return data.settings;
  }, []);
  useEffect(() => {
    Promise.all([load(), adminRequest<{ organizations: Organization[] }>("org-list").then((d) => setOrganizations(d.organizations)), adminRequest<LimitsInfo>("limits").then((l) => { setLimits(l); return l; })])
      .then(([s, , l]) => {
        if (start?.mode !== "quote") return;
        const known = s.offers.find((o) => o.limitCents === start.cents);
        setEdit({ id: null, organizationId: null, data: null, offer: known ?? { name: "", limitCents: start.cents, feeCents: s.feeCents, daily: l.daily } });
      })
      .catch((e) => setError(message(e)));
  }, [load, start]);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const setStatus = (q: Quote, status: QuoteStatus) => void act(async () => { await adminRequest("quote-status", { quoteId: q.id, status }); await load(); });
  const create = (offer: Offer | null) => { setAddCents(undefined); setEdit({ id: null, organizationId: null, data: null, offer }); };
  /** L'école obtient ce que dit le devis ; ses mini-cours par jour ne changent pas. */
  const applyLimits = (q: Quote) => void act(async () => {
    const own = await adminRequest<{ daily: number | null; course: number | null }>("org-limits", { organizationId: q.organizationId });
    await adminRequest("org-limits-save", { organizationId: q.organizationId, limitCents: q.data.limitCents, daily: q.data.daily ?? own.daily, course: own.course });
    setNotice("Les limites du devis sont appliquées à l'école.");
  });
  const remove = (q: Quote) => {
    if (window.confirm(`Supprimer définitivement le brouillon ${q.number} ?`)) void act(async () => { await adminRequest("quote-delete", { quoteId: q.id }); setOpen(null); await load(); });
  };

  const alert = error && <p role="alert" className="lexora-notice adm-flush">{error}</p>;
  if (!quotes || !settings || !limits) return alert || <p className="lexora-muted" role="status">Chargement des devis…</p>;

  if (edit) return <QuoteEditor initial={edit.data} offer={edit.offer ?? null} organizationId={edit.organizationId} quoteId={edit.id} settings={settings} organizations={organizations} limits={limits}
    onCancel={() => setEdit(null)} onSaved={async (id) => { await load(); setEdit(null); setNotice(""); setOpen(id); }} />;

  const current = quotes.find((q) => q.id === open);
  if (current) return <QuoteSheet quote={current} busy={busy} error={error} notice={notice} onBack={() => { setOpen(null); setError(""); setNotice(""); }}
    onApply={current.organizationId ? () => applyLimits(current) : undefined} onStatus={(s) => setStatus(current, s)}
    onEdit={() => setEdit({ id: current.id, organizationId: current.organizationId, data: current.data })}
    onDuplicate={() => setEdit({ id: null, organizationId: current.organizationId, data: current.data })} onDelete={() => remove(current)} />;

  const total = (status: QuoteStatus) => quotes.filter((q) => q.status === status).reduce((sum, q) => sum + quoteTotals(q.data).total, 0);
  return (
    <div className="adm-stack">
      <div className="adm-views" role="group" aria-label="Sections des devis">
        <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>Devis</button>
        <button type="button" aria-pressed={view === "settings"} onClick={() => { setAddCents(undefined); setView("settings"); }}>Paramètres</button>
      </div>
      {alert}
      {view === "settings" ? <QuoteSettingsForm settings={settings} onSaved={setSettings} /> : <>
        <QuoteOffers settings={settings} limits={limits} addCents={addCents} onSaved={setSettings} onChoose={(offer) => create(offer)} />
        {quotes.length === 0 ? (
        <section className="lexora-card adm-empty"><h2>Aucun devis</h2><p className="lexora-muted">Choisissez une offre ci-dessus, ou partez d'un devis libre.</p><button type="button" className="lexora-primary" onClick={() => create(null)}>Créer un devis libre</button></section>
      ) : <>
        <div className="adm-stats">
          <div className="adm-stat adm-stat--money" data-tone="lime"><strong>{euros(total("accepted"))}</strong><span>acceptés</span></div>
          <div className="adm-stat adm-stat--money"><strong>{euros(total("sent"))}</strong><span>en attente de réponse</span></div>
          <div className="adm-stat adm-stat--money"><strong>{euros(total("draft"))}</strong><span>en brouillon</span></div>
        </div>
        <section className="lexora-card" aria-label="Liste des devis">
          <div className="adm-toolbar"><button type="button" className="lexora-primary" onClick={() => create(null)}>Créer un devis libre</button></div>
          {quotes.map((q) => (
            <div key={q.id} className="adm-row">
              <div className="adm-row-main"><strong className="adm-break">{q.data.client.name}</strong><span className="lexora-subtle">{q.number} · du {frDate(q.data.issuedOn)} · {q.data.students} élève{q.data.students > 1 ? "s" : ""} pendant {q.data.months} mois</span></div>
              <strong className="adm-amount">{euros(quoteTotals(q.data).total)}</strong>
              <span className="adm-tag" data-tone={q.status === "accepted" ? "ok" : q.status === "refused" ? "warn" : undefined}>{QUOTE_STATUS[q.status]}</span>
              <button type="button" className="adm-btn" aria-label={`Ouvrir le devis ${q.number}`} onClick={() => { setAddCents(undefined); setOpen(q.id); }}>Ouvrir</button>
            </div>
          ))}
        </section>
        </>}
      </>}
    </div>
  );
}
