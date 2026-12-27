// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Vue d'ensemble de l'administration : organisations, consommation, contrats et paiements.
import { contractAlert, euros, frDate, type Organization, type Payment } from "./organizations";
import type { PublicQuote } from "./school";

export interface OrgUsage {
  requests: number; answers: number; activeStudents: number; spentCents: number; maxCents: number;
  /** Un devis accepté n'a encore aucun paiement prévu. */
  unbilled: boolean; contract: PublicQuote | null;
}
export type OrgRow = Organization & { usage: OrgUsage };
export type OrgPayment = Payment & { organizationId: string; organization: string };
export interface AdminOverview {
  organizations: OrgRow[]; payments: OrgPayment[]; requests: number; waiting: number; siteSpentCents: number; siteEffectiveCents: number; bankMissing: boolean;
}
export type OrgSection = "students" | "payments" | "limits" | "access" | "details";

export const isOpen = (o: Organization) => o.status === "active" || o.status === "trial";
export const needsBilling = (o: OrgRow) => o.usage.unbilled && o.payments === 0;
export const expiring = (o: OrgRow) => isOpen(o) && Boolean(contractAlert(o));

/** Rappel prêt à envoyer depuis la messagerie de l'administrateur. */
export function reminderMail(contactName: string, email: string, p: Pick<Payment, "label" | "reference" | "amountCents" | "dueOn" | "state">) {
  const late = p.state === "late";
  const body = `Bonjour${contactName ? ` ${contactName}` : ""},\n\n${late ? `Sauf erreur de notre part, nous n'avons pas encore reçu le paiement suivant, attendu le ${frDate(p.dueOn)}` : `Nous vous rappelons le paiement suivant, attendu avant le ${frDate(p.dueOn)}`} :\n${p.label} : ${euros(p.amountCents)}${p.reference ? ` (référence ${p.reference})` : ""}\n\nVous pouvez le retrouver et nous signaler votre virement dans votre espace Lernoviq, page « Paiements ».\n\nCordialement,\nLernoviq`;
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(late ? "Paiement en retard – Lernoviq" : "Rappel de paiement – Lernoviq")}&body=${encodeURIComponent(body)}`;
}
