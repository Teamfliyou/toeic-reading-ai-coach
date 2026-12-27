// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Limites IA en euros par élève et devis : vraies migrations SQL (PGlite).
import test, { before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { asRole, createBankDb, fakeSupabase } from "./pg-helper.mjs";
import { jsonResponse, setSupabaseEnv, clearSupabaseEnv } from "./helpers.mjs";
import { handleBillingAction } from "../server/quotes.mjs";
import { handleQuoteRequest } from "../server/quote-requests.mjs";
import { resetRateLimit } from "../server/rate-limit.mjs";
import { actionCosts, getLimits, resetLimitsCache, siteBudget } from "../server/limits.mjs";
import { finalize, release, reserve } from "../server/quota.mjs";
import { capacity, contractMonths, defaultCompany, emptyCompany, isBlankCompany, isExpired, missingCompanyInfo, offerText, parseCents, quoteMailto, quoteTotals } from "../src/lib/quotes.ts";

const originalFetch = globalThis.fetch;
const read = (name) => readFileSync(new URL(`../supabase/${name}`, import.meta.url), "utf8");
let db, audits;

before(async () => {
  db = await createBankDb({ seed: false, withAi: true });
  await db.exec(`create schema auth;
    create table auth.users (id uuid primary key, email text unique, raw_app_meta_data jsonb default '{}', last_sign_in_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create table public.user_attempts (id uuid primary key default gen_random_uuid(), user_id uuid, correct boolean, created_at timestamptz default now());`);
  for (const f of ["app_settings.sql", "organizations.sql", "limits_quotes.sql", "limits_quotes.sql", "quote_requests.sql", "quote_requests.sql", "school_access.sql", "school_access.sql", "school_management.sql", "school_management.sql"]) await db.exec(read(f));
});
after(async () => { globalThis.fetch = originalFetch; clearSupabaseEnv(); await db.close(); });
beforeEach(async () => {
  setSupabaseEnv();
  resetRateLimit();
  resetLimitsCache();
  audits = [];
  await db.exec("delete from public.quote_requests; delete from public.quotes; delete from public.organizations; delete from auth.users; delete from public.ai_usage_events; delete from public.ai_daily_usage; delete from public.ai_budget; delete from public.app_settings;");
  globalThis.fetch = fakeSupabase(db, async (url, init = {}) => {
    if (String(url).includes("admin_audit_log")) audits.push(JSON.parse(init.body)[0]);
    return jsonResponse([]);
  });
});

async function call(action, body = {}, role = "admin") {
  let out;
  await handleBillingAction(action, { req: { headers: {}, socket: {} }, res: {}, user: { id: "a", username: "alice", role }, json: (_r, status, data) => { out = { status, data }; }, readBody: async () => body });
  return out;
}
async function student(limits = {}) {
  const org = randomUUID(), user = randomUUID();
  await db.query("insert into public.organizations (id, name) values ($1, $2)", [org, `École ${org}`]);
  await db.query("insert into auth.users (id, email) values ($1, $2)", [user, `${user}@b.fr`]);
  await db.query("insert into public.organization_students (organization_id, user_id, email) values ($1, $2, 'a@b.fr')", [org, user]);
  if (Object.keys(limits).length) assert.equal((await call("org-limits-save", { organizationId: org, ...limits })).status, 200);
  return { org, user };
}
const ask = async (user, { scope = "", usd = 0.004, daily = 50 } = {}) => reserve({
  actor: `user:${user}${scope}`, dailyLimit: daily, perMinute: 0, windowSeconds: 60, estimatedUsd: usd, limitUsd: 100, suspendUsd: 100, month: "2026-12",
  student: { id: user, defaultCents: (await getLimits()).defaultCents },
});
const spend = async (user, usd, scope) => { const r = await ask(user, { scope }); assert.equal(r.ok, true, JSON.stringify(r)); await finalize(r.eventId, usd); };

test("1 € par défaut : l'élève est bloqué à sa limite, cours et explications réunis, sans gêner les autres", async () => {
  const a = await student(), b = randomUUID(); // b : élève sans organisation
  await spend(a.user, 0.6);
  await spend(a.user, 0.47, ":course"); // 1,07 $ = 0,995 €
  assert.equal((await ask(a.user, { usd: 0.012 })).reason, "student_budget");
  assert.equal((await ask(a.user, { usd: 0.012, scope: ":course" })).reason, "student_budget");
  assert.equal((await ask(b)).ok, true);
});

test("le mois précédent et les appels remboursés ne comptent pas ; un appel en cours compte", async () => {
  const { user } = await student();
  await spend(user, 1.07);
  await db.exec("update public.ai_usage_events set created_at = created_at - interval '32 days'");
  const r = await ask(user, { usd: 1 });
  assert.equal(r.ok, true);
  assert.equal((await ask(user, { usd: 0.1, scope: ":course" })).reason, "student_budget");
  await release(r.eventId);
  assert.equal((await ask(user, { usd: 0.1, scope: ":course" })).ok, true);
});

test("priorité : élève, puis organisation, puis site ; limites par jour de l'organisation ; 0 € coupe l'IA", async () => {
  const { org, user } = await student({ limitCents: 500, daily: 2, course: 1 });
  await spend(user, 2);
  await spend(user, 0.1);
  assert.equal((await ask(user)).reason, "quota");
  await spend(user, 0.1, ":course");
  assert.equal((await ask(user, { scope: ":course" })).reason, "quota");
  assert.equal((await call("org-student-limit", { organizationId: org, studentId: user, limitCents: 200 })).status, 200);
  assert.equal((await ask(user)).reason, "student_budget");
  const own = (await call("org-limits", { organizationId: org })).data;
  assert.deepEqual([own.limitCents, own.daily, own.course, own.students[0].limitCents, Number(own.students[0].spentUsd)], [500, 2, 1, 200, 2.2]);
  const other = await student();
  assert.equal((await call("limits-save", { defaultCents: 0, siteCents: null })).status, 200);
  assert.equal((await ask(other.user)).reason, "student_budget");
});

test("réglages : plafond du site, vue d'ensemble, valeurs refusées, rôle", async () => {
  await student();
  await student({ limitCents: 300 });
  assert.equal((await siteBudget()).suspendUsd < (await siteBudget()).limitUsd, true);
  const { data } = await call("limits-save", { defaultCents: 100, siteCents: 9300 });
  assert.deepEqual([data.siteEffectiveCents, data.students, data.maxCents], [9300, 2, 400]);
  assert.deepEqual(await siteBudget(), { limitUsd: 100, suspendUsd: 100 });
  for (const bad of [{ defaultCents: -1 }, { defaultCents: 1.5 }, { defaultCents: "x" }, { siteCents: 5 }]) assert.equal((await call("limits-save", bad)).status, 400, JSON.stringify(bad));
  for (const action of ["limits", "quotes", "quote-save", "org-limits-save"]) assert.equal((await call(action, {}, "editor")).status, 403);
  assert.ok(!JSON.stringify(audits).includes("@"));
});

const company = { name: "Lernoviq SAS", address: "1 rue A\n75001 Paris", siret: "123" };
const quote = { company, client: { name: "Lycée Curie", contact: "Mme Roy", email: "roy@curie.fr", address: "" }, issuedOn: "2026-12-22", validUntil: "2027-01-21", students: 30, months: 10, limitCents: 100, feeCents: 200, description: "x", extras: [{ label: "Formation", quantity: 2, unitCents: 15000 }], discountPct: 10, vatPct: 20, vatNote: "", terms: "" };

test("devis : numérotation, copie figée, modification en brouillon seulement, organisation supprimée", async () => {
  const { org } = await student();
  assert.equal((await call("quote-settings-save", { companies: [company], prefix: "lv" })).status, 200);
  const one = (await call("quote-save", { organizationId: org, quote })).data;
  const two = (await call("quote-save", { quote })).data;
  assert.match(one.number, /^LV-20\d\d-001$/);
  assert.match(two.number, /-002$/);
  await call("quote-settings-save", { companies: [{ ...company, name: "Autre SAS" }], prefix: "LV" });
  const list = (await call("quotes")).data;
  assert.equal(list.settings.companies[0].name, "Autre SAS");
  assert.equal(list.quotes.find((q) => q.id === one.id).data.company.name, "Lernoviq SAS");
  assert.equal((await call("quote-save", { quoteId: one.id, organizationId: org, quote: { ...quote, students: 31 } })).data.number, one.number);
  assert.equal((await call("quote-status", { quoteId: one.id, status: "sent" })).status, 200);
  assert.equal((await call("quote-save", { quoteId: one.id, quote })).status, 409);
  assert.equal((await call("quote-delete", { quoteId: one.id })).status, 409);
  assert.equal((await call("quote-delete", { quoteId: two.id })).status, 200);
  await db.query("delete from public.organizations where id = $1", [org]);
  const [kept] = (await call("quotes")).data.quotes;
  assert.deepEqual([kept.organizationId, kept.data.students], [null, 31]);
  for (const bad of [{ students: 0 }, { months: "x" }, { validUntil: "2026-01-01" }, { client: { name: "" } }, { vatPct: 120 }, { company: {} }, { limitCents: -1 }]) assert.equal((await call("quote-save", { quote: { ...quote, ...bad } })).status, 400, JSON.stringify(bad));
});

test("offres : proposées par défaut, enregistrées, modifiées ; limites par jour gardées dans le devis", async () => {
  const first = (await call("quotes")).data.settings;
  assert.deepEqual(first.offers.map((o) => [o.limitCents, o.daily]), [[100, 20], [200, 40], [500, 100]]);
  const mine = { name: "Lycée", limitCents: 300, feeCents: 150, daily: 60 };
  assert.equal((await call("quote-settings-save", { ...first, offers: [mine] })).status, 200);
  assert.deepEqual((await call("quotes")).data.settings.offers, [mine]);
  await call("quote-settings-save", { ...first, offers: [] });
  assert.deepEqual((await call("quotes")).data.settings.offers, []);
  for (const bad of [{ name: "" }, { limitCents: -1 }, { limitCents: null }, { daily: 0 }, { daily: 501 }, { feeCents: "x" }]) assert.equal((await call("quote-settings-save", { ...first, offers: [{ ...mine, ...bad }] })).status, 400, JSON.stringify(bad));
  assert.equal((await call("quote-settings-save", { ...first, offers: Array(13).fill(mine) })).status, 400);
  await call("quote-save", { quote: { ...quote, daily: 60 } });
  assert.equal((await call("quotes")).data.quotes[0].data.daily, 60);
});

const demand = { client: "Lycée Curie", contact: "Mme Roy", email: "roy@curie.fr", phone: "", students: "30", months: "10", priceCents: 1000, kind: "school", message: "Pour janvier" };
async function publicRequest(body, headers = {}) {
  let status = 0, text = "";
  const res = { set statusCode(v) { status = v; }, setHeader() {}, end(v) { text = v; } };
  await handleQuoteRequest({ method: "POST", headers: { origin: "https://site.fr", host: "site.fr", ...headers }, socket: { remoteAddress: "1.2.3.4" }, body }, res);
  return { status, data: JSON.parse(text) };
}
const requests = async () => (await call("quotes")).data.requests;

test("demandes : du site au devis, puis de nouveau à traiter si le brouillon est supprimé", async () => {
  assert.equal((await publicRequest(demand)).status, 201);
  const [r] = await requests();
  assert.deepEqual([r.client, r.students, r.months, r.status, r.source, r.quoteId], ["Lycée Curie", 30, 10, "new", "site", null]);
  assert.equal(r.requester_hash, undefined);
  assert.equal((await call("quote-request-status", { requestId: r.id, status: "in_progress" })).status, 200);
  const saved = (await call("quote-save", { quote, requestId: r.id })).data;
  assert.equal(saved.warning, "");
  assert.equal((await requests())[0].quoteId, saved.id);
  await call("quote-delete", { quoteId: saved.id });
  assert.deepEqual([(await requests())[0].quoteId, (await requests())[0].status], [null, "in_progress"]);
  assert.equal((await call("quote-request-delete", { requestId: r.id })).status, 200);
  assert.deepEqual(await requests(), []);
  // Demande disparue entre-temps : le devis est gardé, avec un avertissement.
  assert.match((await call("quote-save", { quote, requestId: r.id })).data.warning, /enregistré/);
  assert.ok(!JSON.stringify(audits).includes("curie.fr"));
});

test("formulaire public : saisies refusées, robots, autre site et abus", async () => {
  for (const bad of [{ client: "" }, { email: "" }, { email: "x" }, { students: "" }, { students: "0" }, { months: "99" }, { months: "7" }, { contact: "" }, { priceCents: null }, { priceCents: 0 }, { priceCents: 1050 }]) assert.equal((await publicRequest({ ...demand, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await publicRequest(demand, { origin: "https://autre.fr" })).status, 403);
  assert.equal((await publicRequest({ ...demand, website: "spam" })).status, 201);
  assert.equal((await requests()).length, 0);
  for (let i = 0; i < 5; i += 1) assert.equal((await publicRequest(demand)).status, 201);
  assert.equal((await publicRequest(demand)).status, 429);
  assert.equal((await requests()).length, 5);
  assert.equal((await call("quote-request-save", { client: "Appel de Paul" })).status, 200);
  for (const action of ["quote-request-save", "quote-request-status", "quote-request-delete"]) assert.equal((await call(action, {}, "editor")).status, 403);
});

test("migration des demandes absente : les devis restent accessibles", async () => {
  await db.exec("alter function public.quote_request_list() rename to quote_request_list_off");
  try {
    const { status, data } = await call("quotes");
    assert.equal(status, 200);
    assert.match(data.requestsError, /production_a_executer\.sql/);
  } finally {
    await db.exec("alter function public.quote_request_list_off() rename to quote_request_list");
  }
});

test("entreprise : fiche vide ignorée, émetteur par défaut, informations manquantes, devis à relancer", () => {
  assert.equal(isBlankCompany(emptyCompany()), true);
  assert.equal(isBlankCompany({ ...emptyCompany(), siret: "1" }), false);
  assert.deepEqual([defaultCompany().name, missingCompanyInfo(defaultCompany())], ["Lernoviq", ["adresse", "SIRET", "e-mail"]]);
  const at = (status) => isExpired({ status, data: { validUntil: "2026-01-01" } }, "2026-01-02");
  assert.deepEqual([at("sent"), at("accepted"), isExpired({ status: "sent", data: { validUntil: "2026-01-02" } }, "2026-01-02")], [true, false, false]);
});

test("SQL : élèves et visiteurs n'ont aucun accès", async () => {
  for (const role of ["anon", "authenticated"]) for (const query of ["select * from public.quotes", "select * from public.quote_requests", "select public.quote_request_list()", "select public.quote_request_add('{}', 'site', 'x')", "select public.quote_list()", "select public.setting_read('quotes')", "select public.setting_write('limits', '{}', 'x')", "select public.ai_student_spent(gen_random_uuid())", "select public.org_limits(gen_random_uuid())"]) {
    await assert.rejects(asRole(db, role, () => db.query(query)), /permission denied/, `${role} : ${query}`);
  }
});

test("calculs : totaux, capacité d'un budget, texte de l'offre, saisie", () => {
  // 30 × 10 × 3 € + 300 € = 1 200 € ; −10 % = 1 080 € ; +20 % = 1 296 €
  assert.deepEqual(quoteTotals(quote), { unitCents: 300, quantity: 300, subtotal: 120000, discount: 12000, net: 108000, vat: 21600, total: 129600 });
  assert.deepEqual(capacity(100, 0.01, 20), { count: 100, byBudget: 100, byDay: 600, cappedByDay: false });
  assert.deepEqual([capacity(100, 0.001, 20).count, capacity(100, 0.001, 20).cappedByDay, capacity(100, 0, 8).count, capacity(0, 0, 8).count], [600, true, 240, 0]);
  const costs = actionCosts({ provider: "deepseek", model: "deepseek-flash", price: null }, { count: 0 }, 0.93);
  assert.ok(Math.abs(costs.explain - 0.00103) < 0.00001, String(costs.explain));
  assert.equal(actionCosts({ provider: "openrouter", model: "x:free" }, { count: 30, input: 1, output: 1 }).explain, 0);
  assert.match(offerText(100, { costs, daily: 20 }), /1 € de budget.*environ 600 explications/);
  assert.doesNotMatch(offerText(100, { costs, daily: 20 }, true), /€/);
  assert.match(offerText(0, { costs, daily: 20 }), /Sans coach IA/);
  assert.deepEqual(["0", "0,00 €", "1,50", "abc", ""].map(parseCents), [0, 0, 150, null, null]);
  assert.equal(contractMonths("2026-09-01", "2027-06-30"), 10);
  assert.ok(quoteMailto("D-1", quote, "10 €").startsWith("mailto:roy%40curie.fr?subject=Devis%20D-1"));
});
