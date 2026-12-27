// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { euros, frDate } from "@/lib/organizations";
import { installments, PURPOSE_LABELS, SCHEDULE_LABELS, type Schedule } from "@/lib/quotes";
import { priceSummary, schoolRequest, type School, type SchoolOverview, type SchoolRequest } from "@/lib/school";
import { usePricing } from "@/lib/usePricing";
import { SimulatorLoader } from "@/pages/QuoteRequest";
import { QuoteSummary } from "@/pages/Tracking";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const DONE: Record<string, string> = { open: "Validé", refused: "Refusé", declined: "Refusé", cancelled: "Annulé", expired: "Expiré" };

/** Contrat en cours, ajout de places et renouvellement : l'école fait son devis et le valide ici. */
export default function SchoolContract({ school, data, onChange }: { school: School; data: SchoolOverview; onChange: () => Promise<void> }) {
  const [mode, setMode] = useState<"" | "seats" | "renew">("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pricing = usePricing();
  const current = data.requests.find((r) => r.state === "pending" || r.state === "proposal");
  const past = data.requests.filter((r) => r !== current);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  /** Les erreurs remontent au formulaire, qui les affiche. */
  async function send(purpose: "seats" | "renew", body: object) {
    const { answered } = await schoolRequest<{ answered: boolean }>("quote-request", { organizationId: school.id, purpose, ...body });
    await onChange();
    setMode("");
    setNotice(answered ? "Votre devis est prêt. Vérifiez-le, puis validez-le." : "Votre demande est envoyée. La réponse s'affichera ici.");
    window.scrollTo(0, 0);
  }
  const accept = (r: SchoolRequest) => void act(async () => { await schoolRequest("quote-accept", { organizationId: school.id, requestId: r.id, agree: true }); await onChange(); setNotice(r.purpose === "seats" ? "Vos nouvelles places sont disponibles." : "Votre contrat est renouvelé."); });
  const cancel = (r: SchoolRequest) => {
    if (window.confirm(r.state === "proposal" ? "Refuser ce devis ? Vous pourrez en refaire un ensuite." : "Annuler votre demande ?")) void act(async () => { await schoolRequest("quote-cancel", { organizationId: school.id, requestId: r.id }); await onChange(); });
  };

  if (mode) return <>
    <div><button type="button" className="adm-back" onClick={() => setMode("")}>← Mon contrat</button></div>
    {mode === "seats" && data.extend ? <SeatsForm extend={data.extend} instant={data.instant} onSend={(body) => send("seats", body)} />
      : <div className="site"><h2 className="adm-flush">Renouveler le contrat</h2><p className="lexora-muted">{school.endsOn ? `Le nouveau contrat prend la suite de l'actuel, qui se termine le ${frDate(school.endsOn)}. Le nombre de places choisi s'applique dès la validation.` : "Le contrat commence dès la validation."}</p>
        <SimulatorLoader {...pricing} school={{ name: school.name, students: school.seats ?? school.students, instant: data.instant, onSend: (body) => send("renew", body) }} /></div>}
  </>;
  return <>
    {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
    {notice && <p role="status" className="adm-success">{notice}</p>}
    {current && <div className="track track--inline">
      {current.quote ? <><h2 className="adm-flush">{PURPOSE_LABELS[current.purpose]} : devis à valider</h2><QuoteSummary quote={current.quote} /><Accept request={current} busy={busy} onAccept={() => accept(current)} onRefuse={() => cancel(current)} /></>
        : <section className="lexora-card"><h2>{PURPOSE_LABELS[current.purpose]} : demande envoyée</h2><p className="lexora-muted">{current.students} {current.purpose === "seats" ? "places en plus" : "élèves"} pendant {current.months} mois, le {frDate(current.createdAt)}. La réponse s'affichera ici.</p><div><button type="button" className="adm-btn" disabled={busy} onClick={() => cancel(current)}>Annuler ma demande</button></div></section>}
    </div>}
    {!current && <section className="adm-plan adm-orghead" aria-label="Faire évoluer le contrat">
      <div className="adm-row-main"><h2 className="adm-flush">Faire évoluer votre contrat</h2><p>{data.instant ? "Faites votre devis ici : il s'affiche aussitôt et vous le validez en ligne." : "Faites votre devis ici : la réponse s'affiche sur cette page et vous validez en ligne."}</p></div>
      <div className="adm-row-actions">{data.extend && <button type="button" className="lexora-primary" onClick={() => { setNotice(""); setMode("seats"); }}>Ajouter des places</button>}<button type="button" className="lexora-secondary" onClick={() => { setNotice(""); setMode("renew"); }}>{school.quote ? "Renouveler" : "Faire un devis"}</button></div>
    </section>}
    {school.quote ? <div className="track track--inline"><QuoteSummary quote={school.quote} /></div> : <section className="lexora-card"><p className="lexora-muted adm-flush">Aucun devis en ligne pour votre contrat actuel.</p></section>}
    {past.length > 0 && <section className="lexora-card" aria-label="Historique"><h2>Demandes précédentes</h2>{past.map((r) => (
      <div key={r.id} className="adm-row"><div className="adm-row-main"><strong>{PURPOSE_LABELS[r.purpose]}</strong><span className="lexora-subtle">{frDate(r.createdAt)} · {r.quote ? `devis ${r.quote.number}, ` : ""}{r.students} {r.purpose === "seats" ? "places" : "élèves"}, {r.months} mois</span>{r.reply && <span className="quote-lines">{r.reply}</span>}</div>
        {r.quote && <strong className="adm-amount">{euros(priceSummary(r.quote).total)}</strong>}<span className="adm-tag" data-tone={r.state === "open" ? "ok" : undefined}>{DONE[r.state]}</span></div>
    ))}</section>}
  </>;
}

function Accept({ request: r, busy, onAccept, onRefuse }: { request: SchoolRequest; busy: boolean; onAccept: () => void; onRefuse: () => void }) {
  const q = r.quote!;
  return (
    <form className="lexora-card" onSubmit={(e) => { e.preventDefault(); onAccept(); }}>
      <label className="track-agree"><input type="checkbox" required /><span>J'accepte le devis {q.number} de {euros(priceSummary(q).total)}{q.vatPct > 0 && " TTC"} pour {q.months} mois, au nom de mon établissement.</span></label>
      <div className="adm-row-actions"><button className="lexora-primary" disabled={busy}>{busy ? "Validation…" : "Valider le devis"}</button><button type="button" className="lexora-secondary" disabled={busy} onClick={onRefuse}>Refuser</button></div>
      <p className="lexora-subtle adm-flush">Devis valable jusqu'au {frDate(q.validUntil)}. Les paiements prévus s'ajouteront à votre page « Paiements ».</p>
    </form>
  );
}

function SeatsForm({ extend, instant, onSend }: { extend: NonNullable<SchoolOverview["extend"]>; instant: boolean; onSend: (body: object) => Promise<void> }) {
  const [students, setStudents] = useState("10");
  const [schedule, setSchedule] = useState<Schedule>("once");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const count = Math.max(0, Math.floor(Number(students)) || 0);
  const sum = priceSummary({ unitCents: extend.unitCents, students: count, months: extend.months, discountPct: extend.discountPct, vatPct: extend.vatPct });
  const plan = installments(sum.total, extend.months, schedule);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try { await onSend({ students: count, schedule, message: note }); } catch (err) { setError(message(err)); setBusy(false); }
  }
  return (
    <form className="lexora-card adm-stack" onSubmit={submit}>
      <div><h2>Ajouter des places</h2><p className="lexora-muted adm-flush">Au prix de votre contrat, {euros(extend.unitCents)} par élève et par mois{extend.discountPct > 0 && `, avec votre remise de ${extend.discountPct.toLocaleString("fr-FR")} %`}, jusqu'au {frDate(extend.endsOn)}.</p></div>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      <div className="adm-fields">
        <label>Places à ajouter<input className="lexora-admin-input" type="number" inputMode="numeric" required min={1} max={100000} autoFocus value={students} onChange={(e) => setStudents(e.target.value)} /></label>
        <label>Paiement<select className="lexora-admin-input" value={schedule} onChange={(e) => setSchedule(e.target.value as Schedule)}>{Object.entries(SCHEDULE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
      </div>
      <label>Une précision ? (facultatif)<textarea className="lexora-admin-input" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="adm-orghead"><div className="adm-row-main" aria-live="polite"><h2 className="adm-flush">{euros(sum.total)}{extend.vatPct > 0 && " TTC"}</h2><span className="lexora-subtle">{count} places pendant {extend.months} mois{plan.count > 1 && `, en ${plan.count} paiements de ${euros(plan.cents)}`}</span></div>
        <button className="lexora-primary" disabled={busy}>{busy ? "Envoi…" : instant && !note.trim() ? "Recevoir mon devis" : "Envoyer ma demande"}</button></div>
    </form>
  );
}
