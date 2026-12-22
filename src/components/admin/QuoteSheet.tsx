// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { euros, frDate } from "@/lib/organizations";
import { isExpired, missingCompanyInfo, QUOTE_STATUS, quoteMailto, quoteTotals, type Quote, type QuoteStatus } from "@/lib/quotes";

interface Props {
  quote: Quote; busy: boolean; error: string; notice: string; onApply?: () => void;
  /** Ouvre la fiche de l'entreprise émettrice (brouillons seulement). */
  onComplete: () => void; onBack: () => void; onStatus: (status: QuoteStatus) => void;
  onEdit: () => void; onDuplicate: () => void; onDelete: () => void;
}

/** Devis mis en page (A4) : enregistrement en PDF par l'impression du navigateur, e-mail et statut. */
export default function QuoteSheet({ quote, busy, error, notice, onApply, onComplete, onBack, onStatus, onEdit, onDuplicate, onDelete }: Props) {
  const q = quote.data;
  const t = quoteTotals(q);
  const { company, client } = q;
  const missing = quote.status === "draft" ? missingCompanyInfo(company) : [];
  // Le navigateur propose le titre de la page comme nom du fichier PDF.
  const print = () => {
    const title = document.title;
    document.title = `Devis ${quote.number} - ${client.name}`;
    window.addEventListener("afterprint", () => { document.title = title; }, { once: true });
    window.print();
  };
  return (
    <div className="adm-stack">
      <div className="adm-noprint"><button type="button" className="adm-back" onClick={onBack}>← Tous les devis</button></div>
      {error && <p role="alert" className="lexora-notice adm-flush adm-noprint">{error}</p>}
      {notice && <p role="status" className="adm-success adm-flush adm-noprint">{notice}</p>}
      {missing.length > 0 && <div className="adm-callout adm-flush adm-noprint"><span>Avant l'envoi, complétez votre entreprise : {missing.join(", ")}.</span><button type="button" className="adm-btn" disabled={busy} onClick={onComplete}>Compléter mon entreprise</button></div>}
      {isExpired(quote) && <p className="lexora-notice adm-flush adm-noprint">La date de validité est passée. Relancez le client ou dupliquez le devis avec une nouvelle date.</p>}
      <section className="lexora-card adm-row-actions adm-noprint" aria-label="Actions">
        <button type="button" className="lexora-primary" onClick={print}>Imprimer ou enregistrer en PDF</button>
        <a className="lexora-secondary" href={quoteMailto(quote.number, q, `${euros(t.total)}${t.vat > 0 ? " TTC" : ""}`)}>Préparer l'e-mail</a>
        <label className="adm-label adm-status">Statut<select className="lexora-admin-input" disabled={busy} value={quote.status} onChange={(e) => onStatus(e.target.value as QuoteStatus)}>{Object.entries(QUOTE_STATUS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
        {quote.status === "draft" && <button type="button" className="adm-btn" disabled={busy} onClick={() => onStatus("sent")}>Marquer envoyé</button>}
        {quote.status === "draft" && <button type="button" className="adm-btn" disabled={busy} onClick={onEdit}>Modifier</button>}
        {onApply && <button type="button" className="adm-btn" disabled={busy} onClick={onApply}>Appliquer les limites à l'école</button>}
        <button type="button" className="adm-btn" disabled={busy} onClick={onDuplicate}>Dupliquer</button>
        {quote.status === "draft" && <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={onDelete}>Supprimer</button>}
        <p className="lexora-subtle adm-flush adm-hint">Enregistrez le PDF, puis joignez-le à l'e-mail : la messagerie ne peut pas l'ajouter toute seule.</p>
      </section>
      <article className="quote" aria-label={`Devis ${quote.number}`}>
        <header>
          <div className="quote-from">
            <strong>{company.name}</strong>
            {company.legal && <span>{company.legal}</span>}
            <span className="quote-lines">{company.address}</span>
            {company.siret && <span>SIRET : {company.siret}</span>}
            {company.vatNumber && <span>TVA : {company.vatNumber}</span>}
            {[company.email, company.phone, company.website].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
          </div>
          <div className="quote-id"><h2>Devis</h2><strong>{quote.number}</strong><span>Date : {frDate(q.issuedOn)}</span><span>Valable jusqu'au {frDate(q.validUntil)}</span></div>
        </header>
        <div className="quote-to"><span>Client</span><strong>{client.name}</strong>{client.contact && <span>{client.contact}</span>}<span className="quote-lines">{client.address}</span>{client.email && <span>{client.email}</span>}</div>
        <div className="quote-scroll"><table>
          <thead><tr><th>Désignation</th><th>Quantité</th><th>Prix unitaire HT</th><th>Total HT</th></tr></thead>
          <tbody>
            <tr><td><strong>Accès Lernoviq, préparation au TOEIC</strong><span className="quote-lines">{q.description}</span></td><td>{q.students} élève{q.students > 1 ? "s" : ""} × {q.months} mois</td><td>{euros(t.unitCents)}</td><td>{euros(t.unitCents * t.quantity)}</td></tr>
            {q.extras.map((e, i) => <tr key={i}><td>{e.label}</td><td>{e.quantity.toLocaleString("fr-FR")}</td><td>{euros(e.unitCents)}</td><td>{euros(e.quantity * e.unitCents)}</td></tr>)}
          </tbody>
        </table></div>
        <dl className="quote-totals">
          {t.discount > 0 && <><dt>Sous-total HT</dt><dd>{euros(t.subtotal)}</dd><dt>Remise {q.discountPct.toLocaleString("fr-FR")} %</dt><dd>−{euros(t.discount)}</dd></>}
          <dt>Total HT</dt><dd>{euros(t.net)}</dd>
          {q.vatPct > 0 && <><dt>TVA {q.vatPct.toLocaleString("fr-FR")} %</dt><dd>{euros(t.vat)}</dd></>}
          <dt className="quote-due">{q.vatPct > 0 ? "Total TTC" : "Total à payer"}</dt><dd className="quote-due">{euros(t.total)}</dd>
        </dl>
        {q.vatPct === 0 && q.vatNote && <p>{q.vatNote}</p>}
        <footer>
          <div>
            {q.terms && <><strong>Conditions</strong><p className="quote-lines">{q.terms}</p></>}
            {company.bank && <><strong>Coordonnées bancaires</strong><p className="quote-lines">{company.bank}</p></>}
          </div>
          <div className="quote-sign"><strong>Bon pour accord</strong><span>Date, nom, signature et cachet :</span></div>
        </footer>
      </article>
    </div>
  );
}
