// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import type { ReactNode } from "react";
import { euros, frDate, METHOD_LABELS, PAYMENT_LABELS, today, type Payment } from "@/lib/organizations";
import { reminderMail } from "@/lib/overview";

// Un rappel n'a de sens que pour un retard ou un paiement des 30 prochains jours.
const soon = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

/** Un paiement et ce qu'on peut en faire selon son état : confirmer, relancer ou revenir en arrière. */
export default function PaymentRow({ payment: p, title, contact, busy, onMark, children }: {
  payment: Payment; title?: ReactNode; contact: { name: string; email: string }; busy: boolean; onMark: (paidOn: string | null) => void; children?: ReactNode;
}) {
  return (
    <div className="adm-row">
      <div className="adm-row-main">
        {title}
        {title ? <span className="adm-break">{p.label}</span> : <strong className="adm-break">{p.label}</strong>}
        <span className="lexora-subtle">{p.paidOn ? `Reçu le ${frDate(p.paidOn)}${p.method ? ` · ${METHOD_LABELS[p.method]}` : ""}` : p.declaredOn ? `L'école dit avoir payé le ${frDate(p.declaredOn)} · ${METHOD_LABELS[p.declaredMethod]}` : `À payer avant le ${frDate(p.dueOn)}`}{p.reference && ` · référence ${p.reference}`}</span>
        {p.note && <span className="lexora-subtle adm-break">{p.note}</span>}
      </div>
      <strong className="adm-amount">{euros(p.amountCents)}</strong>
      <span className="adm-tag" data-tone={p.state === "late" || p.state === "declared" ? "warn" : p.state === "paid" ? "ok" : undefined}>{PAYMENT_LABELS[p.state]}</span>
      <div className="adm-row-actions">
        {p.paidOn ? <button type="button" className="adm-btn" disabled={busy} onClick={() => { if (window.confirm(`Annuler la réception de ${euros(p.amountCents)} ? Le paiement redeviendra attendu.`)) onMark(null); }}>Annuler la réception</button>
          : <button type="button" className={p.declaredOn ? "lexora-primary" : "adm-btn"} disabled={busy} onClick={() => onMark(p.declaredOn && p.declaredOn < today() ? p.declaredOn : today())}>Paiement reçu</button>}
        {p.state === "declared" && <button type="button" className="adm-btn" disabled={busy} onClick={() => onMark(null)}>Pas reçu</button>}
        {(p.state === "late" || (p.state === "pending" && p.dueOn <= soon())) && contact.email && <a className="adm-btn adm-btnlink" href={reminderMail(contact.name, contact.email, p)}>Préparer un rappel</a>}
        {children}
      </div>
    </div>
  );
}
