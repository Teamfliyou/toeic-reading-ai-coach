// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { frDate } from "@/lib/organizations";
import { euros } from "@/lib/organizations";
import { KIND_LABELS } from "@/lib/school";
import { canAccept, PURPOSE_LABELS, REQUEST_STATUS, requestStep, SCHEDULE_LABELS, type RequestStep, type QuoteRequest, type RequestStatus } from "@/lib/quotes";

const BLANK = { client: "", contact: "", email: "", phone: "", students: "", months: "12", message: "" };
interface Props {
  requests: QuoteRequest[]; busy: boolean;
  /** Frais de service mensuels ajoutés au devis à l'acceptation. */
  orgCents: number;
  /** Renvoie `true` si la demande est enregistrée. */
  onAdd: (request: typeof BLANK) => Promise<boolean>;
  /** Accepte la simulation telle quelle, sans modification. */
  onAccept: (request: QuoteRequest) => void; onRefuse: (request: QuoteRequest, reply: string) => Promise<boolean>;
  onLink: (request: QuoteRequest) => void; onOpen: (quoteId: string) => void;
  onQuote: (request: QuoteRequest) => void; onStatus: (request: QuoteRequest, status: RequestStatus) => void; onDelete: (request: QuoteRequest) => void;
}

/** Demandes de devis à traiter : reçues du site, ou notées après un appel ou un e-mail. */
export default function QuoteRequests({ requests, busy, orgCents, onAdd, onAccept, onRefuse, onLink, onOpen, onQuote, onStatus, onDelete }: Props) {
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [refusing, setRefusing] = useState<{ id: string; reply: string } | null>(null);
  const at = (step: RequestStep) => requests.filter((r) => requestStep(r) === step);
  const [open, waiting, opened, closed] = [at("todo"), at("waiting"), at("open"), at("done")];
  const set = (key: keyof typeof BLANK) => ({ className: "lexora-admin-input", value: form![key], onChange: (e: { target: { value: string } }) => setForm({ ...form!, [key]: e.target.value }) });
  async function save(e: FormEvent) {
    e.preventDefault();
    if (form && await onAdd(form)) setForm(null);
  }
  async function refuse(e: FormEvent, r: QuoteRequest) {
    e.preventDefault();
    if (refusing && await onRefuse(r, refusing.reply)) setRefusing(null);
  }
  const tag = (r: QuoteRequest) => { const step = requestStep(r); return step === "open" ? (r.organizationId ? "Validé" : "Espace ouvert") : step === "waiting" ? "Attend l'école" : r.quoteStatus === "refused" && r.status !== "refused" ? "Refusé par l'école" : REQUEST_STATUS[r.status]; };
  const seeQuote = (r: QuoteRequest) => r.quoteId && <button type="button" className="adm-btn" disabled={busy} onClick={() => onOpen(r.quoteId!)}>Voir le devis</button>;
  const actions = (r: QuoteRequest) => {
    const step = requestStep(r);
    if (step === "open") return seeQuote(r);
    if (step === "waiting") return <>{seeQuote(r)}{!r.organizationId && <button type="button" className="adm-btn" disabled={busy} onClick={() => onLink(r)}>Nouveau lien</button>}<button type="button" className="adm-btn" disabled={busy} onClick={() => setRefusing({ id: r.id, reply: "" })}>Annuler</button></>;
    if (step === "done") return <>{seeQuote(r)}
      {r.quoteId ? <button type="button" className="adm-btn" disabled={busy} onClick={() => onQuote(r)}>Faire une autre proposition</button> : <button type="button" className="adm-btn" disabled={busy} onClick={() => onStatus(r, "in_progress")}>Rouvrir</button>}
      <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={() => onDelete(r)}>Supprimer</button></>;
    if (r.quoteId) return <><button type="button" className="lexora-primary" disabled={busy} onClick={() => onOpen(r.quoteId!)}>Continuer le devis</button><button type="button" className="adm-btn" disabled={busy} onClick={() => setRefusing({ id: r.id, reply: "" })}>Refuser</button></>;
    return <>
      {canAccept(r) && <button type="button" className="lexora-primary" disabled={busy} onClick={() => onAccept(r)}>Accepter</button>}
      <button type="button" className={canAccept(r) ? "adm-btn" : "lexora-primary"} disabled={busy} onClick={() => onQuote(r)}>{canAccept(r) ? "Modifier" : "Faire le devis"}</button>
      {r.source === "site" ? <button type="button" className="adm-btn" disabled={busy} onClick={() => setRefusing({ id: r.id, reply: "" })}>Refuser</button>
        : <button type="button" className="adm-btn" disabled={busy} onClick={() => onStatus(r, "closed")}>Sans suite</button>}
    </>;
  };
  const row = (r: QuoteRequest) => {
    // Les places en plus ne paient pas de nouveaux frais de service.
    const fee = r.purpose === "seats" ? 0 : orgCents;
    return (
    <div key={r.id} className="adm-row" role="group" aria-label={`Demande de ${r.client}`}>
      <div className="adm-row-main">
        <strong className="adm-break">{r.client}</strong>
        {r.priceCents !== null && r.students && r.months && <span>{euros(r.priceCents)} par élève et par mois, soit <b>{euros((r.priceCents * r.students + fee) * (100 - r.discountPct) / 100)} HT par mois</b>{fee > 0 && ` avec ${euros(fee)} de frais de service`} pendant {r.months} mois{r.discountPct > 0 && `, remise de ${r.discountPct.toLocaleString("fr-FR")} % comprise`}</span>}
        <span className="lexora-subtle adm-break">{[`Reçue le ${frDate(r.createdAt)}`, r.kind && KIND_LABELS[r.kind], r.organizationId ? "depuis son espace" : r.source === "site" ? "depuis le site" : "ajoutée à la main", r.students && `${r.students} élève${r.students > 1 ? "s" : ""}`, r.months && `${r.months} mois`, r.students && `paiement ${SCHEDULE_LABELS[r.schedule].toLowerCase()}`].filter(Boolean).join(" · ")}</span>
        {(r.contact || r.email || r.phone) && <span className="lexora-subtle adm-break">{r.contact}{r.contact && (r.email || r.phone) && " · "}{r.email && <a href={`mailto:${encodeURIComponent(r.email)}`}>{r.email}</a>}{r.email && r.phone && " · "}{r.phone && <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</a>}</span>}
        {r.message && <p className="adm-flush adm-break quote-lines">{r.message}</p>}
      </div>
      {r.purpose !== "new" && <span className="adm-tag" data-tone="ink">{PURPOSE_LABELS[r.purpose]}</span>}
      <span className="adm-tag" data-tone={requestStep(r) === "open" ? "ok" : r.status === "new" ? "warn" : undefined}>{tag(r)}</span>
      <div className="adm-row-actions">{actions(r)}</div>
      {refusing?.id === r.id && (
        <form className="adm-offerform adm-stack adm-hint" onSubmit={(e) => void refuse(e, r)}>
          <label>Message pour l'école (facultatif)<textarea className="lexora-admin-input" rows={3} autoFocus maxLength={1000} value={refusing.reply} onChange={(e) => setRefusing({ id: r.id, reply: e.target.value })} placeholder="Affiché sur sa page de suivi" /></label>
          <div className="adm-actions"><button type="button" className="lexora-secondary" onClick={() => setRefusing(null)}>Retour</button><button className="lexora-primary" disabled={busy}>Refuser la demande</button></div>
        </form>
      )}
    </div>
    );
  };
  return (
    <section className="lexora-card" aria-label="Demandes de devis">
      <div className="adm-callout">
        <span>Les écoles font leur demande sur la page <a href="#/devis" target="_blank" rel="noreferrer">Simuler un devis</a>.</span>
        {!form && <button type="button" className="adm-btn" onClick={() => setForm(BLANK)}>Ajouter une demande</button>}
      </div>
      {form && (
        <form className="adm-offerform adm-stack" onSubmit={save}>
          <h3 className="adm-flush">Nouvelle demande</h3>
          <div className="adm-fields">
            <label>École ou entreprise<input {...set("client")} autoFocus required minLength={2} maxLength={120} /></label>
            <label>Contact<input {...set("contact")} maxLength={120} /></label>
            <label>E-mail<input type="email" {...set("email")} maxLength={255} /></label>
            <label>Téléphone<input type="tel" {...set("phone")} maxLength={40} /></label>
            <label>Nombre d'élèves<input type="number" {...set("students")} min={1} max={100000} /></label>
            <label>Nombre de mois<input type="number" {...set("months")} min={1} max={60} /></label>
          </div>
          <label>Besoin<textarea rows={3} {...set("message")} maxLength={2000} /></label>
          <div className="adm-actions">
            <button type="button" className="lexora-secondary" onClick={() => setForm(null)}>Annuler</button>
            <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer la demande"}</button>
          </div>
        </form>
      )}
      {open.length ? open.map(row) : !form && <p className="lexora-muted adm-flush">Aucune demande à traiter.</p>}
      {waiting.length > 0 && <><h3 style={{ margin: "26px 0 8px" }}>En attente de l'école</h3>{waiting.map(row)}</>}
      {opened.length > 0 && <details className="adm-details"><summary>Demandes validées ({opened.length})</summary>{opened.map(row)}</details>}
      {closed.length > 0 && <details className="adm-details"><summary>Demandes refusées ou sans suite ({closed.length})</summary>{closed.map(row)}</details>}
    </section>
  );
}
