// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Réglage de l'IA du site (fournisseur + modèle), choisi par l'administrateur.
//
// Stocké dans `app_settings` (clé « ai », voir supabase/app_settings.sql) et lu
// avec un cache mémoire de quelques secondes. Sans Supabase, ou tant que
// l'administrateur n'a rien choisi, on retombe sur l'environnement : DeepSeek,
// comme avant cette mise à jour.

import { rest, storeConfigured } from "./store.mjs";
import { DEFAULT_PROVIDER, PROVIDERS, providerConfigured, priceFor, autoLimits, effectiveLimits } from "./ai-provider.mjs";

const TTL_MS = 20_000;
let cached = null; // { at, settings }

/** Oublie le cache (tests, enregistrement par l'administrateur). */
export function resetAiSettingsCache() {
  cached = null;
}

function fromEnv() {
  const provider = PROVIDERS[process.env.AI_PROVIDER] ? process.env.AI_PROVIDER : DEFAULT_PROVIDER;
  const model = process.env.AI_MODEL || PROVIDERS[provider].defaultModel;
  return { provider, model, price: null, source: "env" };
}

/** Valide et normalise un réglage venant de l'administrateur. */
export function normalizeSettings(input) {
  const provider = typeof input?.provider === "string" ? input.provider : "";
  if (!PROVIDERS[provider]) throw new Error("Fournisseur d'IA inconnu.");
  const model = String(input?.model ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{1,80}$/.test(model)) throw new Error("Nom de modèle invalide.");
  const number = (value) => {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 1000) throw new Error("Prix par million de tokens invalide (0 à 1000 $).");
    return n;
  };
  const price = { input: number(input?.price?.input), output: number(input?.price?.output) };
  const count = (value, label) => {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 500) throw new Error(`${label} : nombre entier de 1 à 500.`);
    return n;
  };
  const limits = {
    daily: count(input?.limits?.daily, "Demandes par élève et par jour"),
    perMinute: count(input?.limits?.perMinute, "Demandes par minute"),
    course: count(input?.limits?.course, "Mini-cours par jour"),
  };
  const hasLimits = Object.values(limits).some((v) => v !== null);
  const normalized = { provider, model, price: price.input === null && price.output === null ? null : price };
  return hasLimits ? { ...normalized, limits } : normalized;
}

/** Réglage courant : base de données, sinon environnement. Ne lève jamais. */
export async function getAiSettings({ fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && cached && now - cached.at < TTL_MS) return cached.settings;
  let settings = fromEnv();
  if (storeConfigured()) {
    try {
      const rows = await rest("app_settings?key=eq.ai&select=value,updated_at,updated_by&limit=1");
      const row = rows?.[0];
      if (row?.value) {
        settings = { ...normalizeSettings(row.value), source: "admin", updatedAt: row.updated_at, updatedBy: row.updated_by ?? null };
      }
    } catch {
      /* Table absente ou base indisponible : l'environnement fait foi. */
    }
  }
  cached = { at: now, settings };
  return settings;
}

/** Enregistre le choix de l'administrateur. */
export async function saveAiSettings(input, actorName) {
  const settings = normalizeSettings(input);
  if (!storeConfigured()) throw new Error("Supabase n'est pas configuré : impossible d'enregistrer le choix.");
  await rest("app_settings?on_conflict=key", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: [{ key: "ai", value: settings, updated_at: new Date().toISOString(), updated_by: actorName ?? null }],
  });
  resetAiSettingsCache();
  return getAiSettings({ fresh: true });
}

/** Vue pour l'onglet « IA » de l'administration (aucune clé n'est renvoyée). */
export async function describeAi() {
  const settings = await getAiSettings({ fresh: true });
  return {
    current: {
      ...settings,
      price: priceFor(settings.provider, settings.model, settings.price),
      limits: settings.limits ?? { daily: null, perMinute: null, course: null },
      effectiveLimits: effectiveLimits(settings),
      autoLimits: autoLimits(priceFor(settings.provider, settings.model, settings.price)),
    },
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({
      id,
      label: p.label,
      configured: providerConfigured(id),
      envKey: p.envKey,
      defaultModel: p.defaultModel,
      models: p.models,
    })),
    persistence: storeConfigured(),
  };
}

/** Vrai si l'IA choisie dispose d'une clé côté serveur. */
export async function aiReady() {
  const settings = await getAiSettings();
  return providerConfigured(settings.provider);
}
