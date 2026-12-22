// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Limites IA en euros par élève et par mois, plafond du site, et coût de chaque action IA.
//
// Le contrôle est fait en base au moment de la réservation (ai_reserve_explain_student) :
// limite de l'élève, sinon celle de son organisation, sinon celle du site.
import { rpc, BankError } from "./bank/db.mjs";
import { storeConfigured } from "./store.mjs";
import { budgetLimits, currentMonth, eurPerUsd } from "./quota.mjs";
import { getAiSettings } from "./ai-settings.mjs";
import { costFromTokens, effectiveLimits, priceFor } from "./ai-provider.mjs";

export const DEFAULT_LIMIT_CENTS = 100;
const MAX_CENTS = 100_000;
const TTL_MS = 20_000;
const MIN_SAMPLES = 20;
let cached = null;
export const resetLimitsCache = () => { cached = null; };

/** Appel d'une fonction de supabase/limits_quotes.sql, avec un message clair si elle manque. */
export async function db(name, args, options) {
  try {
    return await rpc(name, args, options);
  } catch (error) {
    if (/^Migration manquante/.test(error.message)) throw new BankError("Migration manquante : exécutez supabase/limits_quotes.sql dans Supabase (SQL Editor).", { status: 503, expose: true });
    throw error;
  }
}

/** Taille moyenne estimée (tokens) d'un appel, d'après les consignes et la longueur des réponses attendues. */
export const TYPICAL_TOKENS = {
  explain: { inputTokens: 900, outputTokens: 700 },
  followUp: { inputTokens: 700, outputTokens: 220 },
  course: { inputTokens: 3000, outputTokens: 1900 },
};

/** Entier de min à max, ou `null` si la case est vide (= valeur héritée). */
export function optionalInt(value, label, min, max) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} : valeur invalide.`);
  return n;
}
export const parseLimitCents = (value) => optionalInt(value, "Limite par élève (0 à 1 000 €)", 0, MAX_CENTS);

function normalize(value) {
  return {
    defaultCents: parseLimitCents(value?.defaultCents) ?? DEFAULT_LIMIT_CENTS,
    siteCents: optionalInt(value?.siteCents, "Plafond du site (1 à 100 000 €)", 100, 10_000_000),
  };
}

/** Réglage courant. Ne lève jamais : sans base ou sans choix, 1 € par élève et le plafond d'environnement. */
export async function getLimits({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cached.at < TTL_MS) return cached.value;
  let value = normalize(null);
  if (storeConfigured()) {
    try { value = normalize(await db("setting_read", { p_key: "limits" }, { timeoutMs: 6000 })); } catch { /* valeurs par défaut */ }
  }
  cached = { at: Date.now(), value };
  return value;
}

/** Plafond mensuel de tout le site, en dollars : choix de l'administrateur, sinon variables d'environnement. */
export async function siteBudget() {
  const { siteCents } = await getLimits();
  if (siteCents === null) return budgetLimits();
  const usd = Number((siteCents / 100 / eurPerUsd()).toFixed(4));
  return { limitUsd: usd, suspendUsd: usd };
}

export async function saveLimits(input, actor) {
  const value = normalize(input);
  await db("setting_write", { p_key: "limits", p_value: value, p_actor: actor });
  resetLimitsCache();
  return value;
}

/** Coût en euros de chaque action, au tarif le plus haut du modèle choisi (heures pleines DeepSeek comprises). */
export function actionCosts(settings, sample, rate = eurPerUsd()) {
  const price = priceFor(settings.provider, settings.model, settings.price);
  // DeepSeek double son tarif officiel à certaines heures de la semaine (voir computeCost).
  const peak = settings.provider === "deepseek" && price.input === 0.15 && price.output === 0.6 ? 2 : 1;
  const measured = Number(sample?.count) >= MIN_SAMPLES;
  const explain = measured ? { inputTokens: Number(sample.input), outputTokens: Number(sample.output) } : TYPICAL_TOKENS.explain;
  const eur = (tokens) => costFromTokens({ ...tokens, cacheHitTokens: 0 }, price) * peak * rate;
  return { explain: eur(explain), followUp: eur(TYPICAL_TOKENS.followUp), course: eur(TYPICAL_TOKENS.course), measured, peak: peak > 1 };
}

/** Tout ce dont les écrans « Limites » et « Devis » ont besoin. */
export async function describeLimits() {
  const settings = await getAiSettings({ fresh: true });
  const limits = await getLimits({ fresh: true });
  const overview = await db("limits_overview", { p_default_cents: limits.defaultCents, p_month: currentMonth() });
  const { daily, course } = effectiveLimits(settings);
  const rate = eurPerUsd();
  return {
    ...limits,
    siteEffectiveCents: Math.round((await siteBudget()).suspendUsd * rate * 100),
    siteSpentCents: Number(overview.spentUsd) * rate * 100,
    students: overview.students,
    maxCents: overview.maxCents,
    model: settings.model,
    costs: actionCosts(settings, overview.explain, rate),
    daily, course, eurPerUsd: rate,
  };
}
