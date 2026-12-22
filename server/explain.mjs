// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { checkRateLimit, clientIp } from "./rate-limit.mjs";
import { PROMPT_VERSION, addUsage, estimateCostUsd } from "./deepseek-config.mjs";
import { chat, cacheModelId, providerConfigured, effectiveLimits, PROVIDERS } from "./ai-provider.mjs";
import { getAiSettings } from "./ai-settings.mjs";
import { parseExplanation } from "./explanation-schema.mjs";
import { storeConfigured, getCachedExplanation, saveExplanation, touchExplanation } from "./store.mjs";
import { quotaConfigured, reserve, finalize, release, currentMonth } from "./quota.mjs";
import { getLimits, siteBudget } from "./limits.mjs";
import { authConfigured, currentAiUser } from "./auth.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataset = JSON.parse(
  readFileSync(join(__dirname, "../data/questions.json"), "utf8")
);

/** Masque toute clé API présente dans un message et borne sa longueur. */
export function maskSecret(text) {
  return String(text ?? "")
    .replace(/(Bearer\s+|sk-)[A-Za-z0-9_-]{8,}/g, "[clé masquée]")
    .slice(0, 200);
}

// Taille maximale acceptée pour le corps d'une requête d'explication (16 Ko).
const MAX_BODY_BYTES = 16 * 1024;

/** Lit un booléen d'environnement ; `fallback` si la variable est absente. */
function envFlag(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === "") return fallback;
  return String(value).toLowerCase() !== "false";
}

/**
 * Refuse une requête navigateur provenant d'une autre origine (proxy ouvert).
 * Les clients sans en-tête `Origin` (curl, serveur à serveur) restent acceptés.
 */
function isAllowedOrigin(req) {
  if (!envFlag("EXPLAIN_RESTRICT_ORIGIN", true)) return true;
  const origin = req?.headers?.origin;
  if (!origin) return true;
  try {
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const SYSTEM_PROMPT = `Tu es un professeur d'anglais expert du TOEIC, pédagogue, précis et bienveillant. Tu expliques les erreurs de grammaire et de vocabulaire de la partie Reading (compréhension écrite) du nouveau TOEIC.

Règles strictes :
- Rédige les explications en français, mais tout contenu d'exercice (exemples, mini-question et ses choix A à D) doit être écrit en anglais, jamais en français.
- Les champs diagnostic, resolution et tip font chacun au maximum 50 mots. Le cours est plus détaillé.\n- Analyse le thème précis de la question (temps, prépositions, vocabulaire, connecteurs, compréhension...).\n- Explique une règle correcte, adapte-la à la faute précise et propose une mini-question inédite.
- Ne répète pas la question, va droit au but.
- Réponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni après, sans bloc de code.

Le format JSON attendu est exactement :
{
  "diagnostic": "Pourquoi la réponse choisie par l'utilisateur est fausse",
  "resolution": "Pourquoi la bonne réponse est correcte",
  "tip": "Une astuce courte pour repérer ce piège récurrent au TOEIC",
  "lesson": {
    "topic": "Thème grammatical ou compétence précise, en français",
    "title": "Titre clair du cours",
    "rule": "Règle pédagogique en français, détaillée en 80 à 130 mots",
    "example": "Un nouvel exemple anglais avec son explication française",
    "exercise": "Une mini-question originale rédigée en anglais avec quatre choix A, B, C et D en anglais",
    "answer": "Bonne lettre, réponse et justification pédagogique",
    "tip": "Méthode concrète pour éviter cette erreur au TOEIC"
  }
}`;

function buildUserPrompt(question, selectedKey) {
  const optionsText = question.options
    .map((o) => `${o.key}. ${o.text}`)
    .join("\n");

  return [
    `Partie ${question.part} du TOEIC.`,
    question.context ? `Document à analyser :\n${question.context.slice(0, 4500)}` : "",
    "",
    `Énoncé : ${question.prompt}`,
    "",
    "Choix proposés :",
    optionsText,
    "",
    `Réponse choisie par l'élève : ${selectedKey}`,
    `Bonne réponse : ${question.correctKey}`,
    "",
    "Explique l'erreur dans le format JSON demandé.",
  ].join("\n");
}

/** Met en forme les documents d'un passage (un document par bloc, un paragraphe par ligne). */
export function renderDocuments(docs) {
  if (!Array.isArray(docs)) return "";
  return docs
    .map((d) => `${d?.title ?? ""}\n${Array.isArray(d?.body) ? d.body.join("\n") : ""}`)
    .join("\n\n");
}

export async function findQuestion(questionId) {
  // Les IDs du seed Supabase sont des UUID, différents des IDs du JSON local.
  const local = dataset.questions.find((q) => q.id === questionId);
  if (local) {
    const passage = dataset.passages.find(p => p.id === local.passageId);
    return { ...local, context: renderDocuments(passage?.documents) };
  }

  const baseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const apiKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!baseUrl || !apiKey) return null;

  const url = new URL("/rest/v1/questions", baseUrl);
  url.searchParams.set("id", "eq." + questionId);
  url.searchParams.set("select", "id,part,prompt,options,correct_key,passage_id");
  url.searchParams.set("limit", "1");

  const response = await fetch(url, {
    headers: { apikey: apiKey },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Impossible de récupérer la question Supabase.");
  const rows = await response.json();
  const row = rows[0];
  if (!row) return null;
  let context = "";
  if (row.passage_id) {
    const passageUrl = new URL("/rest/v1/passages", baseUrl);
    passageUrl.searchParams.set("id", "eq." + row.passage_id);
    passageUrl.searchParams.set("select", "documents");
    passageUrl.searchParams.set("limit", "1");
    try {
      const passageResponse = await fetch(passageUrl, {
        headers: { apikey: apiKey },
        signal: AbortSignal.timeout(5000),
      });
      if (passageResponse.ok) {
        const passages = await passageResponse.json();
        context = renderDocuments(passages[0]?.documents);
      }
    } catch { /* Un passage indisponible ne bloque pas la correction. */ }
  }
  return {
    id: row.id, part: row.part, prompt: row.prompt,
    options: row.options, correctKey: row.correct_key, context,
  };
}

export async function explainMistake(questionId, selectedKey, options = {}) {
  // L'IA est celle choisie par l'administrateur : jamais de clé fournie par l'élève.
  const settings = options.settings ?? (await getAiSettings());
  if (!providerConfigured(settings.provider)) {
    throw Object.assign(
      new Error("Le coach IA n'est pas encore activé : l'administrateur doit configurer le fournisseur d'IA."),
      { statusCode: 503, code: "ai_unconfigured" }
    );
  }

  const question = await findQuestion(questionId);
  if (!question) {
    throw new Error("Question introuvable.");
  }

  const startedAt = Date.now();
  const userPrompt = buildUserPrompt(question, selectedKey);
  const RETRY_NOTE =
    'Ta réponse précédente était invalide ou tronquée. Réponds de nouveau par un objet JSON COMPLET et COMPACT : "diagnostic", "resolution" et "tip" (30 mots maximum chacun) et "lesson": null.';

  let usage = null; // coût cumulé : toute tentative ayant reçu une réponse est facturée
  const fail = (message, extra) => {
    const error = new Error(message);
    Object.assign(error, extra, { usage });
    return error;
  };

  try {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const messages = [{ role: "user", content: userPrompt }];
      if (attempt === 2) messages.push({ role: "user", content: RETRY_NOTE });

      let result;
      try {
        result = await chat(settings, {
          system: SYSTEM_PROMPT,
          messages,
          json: true,
          maxTokens: Number(process.env.DEEPSEEK_MAX_TOKENS) || 1024,
          userId: options.userId,
          mask: maskSecret,
        });
      } catch (error) {
        if (error && error.statusCode && !error.usage) {
          // Conservé pour que l'appelant distingue budget (402), saturation (429)
          // et clé refusée (401).
          const label = PROVIDERS[settings.provider]?.label ?? "L'IA";
          throw fail(`${label} a répondu ${error.message}`, { statusCode: error.statusCode, code: error.code });
        }
        throw error;
      }

      usage = addUsage(usage, result.usage);
      const parsed = parseExplanation(result.content);
      if (parsed.ok) {
        return {
          explanation: parsed.explanation,
          lesson: attempt === 1 ? parsed.lesson : null,
          latencyMs: Date.now() - startedAt,
          usage,
        };
      }
    }

    throw fail(
      "Le coach n'a pas pu formuler une explication lisible cette fois. Réessayez dans un instant ; la bonne réponse reste affichée.",
      { statusCode: 502, code: "unparsable" }
    );
  } catch (error) {
    // Une erreur réseau/timeout en 2e tentative ne doit pas faire oublier le
    // coût de la 1re : l'appelant en a besoin pour la réconciliation du budget.
    if (error && typeof error === "object" && !("usage" in error)) error.usage = usage;
    throw error;
  }
}

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  // Certains runtimes (ex. serverless) fournissent déjà le corps analysé.
  if (req.body !== undefined && req.body !== null && typeof req.body !== "function") {
    const text = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    if (text.length > maxBytes) {
      const error = new Error("Requête trop volumineuse.");
      error.statusCode = 413;
      return Promise.reject(error);
    }
    return Promise.resolve(text);
  }

  return new Promise((resolve, reject) => {
    let data = "";
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      data += chunk;
      if (data.length > maxBytes) {
        const error = new Error("Requête trop volumineuse.");
        error.statusCode = 413;
        fail(error);
        // On draine le reste du corps sans l'accumuler, afin de pouvoir
        // renvoyer une réponse 413 propre au lieu de couper la connexion.
        req.resume?.();
      }
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(data);
    });
    req.on("error", fail);
  });
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

/**
 * Gestionnaire commun des appels IA (explication, question de relance) : contrôle
 * d'origine, identité, débit, cache, réservation de quota/budget, appel, réconciliation
 * du coût. `spec` fournit la partie propre à chaque endpoint :
 *   parse(body)            -> { ok, input } | { ok: false, error }
 *   cached?(input)         -> réponse déjà disponible (sans quota) ou null
 *   execute(input, ctx)    -> { response, usage } (ctx : { aiUser, settings }) ; scope? et dailyLimit? isolent un quota
 *   estimateUsd?()         -> réservation a priori
 */
export async function handleAiEndpoint(req, res, spec) {
  if (req.method && req.method !== "POST") {
    return sendJson(res, 405, { error: "Méthode non autorisée." });
  }

  if (!isAllowedOrigin(req)) {
    return sendJson(res, 403, { error: "Origine non autorisée." });
  }

  // Identité Supabase : la connexion est obligatoire dès que l'authentification est configurée.
  let aiUser = null;
  if (authConfigured()) {
    aiUser = await currentAiUser(req).catch(() => null);
  }

  // Réservation de quota/budget à libérer en cas d'échec.
  let eventId = null;

  try {
    {
      const requireAuth = envFlag("AI_FREE_REQUIRES_AUTH", authConfigured());
      if (requireAuth && !aiUser) {
        return sendJson(res, 401, {
          error: "Connexion requise pour utiliser le coach IA.",
          code: "auth_required",
        });
      }

      // Débit : par utilisateur connecté, sinon par IP. La limite par
      // utilisateur est aussi appliquée de façon atomique en base (réservation).
      const byUser = Boolean(aiUser);
      const limit = byUser
        ? effectiveLimits(await getAiSettings()).perMinute
        : Number(process.env.EXPLAIN_RATE_LIMIT) || 60;
      const windowMs = byUser
        ? Number(process.env.AI_PER_MINUTE_WINDOW_MS) || 60000
        : Number(process.env.EXPLAIN_RATE_WINDOW_MS) || 600000;
      const rate = checkRateLimit(
        byUser ? `user:${aiUser.id}${spec.scope ? `:${spec.scope}` : ""}` : `explain:${clientIp(req)}`,
        { limit, windowMs }
      );
      if (!rate.ok) {
        res.setHeader("Retry-After", String(rate.retryAfterSec));
        return sendJson(res, 429, {
          error:
            "Trop de requêtes vers le coach IA. Merci de patienter quelques instants.",
          code: "rate",
        });
      }
    }

    let raw;
    try {
      raw = await readBody(req, MAX_BODY_BYTES);
    } catch (error) {
      if (error && error.statusCode === 413) {
        return sendJson(res, 413, { error: "Requête trop volumineuse." });
      }
      throw error;
    }

    let body = {};
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return sendJson(res, 400, { error: "JSON invalide." });
    }

    const parsed = spec.parse(body);
    if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });
    const input = parsed.input;

    const settings = await getAiSettings();

    // Réponse déjà disponible (cache partagé) : ni quota ni appel à l'IA.
    if (spec.cached) {
      const hit = await spec.cached(input, settings);
      if (hit) return sendJson(res, 200, hit);
    }

    if (!providerConfigured(settings.provider)) {
      return sendJson(res, 503, {
        error: "Le coach IA n'est pas encore activé par l'administrateur ; les exercices restent accessibles.",
        code: "ai_unconfigured",
      });
    }

    // Réservation atomique du quota et du budget.
    if (quotaConfigured()) {
      const { limitUsd, suspendUsd } = await siteBudget();
      let reservation;
      try {
        reservation = await reserve({
          actor: (aiUser ? `user:${aiUser.id}` : `ip:${clientIp(req)}`) + (spec.scope ? `:${spec.scope}` : ""),
          dailyLimit: spec.dailyLimit
            ? spec.dailyLimit(settings)
            : aiUser
            ? effectiveLimits(settings).daily
            : Number(process.env.AI_ANON_DAILY_LIMIT) || 5,
          perMinute: aiUser
            ? effectiveLimits(settings).perMinute
            : Number(process.env.AI_ANON_PER_MINUTE) || 2,
          windowSeconds: 60,
          estimatedUsd: spec.estimateUsd ? spec.estimateUsd() : estimateCostUsd(),
          limitUsd,
          suspendUsd,
          month: currentMonth(),
          student: aiUser ? { id: aiUser.id, defaultCents: (await getLimits()).defaultCents } : null,
        });
      } catch {
        // Échec de la réservation (migration absente, Supabase indisponible) :
        // on refuse l'appel de clé serveur plutôt que de risquer un
        // dépassement de budget non contrôlé. Les exercices restent accessibles.
        return sendJson(res, 503, {
          error:
            "Service d'explications IA temporairement indisponible ; les exercices restent accessibles.",
          code: "unavailable",
        });
      }
      if (!reservation.ok) {
        const reasons = {
          quota:
            "Quota quotidien d'explications IA atteint. Réessayez demain ; les exercices restent accessibles.",
          rate:
            "Trop de requêtes vers le coach IA. Merci de patienter quelques instants.",
          budget:
            "Le budget mensuel d'explications IA est atteint ; les exercices restent accessibles.",
          student_budget:
            "Vous avez utilisé tout votre budget IA du mois. Il se renouvelle le 1er du mois prochain ; les exercices restent accessibles.",
          suspended:
            "L'accès de votre établissement est suspendu. Contactez votre établissement.",
          in_flight: "Une explication est déjà en cours pour ce compte.",
          unavailable: "Service d'explications IA temporairement indisponible.",
        };
        return sendJson(res, 429, {
          error: reasons[reservation.reason] || reasons.unavailable,
          code: reservation.reason,
        });
      }
      eventId = reservation.eventId;
    }

    const result = await spec.execute(input, { aiUser, settings });

    // Réconciliation du budget : la réservation devient le coût réel.
    if (eventId) {
      await finalize(eventId, result.usage?.estimatedUsd ?? 0).catch(() => {});
      eventId = null;
    }

    return sendJson(res, 200, result.response);
  } catch (error) {
    if (eventId) {
      // Si DeepSeek a répondu (donc facturé) mais que le résultat est inutilisable,
      // le coût réel reste imputé au budget ; sinon la réservation est rendue.
      const billed = error?.usage?.estimatedUsd;
      if (billed > 0) await finalize(eventId, billed).catch(() => {});
      else await release(eventId).catch(() => {});
      eventId = null;
    }

    // 502 : réponse du modèle illisible après nouvelle tentative.
    if (error && error.code === "unparsable") {
      return sendJson(res, 502, { error: error.message, code: "unparsable" });
    }
    // 422 : rien d'exploitable à analyser (erreurs retirées de la banque).
    if (error && error.code === "no_mistakes") {
      return sendJson(res, 422, { error: error.message, code: "no_mistakes" });
    }
    // 503 : fournisseur choisi sans clé côté serveur.
    if (error && error.code === "ai_unconfigured") {
      return sendJson(res, 503, { error: error.message, code: "ai_unconfigured" });
    }
    // 401/403 : clé du fournisseur refusée (problème de configuration, pas de l'élève).
    if (error && (error.statusCode === 401 || error.statusCode === 403)) {
      return sendJson(res, 503, {
        error: "Le coach IA est momentanément indisponible (configuration à vérifier par l'administrateur).",
        code: "ai_key_invalid",
      });
    }

    // 402 = solde DeepSeek insuffisant ; traité comme budget épuisé.
    if (error && (error.statusCode === 402 || error.statusCode === 429)) {
      const isBudget = error.statusCode === 402;
      return sendJson(res, isBudget ? 503 : 429, {
        error: isBudget
          ? "Le budget d'explications IA est épuisé ; les exercices restent accessibles."
          : "Le service d'explications IA est momentanément saturé. Réessayez dans un instant.",
        code: isBudget ? "budget" : "rate",
      });
    }

    const message = maskSecret(
      error instanceof Error ? error.message : "Erreur inconnue du serveur."
    );
    return sendJson(res, 500, { error: message });
  }
}

const explainSpec = {
  parse(body) {
    const { questionId, selectedKey } = body;
    if (typeof questionId !== "string" || !questionId.trim() || questionId.length > 200) {
      return { ok: false, error: "Champ `questionId` requis (chaîne de 200 caractères maximum)." };
    }
    if (!["A", "B", "C", "D"].includes(selectedKey)) {
      return { ok: false, error: "`selectedKey` invalide." };
    }
    return { ok: true, input: { questionId, selectedKey } };
  },

  // Cache partagé : une explication identique déjà générée est resservie.
  async cached({ questionId, selectedKey }, settings) {
    if (!storeConfigured()) return null;
    const cached = await getCachedExplanation({
      questionId,
      selectedKey,
      promptVersion: PROMPT_VERSION,
      model: cacheModelId(settings),
    }).catch(() => null);
    if (!cached) return null;
    touchExplanation(cached.id).catch(() => {});
    return { explanation: cached.payload, lesson: cached.lesson ?? null, latencyMs: 0, cached: true };
  },

  async execute({ questionId, selectedKey }, { aiUser, settings }) {
    const result = await explainMistake(questionId, selectedKey, {
      userId: aiUser?.id,
      settings,
    });
    // Enregistrement de la réponse IA : historique + cache partagé.
    if (storeConfigured()) {
      await saveExplanation({
        questionId,
        selectedKey,
        promptVersion: PROMPT_VERSION,
        model: cacheModelId(settings),
        payload: result.explanation,
        lesson: result.lesson,
        userId: aiUser?.id ?? null,
        usage: result.usage,
      }).catch(() => {});
    }
    return {
      usage: result.usage,
      response: {
        explanation: result.explanation,
        lesson: result.lesson,
        latencyMs: result.latencyMs,
      },
    };
  },
};

export const handleExplain = (req, res) => handleAiEndpoint(req, res, explainSpec);

export async function handleHealth(req, res) {
  const settings = await getAiSettings().catch(() => null);
  const ready = Boolean(settings && providerConfigured(settings.provider));
  sendJson(res, 200, {
    aiReady: ready,
    aiProvider: ready ? PROVIDERS[settings.provider].label : null,
    // Conservé pour les anciens clients.
    hasDeepSeekKey: Boolean(process.env.DEEPSEEK_API_KEY),
  });
}
