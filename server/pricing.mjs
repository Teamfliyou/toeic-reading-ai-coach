// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Tarifs affichés sur le site et simulation de devis : réglés dans Admin > Devis > Tarifs du site.
//
// L'école choisit un prix par élève et par mois. Une part de ce prix (`aiPct`) devient le budget IA de
// l'élève, le reste revient au site. Cette répartition n'est jamais envoyée au site public.
// S'y ajoutent des frais de service fixes par établissement et par mois (`orgCents`).
import { rpc } from "./bank/db.mjs";
import { getAiSettings } from "./ai-settings.mjs";
import { actionCosts, db, getLimits } from "./limits.mjs";
import { currentMonth } from "./quota.mjs";

const STEP = 100;
const TTL_MS = 60_000;
export const DEFAULT_PRICING = {
  soloCents: 1000, soloNote: "Aucun paiement n'est demandé pour l'instant.", soloOpen: false,
  orgCents: 1000, minCents: 100, maxCents: 2000, defaultCents: 100, aiPct: 10, dueDays: 30, autoAccept: "clients",
  commitments: [[3, 0], [6, 5], [10, 5], [12, 10], [24, 15]].map(([months, pct]) => ({ months, pct })),
};
/** Devis envoyés sans attendre l'administration : aucun, ceux des écoles déjà clientes, ou tous. */
const AUTO = ["none", "clients", "all"];
let cached = null;
export const resetPricingCache = () => { cached = null; };

const whole = (value, label, min, max) => {
  const n = value === "" || value === null || value === undefined ? NaN : Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} : valeur invalide.`);
  return n;
};
const euros = (value, label) => {
  const n = whole(value, label, STEP, 100_000);
  if (n % STEP) throw new Error(`${label} : indiquez un montant en euros entiers.`);
  return n;
};

export function parsePricing(input) {
  const p = { ...DEFAULT_PRICING, ...(input ?? {}) };
  const list = Array.isArray(p.commitments) ? p.commitments : [];
  if (!list.length || list.length > 8) throw new Error("Proposez entre 1 et 8 durées d'engagement.");
  const out = {
    soloCents: whole(p.soloCents, "Prix pour un particulier", 0, 100_000),
    soloNote: typeof p.soloNote === "string" ? p.soloNote.replace(/\s+/g, " ").trim().slice(0, 200) : "",
    soloOpen: p.soloOpen === true,
    orgCents: whole(p.orgCents, "Frais de service par établissement", 0, 100_000),
    minCents: euros(p.minCents, "Prix minimum"), maxCents: euros(p.maxCents, "Prix maximum"), defaultCents: euros(p.defaultCents, "Prix conseillé"),
    aiPct: whole(p.aiPct, "Part réservée à l'IA (0 à 100 %)", 0, 100),
    dueDays: whole(p.dueDays, "Délai de paiement (0 à 120 jours)", 0, 120),
    autoAccept: AUTO.includes(p.autoAccept) ? p.autoAccept : "none",
    commitments: list.map((c) => {
      const pct = Number(c?.pct);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new Error("Remise : entre 0 et 100 %.");
      return { months: whole(c?.months, "Durée d'engagement (1 à 60 mois)", 1, 60), pct: Math.round(pct * 100) / 100 };
    }).sort((a, b) => a.months - b.months),
  };
  if (new Set(out.commitments.map((c) => c.months)).size !== out.commitments.length) throw new Error("Chaque durée d'engagement ne peut apparaître qu'une fois.");
  if (out.minCents > out.defaultCents || out.defaultCents > out.maxCents) throw new Error("Le prix conseillé doit être entre le minimum et le maximum.");
  if (out.maxCents - out.minCents > 100 * STEP) throw new Error("100 € d'écart maximum entre le minimum et le maximum.");
  return out;
}

const roundDown = (n) => { const step = n >= 1000 ? 100 : n >= 100 ? 10 : 1; return Math.floor(n / step) * step; };

/** Ce que donne un prix : budget IA, frais, explications par mois (arrondies vers le bas) et par jour. */
export function levelFor(priceCents, aiPct, costEur) {
  const limitCents = Math.round((priceCents * aiPct) / 100);
  const byBudget = limitCents === 0 ? 0 : costEur > 0 ? Math.floor(limitCents / 100 / costEur) : Infinity;
  const daily = Math.min(100, Math.max(5, Math.floor(byBudget / 150) * 5));
  return { priceCents, limitCents, feeCents: priceCents - limitCents, daily, explanations: roundDown(Math.min(byBudget, daily * 30)) };
}

export const readPricing = async () => parsePricing(await db("setting_read", { p_key: "pricing" }));

async function explainCost() {
  const [settings, limits] = [await getAiSettings(), await getLimits()];
  // La taille mesurée des réponses affine le calcul ; sans elle, on garde l'estimation.
  const overview = await rpc("limits_overview", { p_default_cents: limits.defaultCents, p_month: currentMonth() }).catch(() => null);
  return actionCosts(settings, overview?.explain).explain;
}
export const levelOf = async (pricing, priceCents) => levelFor(priceCents, pricing.aiPct, await explainCost());

export async function savePricing(input, actor) {
  const value = parsePricing(input);
  await db("setting_write", { p_key: "pricing", p_value: value, p_actor: actor });
  resetPricingCache();
  return value;
}

/** Tarifs publics, avec ce que l'école obtient pour chaque prix possible. */
export async function publicPricing({ vatPct, vatNote }) {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const p = await readPricing();
  const cost = await explainCost();
  const levels = [];
  for (let cents = p.minCents; cents <= p.maxCents; cents += STEP) {
    const { priceCents, explanations, daily } = levelFor(cents, p.aiPct, cost);
    levels.push({ priceCents, explanations, daily });
  }
  const value = { soloCents: p.soloCents, soloNote: p.soloNote, soloOpen: p.soloOpen, orgCents: p.orgCents, defaultCents: p.defaultCents, levels, commitments: p.commitments, dueDays: p.dueDays, instant: p.autoAccept === "all", vatPct, vatNote };
  cached = { at: Date.now(), value };
  return value;
}

/** Frais de service de l'établissement, en ligne du devis (même intitulé dans src/lib/quotes.ts). */
export const serviceFee = (orgCents, months) => (orgCents > 0 ? [{ label: "Frais de service, par mois", quantity: months, unitCents: orgCents }] : []);

/** Texte de l'offre inscrit sur le devis créé en acceptant une demande. */
export const levelText = ({ explanations, daily }) => `Accès illimité aux exercices, examens blancs, révisions, vocabulaire et suivi des progrès.\n${
  explanations === 0 ? "Sans coach IA." : `Coach IA : environ ${explanations.toLocaleString("fr-FR")} explications d'erreurs par élève et par mois, ${daily} par jour au maximum.`}`;
