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
export type Schedule = "once" | "quarter" | "month";
export const SCHEDULE_LABELS: Record<Schedule, string> = { once: "En une fois", quarter: "Tous les 3 mois", month: "Tous les mois" };
/** Paiements prévus : même découpage que quote_bill (supabase/school_management.sql). `cents` est le plus élevé, à un centime près. */
export function installments(total: number, months: number, schedule: Schedule = "once") {
  const count = Math.max(1, Math.ceil(months / (schedule === "month" ? 1 : schedule === "quarter" ? 3 : months || 1)));
  return { count, cents: Math.ceil(total / count) };
}
export interface QuoteData {
  company: Company; client: { name: string; contact: string; email: string; address: string };
  /** Explications et questions par jour promises ; absent des premiers devis. */
  daily?: number | null;
  /** Rythme et délai de paiement ; absents des premiers devis. */
  schedule?: Schedule; dueDays?: number;
  issuedOn: string; validUntil: string; students: number; months: number; limitCents: number; feeCents: number; description: string;
  extras: { label: string; quantity: number; unitCents: number }[]; discountPct: number; vatPct: number; vatNote: string; terms: string;
}
export type QuoteStatus = "draft" | "sent" | "accepted" | "refused";
export interface Quote { id: string; number: string; organizationId: string | null; status: QuoteStatus; data: QuoteData; createdAt: string }
export const QUOTE_STATUS: Record<QuoteStatus, string> = { draft: "Brouillon", sent: "Envoyé", accepted: "Accepté", refused: "Refusé" };
/** Devis envoyé dont la date de validité est passée : à relancer. */
export const isExpired = (q: Pick<Quote, "status" | "data">, now = today()) => q.status === "sent" && q.data.validUntil < now;

/** Tarifs du site, réglés par l'administration. */
export interface SitePricing {
  soloCents: number; soloNote: string; soloOpen: boolean;
  /** Frais de service fixes, par établissement et par mois. */
  orgCents: number; minCents: number; maxCents: number; defaultCents: number; aiPct: number; commitments: { months: number; pct: number }[];
  dueDays: number;
  /** Devis envoyés sans attendre l'administration. */
  autoAccept: "none" | "clients" | "all";
}

type Extra = QuoteData["extras"][number];
/** Frais de service de l'établissement, en ligne du devis (même intitulé dans server/pricing.mjs). */
export const SERVICE_FEE = "Frais de service, par mois";
export const serviceFee = (orgCents: number, months: number): Extra[] => (orgCents > 0 ? [{ label: SERVICE_FEE, quantity: months, unitCents: orgCents }] : []);
export const isServiceFee = (e: Extra, months: number) => e.label === SERVICE_FEE && e.quantity === months;

export type Purpose = "new" | "renew" | "seats";
export const PURPOSE_LABELS: Record<Purpose, string> = { new: "Nouveau client", renew: "Renouvellement", seats: "Places en plus" };
export type RequestStatus = "new" | "in_progress" | "refused" | "closed";
/** Demande de devis reçue du site ou notée par l'administration. */
export interface QuoteRequest {
  id: string; client: string; contact: string; email: string; phone: string; students: number | null; months: number | null; message: string;
  status: RequestStatus; source: "site" | "admin"; quoteId: string | null; createdAt: string;
  kind: "" | "school" | "administration" | "company" | "other"; priceCents: number | null; discountPct: number; reply: string;
  /** Date à laquelle l'école a validé le devis et ouvert son espace. */
  claimedAt: string | null; quoteStatus: QuoteStatus | null;
  schedule: Schedule; purpose: Purpose;
  /** École déjà cliente : elle répond depuis son espace, sans lien. */
  organizationId: string | null;
}
export const REQUEST_STATUS: Record<RequestStatus, string> = { new: "Nouvelle", in_progress: "En cours", refused: "Refusée", closed: "Sans suite" };

export type RequestStep = "todo" | "waiting" | "open" | "done";
/** À traiter, en attente de l'école, espace ouvert, ou terminée. */
export function requestStep(r: Pick<QuoteRequest, "status" | "quoteStatus" | "claimedAt">): RequestStep {
  if (r.claimedAt) return "open";
  if (r.status === "refused" || r.status === "closed" || r.quoteStatus === "refused") return "done";
  return r.quoteStatus === "sent" || r.quoteStatus === "accepted" ? "waiting" : "todo";
}
/** Une demande complète peut être acceptée telle quelle ; sinon, il faut faire le devis. */
export const canAccept = (r: QuoteRequest) => !r.quoteId && Boolean(r.email && r.students && r.months) && r.priceCents !== null;

/** Prix choisi par l'école → budget IA et frais de service, selon la répartition des tarifs du site. */
export function offerFor(priceCents: number, aiPct: number, explainCost: number): Offer {
  const limitCents = Math.round((priceCents * aiPct) / 100);
  const { byBudget } = capacity(limitCents, explainCost, 1);
  return { name: "", limitCents, feeCents: priceCents - limitCents, daily: Math.min(100, Math.max(5, Math.floor(byBudget / 150) * 5)) };
}
/** E-mail prêt à envoyer avec le lien où l'école valide son devis. */
export function accessMailto(r: Pick<QuoteRequest, "client" | "contact" | "email">, url: string) {
  const body = `Bonjour${r.contact ? ` ${r.contact}` : ""},\n\nVotre devis Lernoviq pour ${r.client} est prêt. Ouvrez ce lien pour le consulter, l'accepter et ouvrir l'espace de votre établissement :\n${url}\n\nCe lien est personnel.\n\nCordialement,\nLernoviq`;
  return `mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent("Votre devis Lernoviq")}&body=${encodeURIComponent(body)}`;
}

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
/** `hideBudget` : pour une école venue du site, qui voit un prix global et non la part réservée à l'IA. */
export function offerText(limitCents: number, info: Pick<LimitsInfo, "costs" | "daily">, hideBudget = false) {
  const access = "Accès illimité aux exercices, examens blancs, révisions, vocabulaire et suivi des progrès.";
  if (limitCents === 0) return `${access}\nSans coach IA.`;
  const n = roundDown(capacity(limitCents, info.costs.explain, info.daily).count);
  if (hideBudget) return `${access}\nCoach IA : environ ${n.toLocaleString("fr-FR")} explications d'erreurs par élève et par mois, ${info.daily} par jour au maximum.`;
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
