// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { euros, frDate } from "@/lib/organizations";
import { installments, quoteTotals, SCHEDULE_LABELS, type QuoteData } from "@/lib/quotes";
import type { PublicQuote } from "@/lib/school";

/** Devis au format A4. L'école reçoit un prix global, l'administration le détail : le papier est le même. */
export default function QuotePaper({ number, quote }: { number: string; quote: QuoteData | PublicQuote }) {
  const q = "unitCents" in quote ? { ...quote, limitCents: quote.unitCents, feeCents: 0 } : quote;
  const t = quoteTotals(q);
  const { company, client } = q;
  const plan = installments(t.total, q.months, q.schedule);
  return (
    <article className="quote" aria-label={`Devis ${number}`}>
      <header>
        <div className="quote-from">
          <strong>{company.name}</strong>
          {company.legal && <span>{company.legal}</span>}
          <span className="quote-lines">{company.address}</span>
          {company.siret && <span>SIRET : {company.siret}</span>}
          {company.vatNumber && <span>TVA : {company.vatNumber}</span>}
          {[company.email, company.phone, company.website].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
        </div>
        <div className="quote-id"><h2>Devis</h2><strong>{number}</strong><span>Date : {frDate(q.issuedOn)}</span><span>Valable jusqu'au {frDate(q.validUntil)}</span></div>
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
          <strong>Paiement</strong><p>{plan.count > 1 ? `${plan.count} paiements de ${euros(plan.cents)} (au centime près), ${SCHEDULE_LABELS[q.schedule!].toLowerCase()}` : "En une fois"}</p>
          {q.terms && <><strong>Conditions</strong><p className="quote-lines">{q.terms}</p></>}
          {company.bank && <><strong>Coordonnées bancaires</strong><p className="quote-lines">{company.bank}</p></>}
        </div>
        <div className="quote-sign"><strong>Bon pour accord</strong><span>Date, nom, signature et cachet :</span></div>
      </footer>
    </article>
  );
}

/** Enregistre le devis en PDF depuis n'importe quelle page : seul le papier est imprimé. */
export function PrintQuote({ quote, className = "lexora-secondary" }: { quote: PublicQuote; className?: string }) {
  const [printing, setPrinting] = useState(false);
  const print = () => {
    const title = document.title;
    // Le navigateur propose le titre de la page comme nom du fichier PDF.
    document.title = `Devis ${quote.number} - ${quote.client.name}`;
    window.addEventListener("afterprint", () => { document.title = title; setPrinting(false); }, { once: true });
    flushSync(() => setPrinting(true));
    window.print();
  };
  return <>
    <button type="button" className={className} onClick={print}>Télécharger le devis (PDF)</button>
    {printing && createPortal(<div className="lexora-page adm print-only"><QuotePaper number={quote.number} quote={quote} /></div>, document.body)}
  </>;
}
