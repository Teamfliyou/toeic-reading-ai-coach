// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { euros } from "@/lib/organizations";
import QuotePaper from "./QuotePaper";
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
      <QuotePaper number={quote.number} quote={q} />
    </div>
  );
}
