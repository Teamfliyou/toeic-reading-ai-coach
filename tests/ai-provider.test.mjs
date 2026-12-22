// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// IA choisie par l'administrateur : fournisseurs, réglage, connexion obligatoire.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chat, costFromTokens, priceFor, providerConfigured, cacheModelId } from "../server/ai-provider.mjs";
import { getAiSettings, normalizeSettings, saveAiSettings, resetAiSettingsCache, describeAi } from "../server/ai-settings.mjs";
import { handleExplain } from "../server/explain.mjs";
import { resetRateLimit } from "../server/rate-limit.mjs";
import { resetAuthCache } from "../server/auth.mjs";
import {
  makeReq, makeRes, parseBody, makeRouter, jsonResponse, deepseekOk, setSupabaseEnv, clearSupabaseEnv,
} from "./helpers.mjs";

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };

beforeEach(() => {
  resetRateLimit();
  resetAuthCache();
  resetAiSettingsCache();
  clearSupabaseEnv();
  delete process.env.AI_PROVIDER;
  delete process.env.AI_MODEL;
  delete process.env.AI_FREE_REQUIRES_AUTH;
  process.env.DEEPSEEK_API_KEY = "sk-deepseek-test-0000000000";
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  resetAiSettingsCache();
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env, originalEnv);
});

test("normalizeSettings : fournisseur, modèle et prix validés", () => {
  assert.deepEqual(normalizeSettings({ provider: "openai", model: "gpt-5-mini" }), { provider: "openai", model: "gpt-5-mini", price: null });
  assert.deepEqual(normalizeSettings({ provider: "anthropic", model: "claude-haiku-5-5", price: { input: "1", output: 5 } }).price, { input: 1, output: 5 });
  assert.throws(() => normalizeSettings({ provider: "inconnu", model: "x1" }), /Fournisseur/);
  assert.throws(() => normalizeSettings({ provider: "openai", model: "mauvais modèle !" }), /modèle/);
  assert.throws(() => normalizeSettings({ provider: "openai", model: "gpt-5", price: { input: -1 } }), /Prix/);
});

test("réglage par défaut : DeepSeek depuis l'environnement, sans Supabase", async () => {
  const settings = await getAiSettings({ fresh: true });
  assert.equal(settings.provider, "deepseek");
  assert.equal(settings.source, "env");
  assert.equal(cacheModelId(settings), settings.model); // clé de cache inchangée pour DeepSeek
  process.env.AI_PROVIDER = "openai";
  assert.equal((await getAiSettings({ fresh: true })).provider, "openai");
  assert.equal(cacheModelId({ provider: "openai", model: "gpt-5" }), "openai/gpt-5");
});

test("le choix de l'administrateur enregistré en base remplace l'environnement", async () => {
  setSupabaseEnv();
  let stored = null;
  globalThis.fetch = makeRouter([
    { match: "rest/v1/app_settings", method: "POST", handler: (_u, init) => { stored = JSON.parse(init.body)[0]; return jsonResponse([], 201); } },
    { match: "rest/v1/app_settings", method: "GET", handler: () => jsonResponse(stored ? [{ value: stored.value, updated_at: "2026-12-03T10:00:00Z", updated_by: "zayd" }] : []) },
  ]);
  const saved = await saveAiSettings({ provider: "anthropic", model: "claude-haiku-5-5" }, "zayd");
  assert.equal(stored.key, "ai");
  assert.equal(saved.provider, "anthropic");
  assert.equal(saved.source, "admin");
  assert.equal(saved.updatedBy, "zayd");
  const view = await describeAi();
  assert.equal(view.providers.find((p) => p.id === "anthropic").configured, false);
  assert.ok(!JSON.stringify(view).includes("sk-"), "aucune clé ne doit être renvoyée");
});

test("table absente : on retombe sur l'environnement sans planter", async () => {
  setSupabaseEnv();
  globalThis.fetch = makeRouter([{ match: "app_settings", handler: () => jsonResponse({ message: "relation does not exist" }, 404) }]);
  assert.equal((await getAiSettings({ fresh: true })).provider, "deepseek");
});

test("priceFor et costFromTokens : surcharge de l'administrateur et cache", () => {
  const base = priceFor("openai", "gpt-5-mini");
  assert.equal(base.input, 0.25);
  assert.equal(priceFor("openai", "gpt-5-mini", { input: 2, output: null }).input, 2);
  assert.equal(priceFor("openai", "gpt-5-mini", { input: 2, output: null }).output, base.output);
  assert.ok(priceFor("openai", "modele-inconnu").output > 0, "un modèle inconnu reçoit un prix prudent");
  // 1 M de tokens d'entrée dont 500 k en cache, 100 k de sortie.
  const usd = costFromTokens({ inputTokens: 1_000_000, cacheHitTokens: 500_000, outputTokens: 100_000 }, { input: 1, cacheHit: 0.1, output: 2 });
  assert.equal(usd, 0.5 + 0.05 + 0.2);
});

test("chat OpenAI : max_completion_tokens, JSON demandé, usage et coût normalisés", async () => {
  process.env.OPENAI_API_KEY = "sk-openai-test";
  const router = makeRouter([{ match: "api.openai.com/v1/chat/completions", handler: () => jsonResponse({
    choices: [{ message: { content: "{\"ok\":true}" } }],
    usage: { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 400 } },
  }) }]);
  globalThis.fetch = router;
  const out = await chat({ provider: "openai", model: "gpt-5-mini" }, { system: "S", messages: [{ role: "user", content: "U" }], json: true, maxTokens: 300, userId: "u1" });
  const sent = JSON.parse(router.calls[0].init.body);
  assert.equal(router.calls[0].init.headers.Authorization, "Bearer sk-openai-test");
  assert.equal(sent.max_completion_tokens, 300);
  assert.equal(sent.max_tokens, undefined);
  assert.deepEqual(sent.response_format, { type: "json_object" });
  assert.deepEqual(sent.messages.map((m) => m.role), ["system", "user"]);
  assert.equal(out.content, "{\"ok\":true}");
  assert.equal(out.usage.cacheHitTokens, 400);
  assert.equal(out.usage.provider, "openai");
  assert.ok(out.usage.estimatedUsd > 0);
});

test("chat Anthropic : API Messages, system séparé, en-têtes x-api-key", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const router = makeRouter([{ match: "api.anthropic.com/v1/messages", handler: () => jsonResponse({
    content: [{ type: "text", text: "Bonjour " }, { type: "text", text: "!" }],
    usage: { input_tokens: 300, output_tokens: 50, cache_read_input_tokens: 100 },
  }) }]);
  globalThis.fetch = router;
  const out = await chat({ provider: "anthropic", model: "claude-haiku-5-5" }, { system: "S", messages: [{ role: "user", content: "U" }], maxTokens: 100 });
  const call = router.calls[0];
  assert.equal(call.init.headers["x-api-key"], "sk-ant-test");
  assert.equal(call.init.headers["anthropic-version"], "2023-06-01");
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.system, "S");
  assert.equal(sent.max_tokens, 100);
  assert.deepEqual(sent.messages, [{ role: "user", content: "U" }]);
  assert.equal(out.content, "Bonjour !");
  assert.equal(out.usage.inputTokens, 400); // entrée + lecture du cache
  assert.equal(out.usage.cacheHitTokens, 100);
});

test("chat sans clé API : erreur ai_unconfigured explicite, aucun appel réseau", async () => {
  const router = makeRouter([]);
  globalThis.fetch = router;
  await assert.rejects(chat({ provider: "openai", model: "gpt-5" }, { messages: [] }), (e) => e.code === "ai_unconfigured" && e.statusCode === 503);
  assert.equal(router.calls.length, 0);
  assert.equal(providerConfigured("openai"), false);
  assert.equal(providerConfigured("deepseek"), true);
});

test("l'IA choisie (OpenAI) répond aux explications, avec son propre identifiant de cache", async () => {
  process.env.OPENAI_API_KEY = "sk-openai-test";
  process.env.AI_PROVIDER = "openai";
  process.env.AI_FREE_REQUIRES_AUTH = "false";
  const router = makeRouter([{ match: "api.openai.com", handler: () => jsonResponse({
    choices: [{ message: { content: JSON.stringify({ diagnostic: "d", resolution: "r", tip: "t" }) } }],
    usage: { prompt_tokens: 500, completion_tokens: 100 },
  }) }]);
  globalThis.fetch = router;
  const res = makeRes();
  await handleExplain(makeReq({ body: JSON.stringify({ questionId: "q5-01", selectedKey: "A" }) }), res);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(parseBody(res).explanation.diagnostic, "d");
  assert.ok(router.calls.every((c) => !c.url.includes("deepseek")));
});

test("connexion obligatoire : sans jeton, 401 auth_required dès que l'authentification est configurée", async () => {
  setSupabaseEnv();
  globalThis.fetch = makeRouter([
    { match: "app_settings", handler: () => jsonResponse([]) },
    { match: "api.deepseek.com", handler: () => deepseekOk() },
  ]);
  const res = makeRes();
  await handleExplain(makeReq({ body: JSON.stringify({ questionId: "q5-01", selectedKey: "A" }) }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(parseBody(res).code, "auth_required");
});

test("IA choisie sans clé serveur : 503 clair et aucune réservation de quota", async () => {
  process.env.AI_PROVIDER = "anthropic";
  process.env.AI_FREE_REQUIRES_AUTH = "false";
  const router = makeRouter([]);
  globalThis.fetch = router;
  const res = makeRes();
  await handleExplain(makeReq({ body: JSON.stringify({ questionId: "q5-01", selectedKey: "A" }) }), res);
  assert.equal(res.statusCode, 503);
  assert.equal(parseBody(res).code, "ai_unconfigured");
  assert.equal(router.calls.length, 0);
});

test("le Studio de questions suit l'IA choisie (OpenAI), sans toucher à DeepSeek", async () => {
  const { generate } = await import("../server/admin.mjs");
  process.env.OPENAI_API_KEY = "sk-openai-test";
  process.env.AI_PROVIDER = "openai";
  const item = { part: 5, prompt: "The manager asked everyone to ______ the report on time.", options: [{ key: "A", text: "submit" }, { key: "B", text: "submits" }, { key: "C", text: "submitted" }, { key: "D", text: "submitting" }], correctKey: "A", explanation: "Après « to », infinitif." };
  const router = makeRouter([{ match: "api.openai.com", handler: () => jsonResponse({
    choices: [{ message: { content: JSON.stringify({ questions: [item], passage: null }) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 600, completion_tokens: 200 },
  }) }]);
  globalThis.fetch = router;
  const out = await generate({ part: 5, quantity: 1, difficulty: 2, kind: "grammar", topic: "Office" });
  assert.equal(out.questions.length, 1);
  assert.equal(out.cost.provider, "openai");
  assert.ok(router.calls.every((c) => c.url.includes("api.openai.com")));
  const sent = JSON.parse(router.calls[0].init.body);
  assert.equal(sent.temperature, undefined); // GPT-5 : température par défaut uniquement
});

test("OpenRouter : modèle libre, gratuit à 0 $, en-têtes, sans response_format, <think> retiré", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-test-0000000000";
  assert.equal(providerConfigured("openrouter"), true);
  assert.deepEqual(normalizeSettings({ provider: "openrouter", model: "google/gemma-3-27b-it:free" }).model, "google/gemma-3-27b-it:free");
  assert.equal(priceFor("openrouter", "google/gemma-3-27b-it:free").output, 0);
  assert.equal(priceFor("openrouter", "openrouter/free").input, 0);
  assert.equal(priceFor("openrouter", "vendeur/modele-payant").output, 15); // prudent tant que le prix n'est pas saisi
  assert.equal(priceFor("openrouter", "vendeur/modele-payant", { input: 1, output: 2 }).output, 2);
  assert.equal(cacheModelId({ provider: "openrouter", model: "x/y:free" }), "openrouter/x/y:free");

  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url: String(url), init, body: JSON.parse(init.body) };
    return jsonResponse({ choices: [{ message: { content: "<think>hmm</think>{\"ok\":true}" }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
  };
  const r = await chat({ provider: "openrouter", model: "google/gemma-3-27b-it:free" }, { messages: [{ role: "user", content: "hi" }], json: true, userId: "u1" });
  assert.equal(seen.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(seen.init.headers.Authorization, "Bearer sk-or-test-0000000000");
  assert.ok(seen.init.headers["X-Title"]);
  assert.equal(seen.body.response_format, undefined);
  assert.equal(seen.body.user, "u1");
  assert.equal(r.content, '{"ok":true}');
  assert.equal(r.usage.estimatedUsd, 0);
  assert.equal(r.usage.provider, "openrouter");
});

test("limites par élève : automatiques selon le prix du modèle, remplaçables par l'administrateur", async () => {
  const { autoLimits, effectiveLimits } = await import("../server/ai-provider.mjs");
  delete process.env.AI_DAILY_LIMIT; delete process.env.AI_PER_MINUTE; delete process.env.AI_COURSE_DAILY_LIMIT;
  assert.equal(autoLimits({ input: 0, output: 0 }).daily, 8);
  assert.ok(autoLimits({ input: 3, output: 15 }).daily < autoLimits({ input: 0.15, output: 0.6 }).daily);
  assert.equal(effectiveLimits({ provider: "openrouter", model: "x/y:free" }).daily, 8);
  assert.equal(effectiveLimits({ provider: "openrouter", model: "x/y:free", limits: { daily: 30, perMinute: null, course: null } }).daily, 30);
  assert.equal(normalizeSettings({ provider: "openai", model: "gpt-5", limits: { daily: "5" } }).limits.daily, 5);
  assert.throws(() => normalizeSettings({ provider: "openai", model: "gpt-5", limits: { daily: 0 } }), /entier/);
});
