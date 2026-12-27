// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Site public et espace école : tarifs, demande de devis, suivi et actions du responsable.
import { createContext, useContext } from "react";
import type { Payment } from "./organizations";
import { isServiceFee, quoteTotals, type Company, type Purpose, type Schedule } from "./quotes";
import { getAccessToken } from "./supabaseAuth";

export interface Level { priceCents: number; explanations: number; daily: number }
export interface Pricing {
  soloCents: number; soloNote: string; soloOpen: boolean; orgCents: number; defaultCents: number; levels: Level[];
  commitments: { months: number; pct: number }[]; dueDays: number; instant: boolean; vatPct: number; vatNote: string;
}
export type Kind = "" | "school" | "administration" | "company" | "other";
export const KIND_LABELS: Record<Exclude<Kind, "">, string> = { school: "École ou université", administration: "Administration", company: "Entreprise", other: "Autre" };

/** Devis vu par l'école : le prix par élève est donné en bloc. */
export interface PublicQuote {
  number: string; status: "sent" | "accepted" | "refused"; unitCents: number; students: number; months: number; description: string;
  daily?: number | null; discountPct: number; vatPct: number; vatNote: string; terms: string; issuedOn: string; validUntil: string;
  extras: { label: string; quantity: number; unitCents: number }[]; company: Company; client: { name: string; contact: string; email: string; address: string }; schedule?: Schedule; dueDays?: number;
}
export type TrackState = "pending" | "proposal" | "expired" | "declined" | "refused" | "open";
export interface Tracking {
  state: TrackState; client: string; contact: string; email: string; createdAt: string; students: number | null; months: number | null;
  priceCents: number | null; discountPct: number; schedule: Schedule; reply: string; hasAccount: boolean; quote: PublicQuote | null;
}
export interface School {
  id: string; name: string; open: boolean; seats: number | null; students: number; startsOn: string | null; endsOn: string | null; quote: PublicQuote | null;
}
/** Demande faite par une école déjà cliente, depuis son espace. */
export interface SchoolRequest {
  id: string; purpose: Purpose; createdAt: string; students: number | null; months: number | null; priceCents: number | null; discountPct: number;
  schedule: Schedule; reply: string; state: TrackState | "cancelled"; quote: PublicQuote | null;
}
interface Usage { requests: number; answers: number; share: number }
/** Consommation, paiements et demandes d'une école. `extend` : conditions d'un ajout de places. */
export interface SchoolOverview {
  /** Où virer et à qui écrire. */
  pay: { bank: string; email: string };
  usage: Usage & { activeStudents: number }; students: (Usage & { id: string })[]; payments: Omit<Payment, "note">[]; requests: SchoolRequest[];
  extend: { months: number; unitCents: number; discountPct: number; vatPct: number; endsOn: string } | null; instant: boolean;
}
export interface SchoolAccess { suspended: boolean; schools: School[] }

/** Totaux d'une simulation ou d'un devis, avec le montant par mois (frais de service compris, autres lignes ajoutées exclues). */
export function priceSummary(q: { unitCents: number; students: number; months: number; discountPct: number; vatPct: number; extras?: PublicQuote["extras"] }) {
  const base = { students: q.students, months: q.months, limitCents: q.unitCents, feeCents: 0, discountPct: q.discountPct, vatPct: q.vatPct };
  const all = quoteTotals({ ...base, extras: q.extras ?? [] });
  const access = quoteTotals({ ...base, extras: (q.extras ?? []).filter((e) => isServiceFee(e, q.months)) });
  return { ...all, monthlyNet: Math.round(access.net / q.months) };
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error("Connexion impossible. Vérifiez votre réseau, puis réessayez.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? "Service indisponible pour le moment. Réessayez dans un instant.");
  return data as T;
}
const post = <T,>(url: string, body: object, token?: string | null) => call<T>(url, {
  method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
});

export const getPricing = () => call<Pricing>("/api/quote-request");
export const sendQuoteRequest = (body: object) => post<{ token?: string }>("/api/quote-request", body);
export const trackRequest = (token: string) => post<Tracking>("/api/quote-request?action=track", { token });
export const declineQuote = (token: string) => post("/api/quote-request?action=decline", { token });
/** Sans `password`, l'espace est ouvert pour le compte déjà connecté. */
export async function acceptQuote(token: string, password?: string) {
  return post<{ email: string }>("/api/quote-request?action=access", { token, password, agree: true }, password ? null : await getAccessToken());
}

/** Même forme que `adminRequest` : les écrans « Élèves » servent à l'administration et à l'école. */
export async function schoolRequest<T = unknown>(action: string, body: unknown = {}): Promise<T> {
  return post<T>(`/api/school?action=${encodeURIComponent(action)}`, body as object, await getAccessToken());
}
export type Requester = <T = unknown>(action: string, body?: unknown) => Promise<T>;

export const SchoolContext = createContext<{ access: SchoolAccess | null; reload: () => Promise<void> }>({ access: null, reload: async () => {} });
export const useSchool = () => useContext(SchoolContext);
