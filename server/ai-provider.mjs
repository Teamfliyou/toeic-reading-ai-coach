// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Fournisseur d'IA unique, choisi par l'administrateur pour tous les utilisateurs.
//
// Le catalogue décrit les fournisseurs gérés ; les clés API restent dans les
// variables d'environnement du serveur (jamais en base, jamais côté navigateur).
// `chat()` masque les différences entre l'API « OpenAI-compatible » (DeepSeek,
// OpenAI) et l'API Messages d'Anthropic, et renvoie un coût estimé uniforme.

import { DEEPSEEK_BASE_URL, DEEPSEEK_MODEL, computeCost } from "./deepseek-config.mjs";

/**
 * Prix en USD par million de tokens : { input (cache raté), cacheHit, output }.
 * DeepSeek : tarif officiel (voir deepseek-config.mjs). Les autres sont des
 * ORDRES DE GRANDEUR : l'administrateur peut les corriger dans l'onglet « IA ».
 */
export const PROVIDERS = {
  deepseek: {
    label: "DeepSeek",
    kind: "openai",
    baseUrl: DEEPSEEK_BASE_URL,
    envKey: "DEEPSEEK_API_KEY",
    defaultModel: DEEPSEEK_MODEL,
    models: [{ id: DEEPSEEK_MODEL, label: "DeepSeek Flash (rapide, économique)", price: { input: 0.15, cacheHit: 0.003, output: 0.6 } }],
  },
  openai: {
    label: "OpenAI",
    kind: "openai",
    baseUrl: "https://api.openai.com/v1",
    envKey: "OPENAI_API_KEY",
    defaultModel: "gpt-5-mini",
    models: [
      { id: "gpt-5-mini", label: "GPT-5 mini", price: { input: 0.25, cacheHit: 0.025, output: 2 } },
      { id: "gpt-5", label: "GPT-5", price: { input: 1.25, cacheHit: 0.125, output: 10 } },
    ],
  },
  // OpenRouter : une seule clé donne accès à des centaines de modèles (dont des modèles gratuits,
  // dont l'identifiant se termine par « :free »). L'administrateur peut saisir N'IMPORTE quel
  // identifiant du catalogue (https://openrouter.ai/models), par exemple « vendeur/modele:free ».
  openrouter: {
    label: "OpenRouter (modèles gratuits ou payants)",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    envKey: "OPENROUTER_API_KEY",
    defaultModel: "openrouter/free",
    models: [
      { id: "openrouter/free", label: "Routeur gratuit (choisit un modèle gratuit disponible)", price: { input: 0, cacheHit: 0, output: 0 } },
    ],
  },
  anthropic: {
    label: "Anthropic (Claude)",
    kind: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    envKey: "ANTHROPIC_API_KEY",
    defaultModel: "claude-haiku-5-5",
    models: [
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", price: { input: 1, cacheHit: 0.1, output: 5 } },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", price: { input: 3, cacheHit: 0.3, output: 15 } },
    ],
  },
};

export const DEFAULT_PROVIDER = "deepseek";

/** Vrai si une clé API est présente côté serveur pour ce fournisseur. */
export function providerConfigured(id, env = process.env) {
  const provider = PROVIDERS[id];
  return Boolean(provider && String(env[provider.envKey] ?? "").trim());
}

/** Prix applicable : surcharge de l'administrateur, sinon catalogue, sinon valeur prudente. */
export function priceFor(providerId, model, override) {
  const catalog = PROVIDERS[providerId]?.models.find((m) => m.id === model)?.price;
  // OpenRouter : tout modèle « :free » (ou le routeur gratuit) coûte 0 ; un autre modèle inconnu
  // garde le tarif prudent ci-dessous tant que l'administrateur n'a pas saisi son vrai prix.
  const free = providerId === "openrouter" && (model === "openrouter/free" || String(model).endsWith(":free"));
  const base = catalog ?? (free ? { input: 0, cacheHit: 0, output: 0 } : { input: 3, cacheHit: 0.3, output: 15 });
  const pick = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) >= 0 && value !== null && value !== "" ? Number(value) : fallback);
  return {
    input: pick(override?.input, base.input),
    cacheHit: pick(override?.cacheHit, base.cacheHit ?? base.input),
    output: pick(override?.output, base.output),
  };
}

/**
 * Limites PAR ÉLÈVE déduites automatiquement du prix du modèle choisi : plus le modèle est cher
 * (ou plus son débit gratuit est précieux), plus on est strict, pour que la classe ne « crame »
 * pas le budget. L'administrateur peut les remplacer (voir ai-settings.mjs).
 *   daily     : demandes IA (explications + relances) par élève et par jour
 *   perMinute : demandes par minute et par élève
 *   course    : mini-cours générés par élève et par jour
 */
export function autoLimits(price) {
  const out = Number(price?.output) || 0;
  const inp = Number(price?.input) || 0;
  if (out === 0 && inp === 0) return { daily: 8, perMinute: 2, course: 2, tier: "gratuit" };
  if (out <= 1) return { daily: 20, perMinute: 3, course: 4, tier: "économique" };
  if (out <= 5) return { daily: 12, perMinute: 3, course: 3, tier: "intermédiaire" };
  return { daily: 6, perMinute: 2, course: 2, tier: "cher" };
}

/** Limites effectives : choix de l'administrateur, sinon variables d'environnement, sinon automatiques. */
export function effectiveLimits(settings) {
  const auto = autoLimits(priceFor(settings.provider, settings.model, settings.price));
  const env = (name) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : null);
  const custom = settings.limits ?? {};
  return {
    daily: custom.daily ?? env("AI_DAILY_LIMIT") ?? auto.daily,
    perMinute: custom.perMinute ?? env("AI_PER_MINUTE") ?? auto.perMinute,
    course: custom.course ?? env("AI_COURSE_DAILY_LIMIT") ?? auto.course,
    tier: auto.tier,
  };
}

/** Coût d'un appel à partir des compteurs de tokens normalisés. */
export function costFromTokens({ inputTokens, outputTokens, cacheHitTokens }, price) {
  const hit = Math.min(inputTokens, cacheHitTokens);
  const miss = Math.max(0, inputTokens - hit);
  return Number(((miss * price.input + hit * price.cacheHit + outputTokens * price.output) / 1e6).toFixed(6));
}

/** Clé de cache des explications : inchangée pour DeepSeek, préfixée pour les autres. */
export function cacheModelId(settings) {
  return settings.provider === DEFAULT_PROVIDER ? settings.model : `${settings.provider}/${settings.model}`;
}

function httpError(status, raw) {
  const error = new Error(`${status}${raw ? ` : ${raw}` : ""}`);
  error.statusCode = status;
  return error;
}

/**
 * Appel de chat vers l'IA choisie par l'administrateur.
 * @param {object} settings  { provider, model, price? } (voir ai-settings.mjs)
 * @param {object} request   { system, messages:[{role,content}], json, maxTokens, userId, timeoutMs }
 * @returns {Promise<{content:string, usage:object}>}
 */
export async function chat(settings, { system, messages, json = false, maxTokens = 1024, temperature, userId, timeoutMs, mask = (t) => t } = {}) {
  const provider = PROVIDERS[settings.provider];
  if (!provider) throw new Error("Fournisseur d'IA inconnu.");
  const apiKey = String(process.env[provider.envKey] ?? "").trim();
  if (!apiKey) {
    throw Object.assign(new Error("Aucune IA n'est configurée : l'administrateur doit renseigner la clé du fournisseur choisi."), {
      statusCode: 503,
      code: "ai_unconfigured",
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs || Number(process.env.DEEPSEEK_TIMEOUT_MS) || 22000);
  const price = priceFor(settings.provider, settings.model, settings.price);
  try {
    if (provider.kind === "anthropic") {
      const res = await fetch(`${provider.baseUrl}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model: settings.model,
          max_tokens: maxTokens,
          ...(temperature !== undefined ? { temperature } : {}),
          ...(system ? { system } : {}),
          messages,
          ...(userId ? { metadata: { user_id: String(userId).slice(0, 256) } } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw httpError(res.status, mask(await res.text().catch(() => "")));
      const data = await res.json();
      const content = (data?.content ?? []).map((part) => (part?.type === "text" ? part.text : "")).join("");
      const cacheHit = Number(data?.usage?.cache_read_input_tokens) || 0;
      const inputTokens = (Number(data?.usage?.input_tokens) || 0) + cacheHit;
      const outputTokens = Number(data?.usage?.output_tokens) || 0;
      const usage = { inputTokens, outputTokens, cacheHitTokens: cacheHit };
      return {
        content,
        truncated: data?.stop_reason === "max_tokens",
        usage: { ...usage, estimatedUsd: costFromTokens(usage, price), model: settings.model, provider: settings.provider },
      };
    }

    const body = {
      model: settings.model,
      messages: system ? [{ role: "system", content: system }, ...messages] : messages,
      stream: false,
    };
    if (settings.provider === "openai") body.max_completion_tokens = maxTokens;
    else body.max_tokens = maxTokens;
    // GPT-5 n'accepte que la température par défaut.
    if (temperature !== undefined && settings.provider !== "openai") body.temperature = temperature;
    // Beaucoup de modèles OpenRouter (surtout gratuits) refusent `response_format` : on s'appuie
    // alors sur le prompt (JSON demandé) et sur le nettoyage/relance déjà faits par l'appelant.
    if (json && settings.provider !== "openrouter") body.response_format = { type: "json_object" };
    if (settings.provider === "deepseek" && String(process.env.DEEPSEEK_THINKING_ENABLED).toLowerCase() !== "true") {
      body.thinking = { type: "disabled" };
    }
    if (userId) body[settings.provider === "openrouter" ? "user" : "user_id"] = String(userId).slice(0, 512);

    const res = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(settings.provider === "openrouter"
          ? { "HTTP-Referer": process.env.OPENROUTER_REFERER || "https://github.com/Teamfliyou/toeic-reading-ai-coach", "X-Title": "Lernoviq TOEIC" }
          : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw httpError(res.status, mask(await res.text().catch(() => "")));
    const data = await res.json();
    // Certains modèles « raisonneurs » laissent leur réflexion entre <think>…</think> : on la retire.
    const content = String(data?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    const truncated = data?.choices?.[0]?.finish_reason === "length";
    if (settings.provider === "deepseek" && price.input === 0.15 && price.output === 0.6) {
      // Tarif officiel : on garde le calcul historique (heures de pointe comprises).
      return { content, truncated, usage: { ...computeCost(data?.usage, { model: settings.model }), provider: settings.provider } };
    }
    const inputTokens = Number(data?.usage?.prompt_tokens) || 0;
    const cacheHit = Number(data?.usage?.prompt_cache_hit_tokens ?? data?.usage?.prompt_tokens_details?.cached_tokens) || 0;
    const usage = { inputTokens, outputTokens: Number(data?.usage?.completion_tokens) || 0, cacheHitTokens: cacheHit };
    return {
      content,
      truncated,
      usage: { ...usage, estimatedUsd: costFromTokens(usage, price), model: settings.model, provider: settings.provider },
    };
  } finally {
    clearTimeout(timeout);
  }
}
