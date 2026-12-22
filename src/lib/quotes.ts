// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Limites IA par élève et devis : types, totaux et estimation de ce que permet un budget.
import { frDate, parseEuros, today } from "./organizations.ts";

export interface LimitsInfo {
  defaultCents: number; siteCents: number | null; siteEffectiveCents: number; siteSpentCents: number;
  students: number; maxCents: number; model: string; daily: number; course: number; eurPerUsd: number;
  costs: { explain: number; followUp: number; course: number; measured: boolean; peak: boolean };
}
export interface Company {
  name: string; legal: string; address: string; siret: string; vatNumber: string; email: string; phone: string; website: string; bank: string;
}
/** Offre toute prête : budget IA, frais de service et demandes par jour. */
export interface Offer { name: string; limitCents: number; feeCents: number; daily: number }
export interface QuoteSettings {
  companies: Company[]; prefix: string; feeCents: number; vatPct: number; vatNote: string; validityDays: number; terms: string; offers: Offer[];
}
export interface QuoteData {
  company: Company; client: { name: string; contact: string; email: string; address: string };
  /** Explications et questions par jour promises ; absent des premiers devis. */
  daily?: number | null;
  issuedOn: string; validUntil: string; students: number; months: number; limitCents: number; feeCents: number; description: string;
  extras: { label: string; quantity: number; unitCents: number }[]; discountPct: number; vatPct: number; vatNote: string; terms: string;
}
export type QuoteStatus = "draft" | "sent" | "accepted" | "refused";
export interface Quote { id: string; number: string; organizationId: string | null; status: QuoteStatus; data: QuoteData; createdAt: string }
export const QUOTE_STATUS: Record<QuoteStatus, string> = { draft: "Brouillon", sent: "Envoyé", accepted: "Accepté", refused: "Refusé" };
/** Devis envoyé dont la date de validité est passée : à relancer. */
export const isExpired = (q: Pick<Quote, "status" | "data">, now = today()) => q.status === "sent" && q.data.validUntil < now;

export type RequestStatus = "new" | "in_progress" | "closed";
/** Demande de devis reçue du site ou notée par l'administration. */
export interface QuoteRequest {
  id: string; client: string; contact: string; email: string; phone: string; students: number | null; months: number | null; message: string;
  status: RequestStatus; source: "site" | "admin"; quoteId: string | null; createdAt: string;
}
export const REQUEST_STATUS: Record<RequestStatus, string> = { new: "Nouvelle", in_progress: "En cours", closed: "Sans suite" };

export const emptyCompany = (): Company => ({ name: "", legal: "", address: "", siret: "", vatNumber: "", email: "", phone: "", website: "", bank: "" });
/** Émetteur proposé tant qu'aucune entreprise n'est enregistrée : un devis ne doit jamais bloquer là-dessus. */
export const defaultCompany = (): Company => ({ ...emptyCompany(), name: "Lernoviq" });
export const isBlankCompany = (c: Company) => Object.values(c).every((v) => !v.trim());
/** Informations qui manquent à l'émetteur avant d'envoyer un devis. */
export const missingCompanyInfo = (c: Company) => [!c.address && "adresse", !c.siret && "SIRET", !c.email && "e-mail"].filter((x): x is string => Boolean(x));

export const DAYS = 30;

/** Montant saisi → centimes, zéro compris ; `null` si illisible. */
export const parseCents = (text: string): number | null => (/^\s*0+([.,]0{1,2})?\s*€?\s*$/.test(text) ? 0 : parseEuros(text));
export const centsText = (cents: number) => (cents / 100).toFixed(2).replace(".", ",").replace(",00", "");

/** Nombre d'actions par mois pour un budget, une fois la limite par jour appliquée. */
export function capacity(cents: number, cost: number, perDay: number) {
  const byDay = perDay * DAYS;
  if (cents === 0) return { count: 0, byBudget: 0, byDay, cappedByDay: false };
  const byBudget = cost > 0 ? Math.floor(cents / 100 / cost) : Infinity;
  return { count: Math.min(byBudget, byDay), byBudget, byDay, cappedByDay: byDay < byBudget };
}

/** Arrondi lisible vers le bas : une estimation ne doit pas promettre plus que le calcul. */
export function roundDown(n: number) {
  const step = n >= 1000 ? 100 : n >= 100 ? 10 : 1;
  return Math.floor(n / step) * step;
}

/** Texte de l'offre proposé dans le devis. */
export function offerText(limitCents: number, info: Pick<LimitsInfo, "costs" | "daily">) {
  const access = "Accès illimité aux exercices, examens blancs, révisions, vocabulaire et suivi des progrès.";
  if (limitCents === 0) return `${access}\nSans coach IA.`;
  const n = roundDown(capacity(limitCents, info.costs.explain, info.daily).count);
  return `${access}\nCoach IA : ${centsText(limitCents)} € de budget par élève et par mois, soit environ ${n.toLocaleString("fr-FR")} explications d'erreurs.`;
}

export function quoteTotals(q: Pick<QuoteData, "students" | "months" | "limitCents" | "feeCents" | "extras" | "discountPct" | "vatPct">) {
  const unitCents = q.limitCents + q.feeCents;
  const quantity = q.students * q.months;
  const subtotal = unitCents * quantity + q.extras.reduce((sum, e) => sum + e.quantity * e.unitCents, 0);
  const discount = Math.round((subtotal * q.discountPct) / 100);
  const net = subtotal - discount;
  const vat = Math.round((net * q.vatPct) / 100);
  return { unitCents, quantity, subtotal, discount, net, vat, total: net + vat };
}

/** Durée du contrat en mois entiers, si les deux dates sont connues. */
export function contractMonths(startsOn: string | null, endsOn: string | null): number | null {
  if (!startsOn || !endsOn) return null;
  return Math.min(60, Math.max(1, Math.round((Date.parse(endsOn) - Date.parse(startsOn)) / 86_400_000 / 30.44)));
}
export const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

/** Lien qui ouvre la messagerie avec un message prêt ; le PDF reste à joindre. */
export function quoteMailto(number: string, q: QuoteData, total: string) {
  const subject = `Devis ${number} – ${q.company.name}`;
  const body = `Bonjour${q.client.contact ? ` ${q.client.contact}` : ""},\n\nVeuillez trouver ci-joint notre devis ${number} pour ${q.students} élève${q.students > 1 ? "s" : ""} pendant ${q.months} mois, d'un montant de ${total}.\nIl est valable jusqu'au ${frDate(q.validUntil)}. Pour l'accepter, renvoyez-le daté et signé.\n\nCordialement,\n${q.company.name}`;
  return `mailto:${encodeURIComponent(q.client.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
