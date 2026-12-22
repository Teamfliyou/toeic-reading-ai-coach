// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Analyse des erreurs récurrentes et cours dédié rédigé par l'IA.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleCourse, parseCourseRequest, MAX_MISTAKES } from "../server/course.mjs";
import { parseCourse } from "../server/course-schema.mjs";
import { resetRateLimit } from "../server/rate-limit.mjs";
import { resetAuthCache } from "../server/auth.mjs";
import { resetAiSettingsCache } from "../server/ai-settings.mjs";
import { analyzeErrors, wrongSince } from "../src/lib/errorProfile.ts";
import { makeReq, makeRes, parseBody, makeRouter, jsonResponse, setSupabaseEnv, clearSupabaseEnv } from "./helpers.mjs";

const dataset = JSON.parse(readFileSync(new URL("../data/questions.json", import.meta.url), "utf8"));
const [q1, q2] = dataset.questions.filter((q) => q.part === 5);

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };

beforeEach(() => {
  resetRateLimit();
  resetAuthCache();
  resetAiSettingsCache();
  clearSupabaseEnv();
  delete process.env.AI_PROVIDER;
  process.env.DEEPSEEK_API_KEY = "sk-server-key-000000000000";
  process.env.AI_FREE_REQUIRES_AUTH = "false";
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  resetAiSettingsCache();
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env, originalEnv);
});

const wrongKey = (q) => ["A", "B", "C", "D"].find((k) => k !== q.correctKey);
const goodCourse = () => ({
  title: "Maîtriser les temps verbaux",
  diagnostic: "Tu confonds le présent parfait et le prétérit.",
  rules: [{ title: "Present perfect", explanation: "On l'emploie pour un lien avec le présent.", example: "I have worked here since 2020. — Je travaille ici depuis 2020." }],
  traps: ["since / for"],
  method: "Repère l'indicateur de temps.",
  exercises: [1, 2, 3].map((n) => ({ question: `Exercise ${n} ___`, options: { A: "a", B: "b", C: "c", D: "d" }, answer: "b", why: "Parce que." })),
  goal: "Dix phrases sans erreur.",
});
const aiOk = (content) => jsonResponse({ choices: [{ message: { content } }], usage: { prompt_tokens: 900, completion_tokens: 700 } });
const body = (extra = {}) => JSON.stringify({ category: q1.category ?? "verb-tenses", mistakes: [{ questionId: q1.id, selectedKey: wrongKey(q1) }], ...extra });

test("parseCourseRequest : catégorie connue, 1 à 8 erreurs distinctes, lettres valides", () => {
  const mistake = { questionId: "q1", selectedKey: "A" };
  assert.equal(parseCourseRequest({ category: "verb-tenses", mistakes: [mistake] }).ok, true);
  assert.equal(parseCourseRequest({ category: "inconnue", mistakes: [mistake] }).ok, false);
  assert.equal(parseCourseRequest({ category: "verb-tenses", mistakes: [] }).ok, false);
  assert.equal(parseCourseRequest({ category: "verb-tenses", mistakes: Array.from({ length: MAX_MISTAKES + 1 }, (_, i) => ({ questionId: `q${i}`, selectedKey: "A" })) }).ok, false);
  assert.equal(parseCourseRequest({ category: "verb-tenses", mistakes: [{ questionId: "q1", selectedKey: "Z" }] }).ok, false);
  const dup = parseCourseRequest({ category: "verb-tenses", mistakes: [mistake, mistake] });
  assert.equal(dup.input.mistakes.length, 1);
});

test("parseCourse : accepte le JSON, ignore les exercices invalides, refuse le vide", () => {
  const ok = parseCourse("```json\n" + JSON.stringify(goodCourse()) + "\n```");
  assert.equal(ok.ok, true);
  assert.equal(ok.course.exercises[0].answer, "B");
  const partial = { ...goodCourse(), exercises: [...goodCourse().exercises, { question: "cassé" }] };
  assert.equal(parseCourse(JSON.stringify(partial)).course.exercises.length, 3);
  assert.equal(parseCourse(JSON.stringify({ ...goodCourse(), exercises: [] })).ok, false);
  assert.equal(parseCourse("pas du json").ok, false);
  assert.equal(parseCourse("").reason, "empty");
});

test("cours : le serveur relit les questions, appelle l'IA et renvoie le cours", async () => {
  const router = makeRouter([{ match: "api.deepseek.com", handler: () => aiOk(JSON.stringify(goodCourse())) }]);
  globalThis.fetch = router;
  const res = makeRes();
  await handleCourse(makeReq({ body: body() }), res);
  assert.equal(res.statusCode, 200, res.body);
  const { course } = parseBody(res);
  assert.equal(course.title, "Maîtriser les temps verbaux");
  assert.equal(course.mistakesCount, 1);
  assert.equal(course.exercises.length, 3);
  // Le prompt contient la vraie question et la vraie bonne réponse, pas des données du client.
  const sent = JSON.parse(router.calls[0].init.body);
  const prompt = sent.messages.map((m) => m.content).join("\n");
  assert.ok(prompt.includes(q1.prompt));
  assert.ok(prompt.includes(`Bonne réponse : ${q1.correctKey}.`));
});

test("cours : une réponse « fausse » qui est en réalité la bonne n'est pas analysée (422)", async () => {
  globalThis.fetch = makeRouter([{ match: "api.deepseek.com", handler: () => aiOk(JSON.stringify(goodCourse())) }]);
  const res = makeRes();
  await handleCourse(makeReq({ body: JSON.stringify({ category: "verb-tenses", mistakes: [{ questionId: q2.id, selectedKey: q2.correctKey }] }) }), res);
  assert.equal(res.statusCode, 422);
  assert.equal(parseBody(res).code, "no_mistakes"); // refus propre, aucun appel facturé
});

test("cours : deux réponses illisibles -> 502 ; la tentative est retentée une fois", async () => {
  const router = makeRouter([{ match: "api.deepseek.com", handler: () => aiOk("désolé, pas de JSON") }]);
  globalThis.fetch = router;
  const res = makeRes();
  await handleCourse(makeReq({ body: body() }), res);
  assert.equal(res.statusCode, 502);
  assert.equal(parseBody(res).code, "unparsable");
  assert.equal(router.calls.length, 2);
});

test("cours : quota dédié (acteur « :course »), enregistrement sur le compte de l'élève", async () => {
  setSupabaseEnv();
  delete process.env.AI_FREE_REQUIRES_AUTH; // connexion exigée par défaut
  let reserved = null;
  let inserted = null;
  globalThis.fetch = makeRouter([
    { match: "/auth/v1/user", handler: () => jsonResponse({ id: "user-7", email: "eleve@example.com" }) },
    { match: "app_settings", handler: () => jsonResponse([]) },
    { match: "rpc/ai_reserve_explain", handler: (_u, init) => { reserved = JSON.parse(init.body); return jsonResponse({ ok: true, event_id: "evt-9" }); } },
    { match: "rpc/ai_finalize_explain", handler: () => jsonResponse(null, 204) },
    { match: "rest/v1/user_courses", method: "POST", handler: (_u, init) => { inserted = JSON.parse(init.body)[0]; return jsonResponse([{ id: "course-1", created_at: "2026-12-03T12:00:00Z" }], 201); } },
    { match: "rest/v1/questions", handler: () => jsonResponse([]) },
    { match: "api.deepseek.com", handler: () => aiOk(JSON.stringify(goodCourse())) },
  ]);
  const res = makeRes();
  await handleCourse(makeReq({ headers: { authorization: "Bearer jeton" }, body: body() }), res);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(reserved.p_actor, "user:user-7:course");
  assert.equal(reserved.p_daily_limit, 4);
  assert.equal(inserted.user_id, "user-7");
  assert.equal(inserted.category, body() && JSON.parse(body()).category);
  assert.equal(parseBody(res).course.id, "course-1");
});

test("cours : sans jeton, 401 auth_required", async () => {
  setSupabaseEnv();
  delete process.env.AI_FREE_REQUIRES_AUTH;
  globalThis.fetch = makeRouter([{ match: "app_settings", handler: () => jsonResponse([]) }]);
  const res = makeRes();
  await handleCourse(makeReq({ body: body() }), res);
  assert.equal(res.statusCode, 401);
});

// --- Analyse des erreurs (client) -------------------------------------------------
const NOW = new Date("2026-12-03T12:00:00Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
let seq = 0;
const attempt = (over) => ({ id: `a${++seq}`, questionId: "q1", part: 5, category: "verb-tenses", selectedKey: "B", correct: false, timeMs: 5000, at: daysAgo(1), mode: "practice", owner: null, synced: true, ...over });

test("analyzeErrors : regroupe par catégorie et détecte les erreurs récurrentes", () => {
  const attempts = [
    attempt({ questionId: "a", at: daysAgo(1) }),
    attempt({ questionId: "b", at: daysAgo(2) }),
    attempt({ questionId: "c", at: daysAgo(3), selectedKey: "D" }),
    attempt({ questionId: "d", at: daysAgo(3), correct: true }),
    attempt({ questionId: "e", category: "prepositions", at: daysAgo(2) }),
    attempt({ questionId: "f", category: "prepositions", correct: true }),
    attempt({ questionId: "g", category: "prepositions", correct: true }),
  ];
  const themes = analyzeErrors(attempts, { now: NOW });
  assert.equal(themes[0].category, "verb-tenses");
  assert.equal(themes[0].wrong, 3);
  assert.equal(themes[0].total, 4);
  assert.equal(themes[0].errorRate, 75);
  assert.equal(themes[0].recurring, true);
  assert.equal(themes[1].category, "prepositions");
  assert.equal(themes[1].recurring, false); // une seule erreur
});

test("analyzeErrors : ignore le Listening, l'ancien historique et les questions sans catégorie", () => {
  const themes = analyzeErrors([
    attempt({ part: 2, category: "listening-wh" }),
    attempt({ at: daysAgo(90) }),
    attempt({ category: undefined }),
  ], { now: NOW });
  assert.deepEqual(themes, []);
});

test("analyzeErrors : les erreurs non corrigées passent avant celles réussies ensuite, sans doublon", () => {
  const attempts = [
    attempt({ questionId: "fixed", at: daysAgo(5) }),
    attempt({ questionId: "fixed", at: daysAgo(1), correct: true }), // corrigée depuis
    attempt({ questionId: "open", at: daysAgo(4) }),
    attempt({ questionId: "open", at: daysAgo(6) }),
    attempt({ questionId: "open2", at: daysAgo(3) }),
  ];
  const [theme] = analyzeErrors(attempts, { now: NOW });
  assert.deepEqual(theme.mistakes.map((m) => m.questionId), ["open2", "open", "fixed"]);
});

test("analyzeErrors : limite le nombre d'erreurs envoyées au professeur", () => {
  const attempts = Array.from({ length: 20 }, (_, i) => attempt({ questionId: `q${i}`, at: daysAgo(1) }));
  assert.equal(analyzeErrors(attempts, { now: NOW })[0].mistakes.length, 8);
});

test("wrongSince : compte les erreurs survenues après un cours", () => {
  const attempts = [attempt({ at: daysAgo(10) }), attempt({ at: daysAgo(2) }), attempt({ at: daysAgo(1) }), attempt({ at: daysAgo(1), correct: true })];
  assert.equal(wrongSince(attempts, "verb-tenses", daysAgo(5)), 2);
  assert.equal(wrongSince(attempts, "prepositions", daysAgo(5)), 0);
  assert.equal(wrongSince(attempts, "verb-tenses", "pas une date"), 0);
});
