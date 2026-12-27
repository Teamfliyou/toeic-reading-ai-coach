// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros, frDate, type Organization } from "@/lib/organizations";
import { accessMailto, isExpired, offerFor, QUOTE_STATUS, quoteTotals, requestStep, type LimitsInfo, type Offer, type Quote, type QuoteData, type QuoteRequest, type QuoteSettings, type QuoteStatus, type RequestStatus, type SitePricing } from "@/lib/quotes";
import { trackingUrl } from "@/lib/activation";
import CopyButton from "./CopyButton";
import PricingForm from "./PricingForm";
import QuoteEditor from "./QuoteEditor";
import QuoteOffers from "./QuoteOffers";
import QuoteRequests from "./QuoteRequests";
import QuoteSettingsForm from "./QuoteSettingsForm";
import QuoteSheet from "./QuoteSheet";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Edit = { id: string | null; organizationId: string | null; data: QuoteData | null; offer?: Offer | null; request?: QuoteRequest };
type Stage = "requests" | "all" | QuoteStatus;
/** Arrivée depuis le simulateur : faire un devis à ce budget, ou l'ajouter aux offres. */
export type QuoteStart = { mode: "quote" | "offer"; cents: number } | { mode: "settings" };

/** Devis : demandes à traiter, suivi par étape, création, aperçu imprimable, offres et entreprise émettrice. */
export default function QuotesTab({ start, onChange }: { start?: QuoteStart; onChange: () => Promise<void> }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [settings, setSettings] = useState<QuoteSettings | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [limits, setLimits] = useState<LimitsInfo | null>(null);
  const [view, setView] = useState<"list" | "offers" | "pricing" | "settings">(start?.mode === "offer" ? "offers" : start?.mode === "settings" ? "settings" : "list");
  const [stage, setStage] = useState<Stage | null>(null);
  const [requests, setRequests] = useState<QuoteRequest[]>([]);
  const [pricing, setPricing] = useState<SitePricing | null>(null);
  // Lien à transmettre à l'école ; affiché une seule fois.
  const [access, setAccess] = useState<{ request: QuoteRequest; url: string; title: string; overBudget: boolean } | null>(null);
  const [requestsError, setRequestsError] = useState("");
  // Brouillon ouvert avant de compléter l'entreprise : il est mis à jour, puis rouvert.
  const [completing, setCompleting] = useState<Quote | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // Ouvre l'ajout d'offre une seule fois, à l'arrivée depuis le simulateur.
  const [addCents, setAddCents] = useState(start?.mode === "offer" ? start.cents : undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const data = await adminRequest<{ quotes: Quote[]; settings: QuoteSettings; requests: QuoteRequest[]; requestsError: string; pricing: SitePricing }>("quotes");
    setPricing(data.pricing);
    setRequests(data.requests);
    setRequestsError(data.requestsError);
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

  async function act(run: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError("");
    try { await run(); void onChange(); return true; } catch (e) { setError(message(e)); return false; } finally { setBusy(false); }
  }
  const addRequest = (request: object) => act(async () => { await adminRequest("quote-request-save", request); await load(); });
  const requestStatus = (r: QuoteRequest, status: RequestStatus) => void act(async () => { await adminRequest("quote-request-status", { requestId: r.id, status }); await load(); });
  const showLink = (request: QuoteRequest, token: string, title: string, limitCents = 0) => setAccess({
    request, title, url: trackingUrl(window.location.origin, token),
    overBudget: Boolean(limits && limitCents && limits.maxCents + limitCents * (request.students ?? 0) > limits.siteEffectiveCents),
  });
  const acceptRequest = (r: QuoteRequest) => {
    if (!window.confirm(r.organizationId ? `Accepter la demande de ${r.client} ? Le devis s'affichera dans son espace, où l'école pourra le valider.` : `Accepter la demande de ${r.client} ? Vérifiez que ${r.contact || "cette personne"} (${r.email}) représente bien l'établissement : cette personne pourra valider le devis et ouvrir l'espace de l'école.`)) return;
    void act(async () => {
      const { number, token } = await adminRequest<{ number: string; token: string }>("quote-request-accept", { requestId: r.id });
      if (r.organizationId) setNotice(`Demande acceptée, devis ${number} créé. ${r.client} le voit dans son espace.`);
      else showLink(r, token, `Demande acceptée, devis ${number} créé.`, offerFor(r.priceCents ?? 0, pricing?.aiPct ?? 0, limits?.costs.explain ?? 0).limitCents);
      setStage("requests");
      await load();
    });
  };
  const refuseRequest = (r: QuoteRequest, reply: string) => act(async () => { await adminRequest("quote-request-refuse", { requestId: r.id, reply }); setStage("requests"); await load(); });
  const linkRequest = (r: QuoteRequest) => void act(async () => { showLink(r, (await adminRequest<{ token: string }>("quote-request-link", { requestId: r.id })).token, "Nouveau lien créé."); });
  const quoteRequest = (request: QuoteRequest) => setEdit({ id: null, organizationId: request.organizationId, data: null, request,
    offer: request.priceCents !== null && pricing && limits ? offerFor(request.priceCents, pricing.aiPct, limits.costs.explain) : null });
  const removeRequest = (r: QuoteRequest) => {
    if (window.confirm(`Supprimer définitivement la demande de ${r.client} ?`)) void act(async () => { await adminRequest("quote-request-delete", { requestId: r.id }); await load(); });
  };
  /** L'entreprise complétée est reprise dans le brouillon d'où l'on vient. */
  async function companySaved(next: QuoteSettings) {
    setSettings(next);
    const q = completing;
    const company = q && (next.companies.find((c) => c.name === q.data.company.name) ?? next.companies[0]);
    if (!q || !company) return;
    if (await act(async () => { await adminRequest("quote-save", { quoteId: q.id, organizationId: q.organizationId, quote: { ...q.data, company } }); await load(); })) {
      setCompleting(null);
      setView("list");
      setNotice("Votre entreprise est à jour sur ce devis.");
      setOpen(q.id);
    }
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
  if (!quotes || !settings || !limits || !pricing) return alert || <p className="lexora-muted" role="status">Chargement des devis…</p>;

  if (edit) return <QuoteEditor initial={edit.data} offer={edit.offer ?? null} orgCents={edit.request && edit.request.purpose !== "seats" ? pricing.orgCents : 0} dueDays={pricing.dueDays} organizationId={edit.organizationId} quoteId={edit.id} settings={settings} organizations={organizations} limits={limits} request={edit.request}
    onCancel={() => setEdit(null)} onSaved={async (id, warning, token) => {
      const request = edit.request;
      await load();
      setEdit(null); setNotice(""); setError(warning); setStage(null);
      if (request && token) showLink(request, token, "Devis proposé."); else setOpen(id);
    }} />;

  const current = quotes.find((q) => q.id === open);
  if (current) return <QuoteSheet quote={current} busy={busy} error={error} notice={notice} onBack={() => { setOpen(null); setError(""); setNotice(""); }}
    onComplete={() => { setCompleting(current); setOpen(null); setNotice(""); setView("settings"); }} onApply={current.organizationId ? () => applyLimits(current) : undefined} onStatus={(s) => setStatus(current, s)}
    onEdit={() => setEdit({ id: current.id, organizationId: current.organizationId, data: current.data })}
    onDuplicate={() => setEdit({ id: null, organizationId: current.organizationId, data: current.data })} onDelete={() => remove(current)} />;

  const waiting = requests.filter((r) => requestStep(r) === "todo").length;
  const count = (status: QuoteStatus) => quotes.filter((q) => q.status === status).length;
  const total = (status: QuoteStatus) => quotes.filter((q) => q.status === status).reduce((sum, q) => sum + quoteTotals(q.data).total, 0);
  const shown: Stage = stage ?? (waiting > 0 || quotes.length === 0 ? "requests" : "all");
  const listed = shown === "all" ? quotes : quotes.filter((q) => q.status === shown);
  const stages: [Stage, string, number][] = [
    ["requests", "Demandes à traiter", waiting], ["draft", "À envoyer", count("draft")], ["sent", "En attente de réponse", count("sent")],
    ["accepted", "Acceptés", count("accepted")], ["refused", "Refusés", count("refused")], ["all", "Tous les devis", quotes.length],
  ];
  const go = (next: typeof view) => { setAddCents(undefined); setCompleting(null); setNotice(""); setView(next); };
  return (
    <div className="adm-stack">
      <div className="adm-orghead">
        <div className="adm-views" role="group" aria-label="Sections des devis">
          <button type="button" aria-pressed={view === "list"} onClick={() => go("list")}>Suivi</button>
          <button type="button" aria-pressed={view === "offers"} onClick={() => go("offers")}>Offres et prix</button>
          <button type="button" aria-pressed={view === "pricing"} onClick={() => go("pricing")}>Tarifs du site</button>
          <button type="button" aria-pressed={view === "settings"} onClick={() => go("settings")}>Mon entreprise</button>
        </div>
        <button type="button" className="lexora-primary adm-push" onClick={() => create(null)}>Créer un devis</button>
      </div>
      {alert}
      {notice && <p role="status" className="adm-success adm-flush">{notice}</p>}
      {access && <div role="status" className="adm-success adm-stack">
        <span className="adm-row-main"><strong>{access.title}</strong><span>{access.request.client} voit la réponse sur sa page de suivi. Vous pouvez aussi lui envoyer ce lien : <code className="adm-break">{access.url}</code></span></span>
        {access.overBudget && <span>Avec cette école, le budget IA promis aux élèves dépasse le plafond mensuel du site. Augmentez-le dans « Limites et coûts » avant qu'elle commence.</span>}
        <span className="adm-row-actions"><a className="lexora-secondary" href={accessMailto(access.request, access.url)}>Préparer l'e-mail</a><CopyButton text={access.url} /><button type="button" className="adm-btn" onClick={() => setAccess(null)}>Fermer</button></span>
      </div>}
      {view === "pricing" ? <PricingForm pricing={pricing} limits={limits} onSaved={setPricing} /> : view === "settings" ? <QuoteSettingsForm settings={settings} start={completing?.data.company} onSaved={(s) => void companySaved(s)} />
        : view === "offers" ? <QuoteOffers settings={settings} limits={limits} addCents={addCents} onSaved={setSettings} onChoose={(offer) => create(offer)} /> : <>
        <div className="adm-stats">
          <div className="adm-stat adm-stat--money" data-tone="lime"><strong>{euros(total("accepted"))}</strong><span>acceptés</span></div>
          <div className="adm-stat adm-stat--money"><strong>{euros(total("sent"))}</strong><span>en attente de réponse</span></div>
          <div className="adm-stat adm-stat--money"><strong>{euros(total("draft"))}</strong><span>à envoyer</span></div>
        </div>
        <div className="adm-choices" role="group" aria-label="Étapes">
          {stages.map(([id, label, n]) => <button key={id} type="button" className="adm-btn" aria-pressed={shown === id} onClick={() => setStage(id)}>{label} ({n})</button>)}
        </div>
        {shown === "requests" ? (requestsError ? <p role="alert" className="lexora-notice adm-flush">{requestsError}</p>
          : <QuoteRequests requests={requests} orgCents={pricing.orgCents} busy={busy} onAdd={addRequest} onStatus={requestStatus} onDelete={removeRequest}
            onAccept={acceptRequest} onRefuse={refuseRequest} onLink={linkRequest} onOpen={(id) => { setNotice(""); setOpen(id); }} onQuote={quoteRequest} />)
        : <section className="lexora-card" aria-label="Liste des devis">
          {listed.length === 0 && <p className="lexora-muted adm-flush">Aucun devis à cette étape.</p>}
          {listed.map((q) => (
            <div key={q.id} className="adm-row" role="group" aria-label={`Devis ${q.number}`}>
              <div className="adm-row-main"><strong className="adm-break">{q.data.client.name}</strong><span className="lexora-subtle">{q.number} · du {frDate(q.data.issuedOn)} · {q.data.students} élève{q.data.students > 1 ? "s" : ""} pendant {q.data.months} mois{q.status === "sent" && ` · valable jusqu'au ${frDate(q.data.validUntil)}`}</span></div>
              <strong className="adm-amount">{euros(quoteTotals(q.data).total)}</strong>
              <span className="adm-tag" data-tone={q.status === "accepted" ? "ok" : q.status === "refused" || isExpired(q) ? "warn" : undefined}>{isExpired(q) ? "À relancer" : QUOTE_STATUS[q.status]}</span>
              <div className="adm-row-actions">
                {q.status === "sent" && <>
                  <button type="button" className="adm-btn" disabled={busy} aria-label={`Marquer le devis ${q.number} accepté`} onClick={() => setStatus(q, "accepted")}>Accepté</button>
                  <button type="button" className="adm-btn" disabled={busy} aria-label={`Marquer le devis ${q.number} refusé`} onClick={() => setStatus(q, "refused")}>Refusé</button>
                </>}
                <button type="button" className="adm-btn" aria-label={`Ouvrir le devis ${q.number}`} onClick={() => { setNotice(""); setOpen(q.id); }}>Ouvrir</button>
              </div>
            </div>
          ))}
        </section>}
      </>}
    </div>
  );
}
