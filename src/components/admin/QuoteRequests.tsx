// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { frDate } from "@/lib/organizations";
import { REQUEST_STATUS, type QuoteRequest, type RequestStatus } from "@/lib/quotes";

const BLANK = { client: "", contact: "", email: "", phone: "", students: "", months: "12", message: "" };
interface Props {
  requests: QuoteRequest[]; busy: boolean;
  /** Renvoie `true` si la demande est enregistrée. */
  onAdd: (request: typeof BLANK) => Promise<boolean>;
  onQuote: (request: QuoteRequest) => void; onStatus: (request: QuoteRequest, status: RequestStatus) => void; onDelete: (request: QuoteRequest) => void;
}

/** Demandes de devis à traiter : reçues du site, ou notées après un appel ou un e-mail. */
export default function QuoteRequests({ requests, busy, onAdd, onQuote, onStatus, onDelete }: Props) {
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const open = requests.filter((r) => !r.quoteId && r.status !== "closed");
  const closed = requests.filter((r) => !r.quoteId && r.status === "closed");
  const set = (key: keyof typeof BLANK) => ({ className: "lexora-admin-input", value: form![key], onChange: (e: { target: { value: string } }) => setForm({ ...form!, [key]: e.target.value }) });
  async function save(e: FormEvent) {
    e.preventDefault();
    if (form && await onAdd(form)) setForm(null);
  }
  const row = (r: QuoteRequest) => (
    <div key={r.id} className="adm-row" role="group" aria-label={`Demande de ${r.client}`}>
      <div className="adm-row-main">
        <strong className="adm-break">{r.client}</strong>
        <span className="lexora-subtle adm-break">{[`Reçue le ${frDate(r.createdAt)}`, r.source === "site" ? "depuis le site" : "ajoutée à la main", r.students && `${r.students} élève${r.students > 1 ? "s" : ""}`, r.months && `${r.months} mois`].filter(Boolean).join(" · ")}</span>
        {(r.contact || r.email || r.phone) && <span className="lexora-subtle adm-break">{r.contact}{r.contact && (r.email || r.phone) && " · "}{r.email && <a href={`mailto:${encodeURIComponent(r.email)}`}>{r.email}</a>}{r.email && r.phone && " · "}{r.phone && <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>{r.phone}</a>}</span>}
        {r.message && <p className="adm-flush adm-break quote-lines">{r.message}</p>}
      </div>
      <span className="adm-tag" data-tone={r.status === "new" ? "warn" : undefined}>{REQUEST_STATUS[r.status]}</span>
      <div className="adm-row-actions">
        {r.status === "closed" ? <>
          <button type="button" className="adm-btn" disabled={busy} onClick={() => onStatus(r, "in_progress")}>Rouvrir</button>
          <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={() => onDelete(r)}>Supprimer</button>
        </> : <>
          <button type="button" className="lexora-primary" disabled={busy} onClick={() => onQuote(r)}>Faire le devis</button>
          {r.status === "new" && <button type="button" className="adm-btn" disabled={busy} onClick={() => onStatus(r, "in_progress")}>Marquer en cours</button>}
          <button type="button" className="adm-btn" disabled={busy} onClick={() => onStatus(r, "closed")}>Sans suite</button>
        </>}
      </div>
    </div>
  );
  return (
    <section className="lexora-card" aria-label="Demandes de devis">
      <div className="adm-callout">
        <span>Les écoles font leur demande sur la page <a href="#/devis" target="_blank" rel="noreferrer">Demander un devis</a>.</span>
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
      {closed.length > 0 && <details className="adm-details"><summary>Demandes sans suite ({closed.length})</summary>{closed.map(row)}</details>}
    </section>
  );
}
