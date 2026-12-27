// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Suivi des organisations clientes : types, montants, états et exports Excel.
import { buildXlsx } from "./bank/xlsx.ts";

export type OrgStatus = "trial" | "active" | "paused" | "ended";
export interface Organization {
  id: string; name: string; createdAt: string; status: OrgStatus;
  contactName: string; contactEmail: string; contactPhone: string; address: string; notes: string;
  seats: number | null; startsOn: string | null; endsOn: string | null;
  students: number; groups: number;
  payments: number; paidCents: number; pendingCents: number; lateCents: number;
  /** Sommes que l'école dit avoir payées, à confirmer par l'administration. */
  declaredCents: number;
}
export interface Student {
  id: string; email: string; firstName: string; lastName: string; group: string; managed: boolean; suspended: boolean;
  active: boolean; linkExpiresAt: string | null; answers: number; correct: number; lastAnswerAt: string | null;
}
export type PaymentMethod = "" | "transfer" | "card" | "check" | "cash" | "other";
export interface Payment {
  id: string; label: string; reference: string; amountCents: number; dueOn: string; paidOn: string | null;
  method: PaymentMethod; note: string; state: "paid" | "declared" | "late" | "pending";
  declaredOn: string | null; declaredMethod: PaymentMethod;
}

export const STATUS_LABELS: Record<OrgStatus, string> = { trial: "Essai", active: "Active", paused: "En pause", ended: "Terminée" };
export const METHOD_LABELS: Record<PaymentMethod, string> = { "": "Non précisé", transfer: "Virement", card: "Carte", check: "Chèque", cash: "Espèces", other: "Autre" };
export const PAYMENT_LABELS: Record<Payment["state"], string> = { paid: "Reçu", declared: "À vérifier", late: "En retard", pending: "À venir" };

export type Billing = "late" | "declared" | "pending" | "paid" | "none";
export const BILLING_LABELS: Record<Billing, string> = { late: "Paiement en retard", declared: "Paiement à vérifier", pending: "Paiement attendu", paid: "À jour", none: "Aucun paiement suivi" };
export const billingOf = (o: Pick<Organization, "payments" | "pendingCents" | "lateCents"> & { declaredCents?: number }): Billing =>
  o.lateCents > 0 ? "late" : (o.declaredCents ?? 0) > 0 ? "declared" : o.pendingCents > 0 ? "pending" : o.payments > 0 ? "paid" : "none";

export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
export const euros = (cents: number) => (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
/** AAAA-MM-JJ → JJ/MM/AAAA, sans passer par un fuseau horaire. */
export const frDate = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** « 1 200,50 € » → 120050 ; `null` si le montant est illisible ou ambigu. */
export function parseEuros(text: string): number | null {
  const clean = text.replace(/[\s\u00a0\u202f€]/g, "").replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, decimals = ""] = clean.split(".");
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

/** Alerte de contrat : terminé, ou à renouveler dans les 30 jours. */
export function contractAlert(o: Pick<Organization, "status" | "endsOn">, now = today()): string {
  if (!o.endsOn || o.status === "ended") return "";
  const days = Math.round((Date.parse(o.endsOn) - Date.parse(now)) / 86_400_000);
  if (days < 0) return `Contrat terminé le ${frDate(o.endsOn)}`;
  return days <= 30 ? `Contrat à renouveler avant le ${frDate(o.endsOn)}` : "";
}

const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const amount = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
const day = (iso: string | null) => (iso ? frDate(iso) : "");

export function organizationsFile(list: Organization[]) {
  const rows = [
    ["Organisation", "Statut", "Paiement", "Encaissé (€)", "À vérifier (€)", "À venir (€)", "En retard (€)", "Élèves", "Places", "Début", "Fin", "Contact", "E-mail", "Téléphone"],
    ...list.map((o) => [o.name, STATUS_LABELS[o.status], BILLING_LABELS[billingOf(o)], amount(o.paidCents), amount(o.declaredCents ?? 0), amount(o.pendingCents), amount(o.lateCents),
      String(o.students), o.seats === null ? "" : String(o.seats), day(o.startsOn), day(o.endsOn), o.contactName, o.contactEmail, o.contactPhone]),
  ];
  return { bytes: buildXlsx([{ name: "Organisations", rows, widths: [30, 12, 22, 14, 14, 14, 14, 10, 10, 12, 12, 22, 30, 18], boldHeader: true }]), type: TYPE };
}
export function paymentsFile(list: Payment[]) {
  const rows = [
    ["Intitulé", "Référence", "Montant (€)", "Échéance", "État", "Payé le", "Moyen", "Note"],
    ...list.map((p) => [p.label, p.reference, amount(p.amountCents), day(p.dueOn), PAYMENT_LABELS[p.state], day(p.paidOn), p.paidOn ? METHOD_LABELS[p.method] : "", p.note]),
  ];
  return { bytes: buildXlsx([{ name: "Paiements", rows, widths: [34, 18, 14, 12, 12, 12, 14, 40], boldHeader: true }]), type: TYPE };
}
