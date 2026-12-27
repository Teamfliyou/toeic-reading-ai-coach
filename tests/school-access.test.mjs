// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Du devis simulé sur le site à l'espace école : vraies migrations SQL (PGlite) et faux Supabase Auth.
import test, { before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { asRole, createBankDb, fakeSupabase } from "./pg-helper.mjs";
import { jsonResponse, setSupabaseEnv, clearSupabaseEnv } from "./helpers.mjs";
import { handleBillingAction, isBillingAction } from "../server/quotes.mjs";
import { handleOrgAction } from "../server/organizations.mjs";
import { handleQuoteRequest } from "../server/quote-requests.mjs";
import { handleSchool } from "../server/school.mjs";
import { levelFor, parsePricing, resetPricingCache, serviceFee } from "../server/pricing.mjs";
import { resetRateLimit } from "../server/rate-limit.mjs";
import { resetLimitsCache } from "../server/limits.mjs";
import { reserve } from "../server/quota.mjs";
import { canAccept, offerFor, quoteTotals, requestStep, serviceFee as shownFee } from "../src/lib/quotes.ts";

const originalFetch = globalThis.fetch;
const read = (name) => readFileSync(new URL(`../supabase/${name}`, import.meta.url), "utf8");
let db, audits, sessions;

before(async () => {
  db = await createBankDb({ seed: false, withAi: true });
  await db.exec(`create schema auth;
    create table auth.users (id uuid primary key, email text unique, raw_app_meta_data jsonb default '{}', last_sign_in_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create table public.user_attempts (id uuid primary key default gen_random_uuid(), user_id uuid, correct boolean, created_at timestamptz default now());
    grant usage on schema auth to service_role; grant all on auth.users to service_role;`);
  for (const f of ["app_settings.sql", "organizations.sql", "limits_quotes.sql", "quote_requests.sql", "school_access.sql", "school_management.sql"]) await db.exec(read(f));
});
after(async () => { globalThis.fetch = originalFetch; clearSupabaseEnv(); await db.close(); });
beforeEach(async () => {
  setSupabaseEnv();
  resetRateLimit();
  resetLimitsCache();
  resetPricingCache();
  audits = [];
  sessions = new Map();
  await db.exec("delete from public.quote_requests; delete from public.organization_payments; delete from public.quotes; delete from public.organizations; delete from auth.users; delete from public.ai_usage_events; delete from public.user_attempts; delete from public.app_settings;");
  globalThis.fetch = fakeSupabase(db, async (url, init = {}) => {
    const href = String(url), body = init.body ? JSON.parse(init.body) : null;
    if (href.includes("admin_audit_log")) { audits.push(body[0]); return jsonResponse([]); }
    if (href.endsWith("/auth/v1/user")) {
      const user = sessions.get(String(init.headers.Authorization ?? init.headers.authorization).slice(7));
      return user ? jsonResponse(user) : jsonResponse({}, 401);
    }
    if (href.includes("/auth/v1/admin/users")) {
      if (init.method === "POST") return jsonResponse(await account(body.email, body.app_metadata));
      if (init.method === "DELETE") await db.query("delete from auth.users where id = $1", [href.split("/").pop()]);
      return jsonResponse({});
    }
    return jsonResponse([]);
  });
});

async function account(email, meta = {}) {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3)", [id, email, JSON.stringify(meta ?? {})]);
  return { id, email };
}
async function login(email) {
  const { rows: [user] } = await db.query("select id, email from auth.users where email = $1", [email]);
  const token = `jeton-${randomUUID()}`;
  sessions.set(token, user);
  return token;
}
async function http(handler, url, body, { method = "POST", token, origin = "https://site.fr" } = {}) {
  let status = 0, text = "";
  const res = { set statusCode(v) { status = v; }, setHeader() {}, end(v) { text = v; } };
  await handler({ method, url, headers: { origin, host: "site.fr", ...(token && { authorization: `Bearer ${token}` }) }, socket: { remoteAddress: "1.2.3.4" }, body }, res);
  return { status, data: JSON.parse(text) };
}
const site = (action, body, options) => http(handleQuoteRequest, `/api/quote-request?action=${action}`, body, options);
const school = (action, body, token) => http(handleSchool, `/api/school?action=${action}`, body, { token });
async function admin(action, body = {}, role = "admin") {
  let out;
  const run = isBillingAction(action) ? handleBillingAction : handleOrgAction;
  await run(action, { req: { headers: {}, socket: {} }, res: {}, user: { id: "a", username: "alice", role }, json: (_r, status, data) => { out = { status, data }; }, readBody: async () => body });
  return out;
}
const demand = { client: "Lycée Curie", contact: "Mme Roy", email: "roy@curie.fr", students: 2, months: 10, priceCents: 1000, kind: "school", message: "" };
const PASSWORD = { agree: true, password: "motdepasse-test" };
async function submit(over = {}) {
  const { status, data } = await site("create", { ...demand, ...over });
  assert.equal(status, 201, JSON.stringify(data));
  const list = (await admin("quotes")).data.requests;
  return { token: data.token, request: list.find((r) => r.email === (over.email ?? demand.email)) };
}
async function openSchool(over = {}) {
  const { token, request } = await submit(over);
  assert.equal((await admin("quote-request-accept", { requestId: request.id })).status, 200);
  const out = await site("access", { token, ...PASSWORD });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  const session = await login(out.data.email);
  const { schools: [org] } = (await school("context", {}, session)).data;
  return { token, request, session, org };
}

test("tarifs : publics sans la part de l'IA, réglables par l'administration seulement", async () => {
  const { status, data } = await http(handleQuoteRequest, "/api/quote-request", null, { method: "GET", origin: undefined });
  assert.equal(status, 200);
  assert.deepEqual([data.soloCents, data.soloOpen, data.orgCents, data.levels[0].priceCents, data.levels.at(-1).priceCents], [1000, false, 1000, 100, 2000]);
  assert.ok(!/aiPct|limitCents|feeCents/.test(JSON.stringify(data)));
  assert.deepEqual(data.commitments.map((c) => [c.months, c.pct]), [[3, 0], [6, 5], [10, 5], [12, 10], [24, 15]]);
  assert.ok(data.levels.every((l, i) => !i || l.explanations >= data.levels[i - 1].explanations));
  const pricing = (await admin("quotes")).data.pricing;
  assert.equal((await admin("pricing-save", pricing, "editor")).status, 403);
  assert.equal((await admin("pricing-save", { ...pricing, soloCents: 1200, commitments: [{ months: 12, pct: 10 }] })).status, 200);
  assert.equal((await http(handleQuoteRequest, "/", null, { method: "GET" })).data.soloCents, 1200);
  for (const bad of [{ minCents: 3000 }, { aiPct: 101 }, { orgCents: -1 }, { commitments: [] }, { commitments: [{ months: 3, pct: 0 }, { months: 3, pct: 5 }] }, { defaultCents: 1050 }]) assert.throws(() => parsePricing({ ...pricing, ...bad }), Error, JSON.stringify(bad));
  const level = levelFor(1000, 10, 0.001), offer = offerFor(1000, 10, 0.001);
  assert.deepEqual([level.limitCents, level.feeCents, level.daily], [offer.limitCents, offer.feeCents, offer.daily]);
});

test("accepter : devis au prix simulé, puis espace ouvert avec ses places et ses limites", async () => {
  const pricing = (await admin("quotes")).data.pricing;
  await admin("pricing-save", { ...pricing, commitments: [{ months: 10, pct: 20 }] });
  const { token, request } = await submit();
  assert.deepEqual([request.priceCents, request.discountPct, requestStep(request), canAccept(request)], [1000, 20, "todo", true]);
  assert.equal((await site("track", { token })).data.state, "pending");
  assert.equal((await site("access", { token, ...PASSWORD })).status, 409);

  const accepted = await admin("quote-request-accept", { requestId: request.id });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.notEqual((await admin("quote-request-accept", { requestId: request.id })).status, 200); // double clic
  assert.equal((await admin("quotes")).data.quotes.length, 1);
  for (const link of [token, accepted.data.token]) {
    const { data } = await site("track", { token: link });
    assert.deepEqual([data.state, data.quote.unitCents, data.quote.discountPct, data.hasAccount], ["proposal", 1000, 20, false]);
    assert.deepEqual(data.quote.extras, serviceFee(1000, 10));
    assert.deepEqual(serviceFee(1000, 10), shownFee(1000, 10));
    // (2 élèves × 10 € + 10 €) × 10 mois − 20 %
    const totals = quoteTotals({ students: 2, months: 10, limitCents: data.quote.unitCents, feeCents: 0, extras: data.quote.extras, discountPct: 20, vatPct: 0 });
    assert.equal(totals.net, 24000);
    assert.ok(!/limitCents|feeCents/.test(JSON.stringify(data)));
  }
  assert.equal((await site("access", { token, password: "motdepasse-test" })).status, 400);
  assert.equal((await site("access", { token, agree: true, password: "court" })).status, 400);
  assert.equal((await site("access", { token, ...PASSWORD })).status, 200);
  assert.equal((await site("track", { token })).data.state, "open");
  assert.equal((await site("access", { token, ...PASSWORD })).status, 409);

  const [saved] = (await admin("quotes")).data.requests;
  assert.deepEqual([requestStep(saved), saved.quoteStatus], ["open", "accepted"]);
  const { data } = await school("context", {}, await login("roy@curie.fr"));
  assert.deepEqual([data.suspended, data.schools.length, data.schools[0].name, data.schools[0].seats, data.schools[0].open], [false, 1, "Lycée Curie", 2, true]);
  assert.ok(!/limitCents|feeCents/.test(JSON.stringify(data)));
  assert.equal((await admin("org-limits", { organizationId: data.schools[0].id })).data.limitCents, 100);
  assert.ok(!JSON.stringify(audits).includes("curie.fr"));
  const { rows } = await db.query("select track_hash, access_hash from public.quote_requests");
  assert.ok(!JSON.stringify(rows).includes(token));
});

test("modifier : l'école voit la nouvelle proposition, un brouillon reste caché, et elle peut décliner", async () => {
  const { token, request } = await submit();
  const quote = { company: { name: "Lernoviq" }, client: { name: "Lycée Curie", contact: "Mme Roy", email: "roy@curie.fr", address: "" }, issuedOn: "2026-12-22", validUntil: "2099-01-21", students: 50, months: 12, limitCents: 80, feeCents: 720, daily: 20, description: "", extras: [], discountPct: 0, vatPct: 0, vatNote: "", terms: "" };
  const draft = await admin("quote-save", { quote, requestId: request.id });
  assert.equal(draft.status, 200, JSON.stringify(draft.data));
  assert.equal((await site("track", { token })).data.state, "pending");
  await admin("quote-delete", { quoteId: draft.data.id });
  const sent = await admin("quote-save", { quote, requestId: request.id, propose: true });
  assert.match(sent.data.token, /^[\w-]{43}$/);
  const { data } = await site("track", { token });
  assert.deepEqual([data.state, data.quote.unitCents, data.quote.students], ["proposal", 800, 50]);
  assert.equal((await site("decline", { token })).status, 200);
  assert.equal((await site("track", { token })).data.state, "declined");
  assert.equal((await site("access", { token, ...PASSWORD })).status, 409);
  assert.equal(requestStep((await admin("quotes")).data.requests[0]), "done");
  const again = await admin("quote-save", { quote: { ...quote, feeCents: 520 }, requestId: request.id, propose: true });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.deepEqual([(await site("track", { token })).data.state, (await site("track", { token })).data.quote.unitCents], ["proposal", 600]);
});

test("refuser : l'école lit la réponse et ne peut rien ouvrir, même après une acceptation", async () => {
  const { token, request } = await submit();
  await admin("quote-request-accept", { requestId: request.id });
  assert.equal((await admin("quote-request-refuse", { requestId: request.id, reply: "Complet cette année." }, "editor")).status, 403);
  assert.equal((await admin("quote-request-refuse", { requestId: request.id, reply: "Complet cette année." })).status, 200);
  const { data } = await site("track", { token });
  assert.deepEqual([data.state, data.reply], ["refused", "Complet cette année."]);
  assert.equal((await site("access", { token, ...PASSWORD })).status, 409);
  await assert.rejects(db.query("select public.quote_request_claim($1, $2, 'x')", [(await db.query("select track_hash h from public.quote_requests")).rows[0].h, randomUUID()]), /plus disponible/);
});

test("proposition expirée et liens faux", async () => {
  const { token, request } = await submit();
  await admin("quote-request-accept", { requestId: request.id });
  await db.exec("update public.quotes set data = data || '{\"validUntil\": \"2020-01-01\"}'");
  assert.equal((await site("track", { token })).data.state, "expired");
  assert.equal((await site("access", { token, ...PASSWORD })).status, 409);
  for (const bad of ["", "x", "A".repeat(43), null]) assert.equal((await site("track", { token: bad })).status, 404);
  assert.equal((await site("track", { token }, { origin: "https://autre.fr" })).status, 403);
});

test("compte existant : le mot de passe n'est pas remplacé, il faut se connecter", async () => {
  const known = await account("roy@curie.fr");
  const { token, request } = await submit();
  await admin("quote-request-accept", { requestId: request.id });
  assert.equal((await site("track", { token })).data.hasAccount, true);
  assert.equal((await site("access", { token, ...PASSWORD })).status, 409);
  assert.equal((await site("access", { token, agree: true }, { token: "faux" })).status, 401);
  assert.equal((await site("access", { token, agree: true }, { token: await login("roy@curie.fr") })).status, 200);
  assert.equal((await db.query("select user_id from public.organization_managers")).rows[0].user_id, known.id);
});

test("école du même nom : un nouvel espace, jamais celui d'une autre", async () => {
  const a = await openSchool();
  const b = await openSchool({ email: "autre@curie.fr" });
  assert.notEqual(a.org.id, b.org.id);
  assert.equal(b.org.name, "Lycée Curie (2)");
  for (const action of ["org-students", "org-import", "org-student-links", "org-student-update", "org-student-remove", "org-student-delete"]) {
    assert.equal((await school(action, { organizationId: a.org.id, students: [], studentIds: [randomUUID()], studentId: randomUUID() }, b.session)).status, 403, action);
  }
  assert.equal((await school("context", {})).status, 401);
  // Un élève d'une autre école ne peut pas être visé en passant sa propre école.
  await school("org-import", { organizationId: a.org.id, students: [{ email: "e1@curie.fr" }] }, a.session);
  const [{ id: studentId }] = (await school("org-students", { organizationId: a.org.id }, a.session)).data.students;
  for (const action of ["org-student-update", "org-student-remove", "org-student-delete", "org-student-links"]) {
    assert.notEqual((await school(action, { organizationId: b.org.id, studentId, studentIds: [studentId] }, b.session)).status, 200, action);
  }
  assert.equal((await school("org-students", { organizationId: a.org.id }, a.session)).data.students.length, 1);
});

test("élèves : pas plus que les places, pas de compte déjà existant", async () => {
  await account("particulier@mail.fr");
  const { org, session } = await openSchool();
  const add = async (...emails) => (await school("org-import", { organizationId: org.id, students: emails.map((email) => ({ email, firstName: "Léa", lastName: "N", group: "T1" })) }, session)).data.results;
  assert.equal((await add("particulier@mail.fr"))[0].status, "error");
  const results = await add("e1@curie.fr", "e2@curie.fr", "e3@curie.fr");
  assert.deepEqual(results.map((r) => r.status).sort(), ["created", "created", "error"]);
  assert.match(results.find((r) => r.status === "error").message, /places/);
  // Le compte refusé n'est pas laissé orphelin.
  assert.equal((await db.query("select count(*)::int n from auth.users where email like 'e_@curie.fr'")).rows[0].n, 2);
});

test("couper puis rouvrir : responsable, élèves de l'école et IA ; les comptes personnels ne sont pas touchés", async () => {
  const { org, session } = await openSchool();
  await school("org-import", { organizationId: org.id, students: [{ email: "e1@curie.fr" }] }, session);
  const perso = await account("perso@mail.fr");
  await db.query("insert into public.organization_students (organization_id, user_id, email) values ($1, $2, 'perso@mail.fr')", [org.id, perso.id]);
  const pupil = (await db.query("select id from auth.users where email = 'e1@curie.fr'")).rows[0].id;
  const ask = (id) => reserve({ actor: `user:${id}`, dailyLimit: 50, perMinute: 0, windowSeconds: 60, estimatedUsd: 0.001, limitUsd: 100, suspendUsd: 100, month: "2026-12", student: { id, defaultCents: 100 } });
  const suspended = async (email) => (await school("context", {}, await login(email))).data.suspended;

  assert.equal((await admin("org-access", { organizationId: org.id, open: false }, "editor")).status, 403);
  assert.equal((await admin("org-access", { organizationId: org.id, open: false })).status, 200);
  assert.equal((await school("context", {}, session)).data.schools[0].open, false);
  assert.equal((await school("org-students", { organizationId: org.id }, session)).status, 403);
  assert.deepEqual([await suspended("e1@curie.fr"), await suspended("perso@mail.fr")], [true, false]);
  assert.equal((await ask(pupil)).reason, "suspended");
  assert.equal((await ask(perso.id)).ok, true);

  assert.equal((await admin("org-access", { organizationId: org.id, open: true })).status, 200);
  assert.equal(await suspended("e1@curie.fr"), false);
  assert.equal((await ask(pupil)).ok, true);
  assert.equal((await school("org-students", { organizationId: org.id }, session)).data.students.length, 2);

  const { managers } = (await admin("org-managers", { organizationId: org.id })).data;
  assert.equal(managers[0].email, "roy@curie.fr");
  assert.equal((await admin("org-manager-remove", { organizationId: org.id, managerId: managers[0].id })).status, 200);
  assert.equal((await school("org-students", { organizationId: org.id }, session)).status, 403);
});

const payments = async (org) => (await admin("org-payments", { organizationId: org.id })).data.payments.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
const sumOf = (list) => list.reduce((n, p) => n + p.amountCents, 0);

test("échéances : créées à l'acceptation, au centime près, puis signalées par l'école et confirmées par l'administration", async () => {
  const { org, session, request } = await openSchool({ students: 7, priceCents: 300, schedule: "quarter" });
  assert.equal(request.schedule, "quarter");
  let list = await payments(org);
  // 10 mois par trimestre : 4 paiements. (7 × 3 € + 10 €) × 10 mois − 5 % = 294,50 € HT, 353,40 € TTC
  assert.deepEqual([list.length, sumOf(list), list.every((p) => p.state === "pending")], [4, 35340, true]);
  const [saved] = (await admin("quotes")).data.quotes;
  assert.equal(quoteTotals(saved.data).total, 35340);
  assert.deepEqual(list.map((p) => p.reference.slice(-2)), ["-1", "-2", "-3", "-4"]);

  const [first] = list;
  assert.equal((await school("payment-declare", { organizationId: org.id, paymentId: first.id, on: "2026-12-23", method: "nimporte" }, session)).status, 400);
  assert.equal((await school("payment-declare", { organizationId: org.id, paymentId: first.id, on: "2026-12-23", method: "transfer" }, session)).status, 200);
  const seen = (await school("overview", { organizationId: org.id }, session)).data;
  assert.deepEqual([seen.payments.filter((p) => p.state === "declared").length, seen.payments.some((p) => "note" in p)], [1, false]);
  assert.equal((await admin("overview")).data.organizations[0].declaredCents, first.amountCents);
  // Coordonnées bancaires : signalées tant qu'elles manquent, puis montrées à l'école même si son devis est plus ancien.
  assert.deepEqual([(await admin("overview")).data.bankMissing, seen.pay.bank], [true, ""]);
  assert.equal((await admin("quote-settings-save", { companies: [{ name: "Lernoviq", bank: "IBAN de test" }] })).status, 200);
  assert.deepEqual([(await admin("overview")).data.bankMissing, (await school("overview", { organizationId: org.id }, session)).data.pay.bank], [false, "IBAN de test"]);
  // L'école ne peut pas confirmer elle-même la réception.
  assert.equal((await school("org-payment-mark", { organizationId: org.id, paymentId: first.id, paidOn: "2026-12-23" }, session)).status, 404);
  assert.equal((await admin("org-payment-mark", { organizationId: org.id, paymentId: first.id, paidOn: "2026-12-24" }, "editor")).status, 403);
  assert.equal((await admin("org-payment-mark", { organizationId: org.id, paymentId: first.id, paidOn: "2026-12-24" })).status, 200);
  list = await payments(org);
  assert.deepEqual([list[0].state, list[0].method], ["paid", "transfer"]);
  assert.equal((await school("payment-declare", { organizationId: org.id, paymentId: first.id, on: null }, session)).status, 409);
  assert.equal((await admin("quote-status", { quoteId: saved.id, status: "draft" })).status, 409);
  assert.equal((await admin("org-payment-mark", { organizationId: org.id, paymentId: first.id, paidOn: null })).status, 200);
  assert.equal((await payments(org))[0].state, "pending");
});

test("échéances : devis accepté à la main, annulation, ancien devis sans paiement, et TVA", async () => {
  const { organization } = (await admin("org-create", { name: "IUT" })).data;
  const quote = { company: { name: "Lernoviq" }, client: { name: "IUT" }, issuedOn: "2026-12-22", validUntil: "2099-01-21", students: 33, months: 7, limitCents: 10, feeCents: 123, extras: [{ label: "Formation", quantity: 1, unitCents: 9999 }], discountPct: 12.5, vatPct: 20, schedule: "month", dueDays: 0 };
  const { id } = (await admin("quote-save", { quote, organizationId: organization.id })).data;
  await admin("quote-status", { quoteId: id, status: "accepted" });
  const list = await payments(organization);
  assert.deepEqual([list.length, sumOf(list)], [7, quoteTotals(quote).total]);
  await admin("quote-status", { quoteId: id, status: "accepted" });
  assert.equal((await payments(organization)).length, 7);
  await admin("quote-status", { quoteId: id, status: "sent" });
  assert.equal((await payments(organization)).length, 0);
  await db.query("update public.quotes set status = 'accepted' where id = $1", [id]);
  assert.equal((await admin("overview")).data.organizations[0].usage.unbilled, true);
  assert.equal((await admin("org-bill", { organizationId: organization.id })).data.created, 7);
  assert.equal((await admin("org-bill", { organizationId: organization.id })).status, 409);
});

test("école cliente : places en plus et renouvellement depuis son espace, avec réponse immédiate", async () => {
  const { org, session } = await openSchool({ students: 2 });
  const ask = (body) => school("quote-request", { organizationId: org.id, ...body }, session);
  const see = async () => (await school("overview", { organizationId: org.id }, session)).data;
  const { extend } = await see();
  assert.deepEqual([extend.months, extend.unitCents, extend.discountPct], [10, 1000, 5]);
  assert.ok(!/limitCents|feeCents|maxCents|spentCents|aiPct/.test(JSON.stringify(await see())));

  // Le prix envoyé par le navigateur est ignoré.
  const seats = await ask({ purpose: "seats", students: 3, priceCents: 1, months: 1 });
  assert.deepEqual([seats.status, seats.data.answered], [201, true], JSON.stringify(seats.data));
  let [request] = (await see()).requests;
  assert.deepEqual([request.state, request.quote.unitCents, request.quote.extras.length, request.quote.months], ["proposal", 1000, 0, 10]);
  assert.equal((await ask({ purpose: "seats", students: 1 })).status, 409);
  assert.equal((await school("quote-accept", { organizationId: org.id, requestId: request.id }, session)).status, 400);
  assert.equal((await school("quote-accept", { organizationId: org.id, requestId: request.id, agree: true }, session)).status, 200);
  assert.equal((await school("quote-accept", { organizationId: org.id, requestId: request.id, agree: true }, session)).status, 409);
  let [now] = (await school("context", {}, session)).data.schools;
  assert.deepEqual([now.seats, now.endsOn, now.quote.students], [5, org.endsOn, 2]);
  assert.equal((await payments(org)).length, 2);

  assert.equal((await ask({ purpose: "renew", students: 8, months: 12, priceCents: 150 })).status, 400);
  const renew = await ask({ purpose: "renew", students: 8, months: 12, priceCents: 200, schedule: "month" });
  assert.equal(renew.data.answered, true, JSON.stringify(renew.data));
  // Un responsable d'une autre école ne peut ni voir ni valider cette demande.
  const other = await openSchool({ client: "Autre", email: "x@autre.fr" });
  assert.equal((await school("quote-accept", { organizationId: other.org.id, requestId: renew.data.requestId, agree: true }, other.session)).status, 409);
  assert.equal((await school("quote-cancel", { organizationId: other.org.id, requestId: renew.data.requestId }, other.session)).status, 409);
  assert.equal((await admin("quote-request-link", { requestId: renew.data.requestId })).status, 409);
  assert.equal((await school("quote-accept", { organizationId: org.id, requestId: renew.data.requestId, agree: true }, session)).status, 200);
  [now] = (await school("context", {}, session)).data.schools;
  assert.deepEqual([now.seats, now.quote.unitCents], [8, 200]);
  assert.equal(now.endsOn.slice(5), new Date(Date.UTC(+org.endsOn.slice(0, 4) + 1, +org.endsOn.slice(5, 7) - 1, +org.endsOn.slice(8))).toISOString().slice(5, 10));
  assert.equal((await payments(org)).length, 14);
});

test("réponse immédiate : jamais avec un besoin particulier, un retard de paiement, ou si elle est désactivée", async () => {
  const { org, session } = await openSchool();
  const ask = async (body) => (await school("quote-request", { organizationId: org.id, purpose: "seats", students: 1, ...body }, session)).data;
  const cancel = (requestId) => school("quote-cancel", { organizationId: org.id, requestId }, session);
  const special = await ask({ message: "Deux sites" });
  assert.equal(special.answered, false);
  // L'administration accepte : le devis arrive dans l'espace de l'école, sans lien public.
  assert.equal((await admin("quote-request-accept", { requestId: special.requestId })).status, 200);
  assert.equal((await db.query("select access_hash h from public.quote_requests where id = $1", [special.requestId])).rows[0].h, null);
  assert.equal((await cancel(special.requestId)).status, 200);
  await db.exec("update public.organization_payments set due_on = '2020-01-01'");
  const late = await ask({});
  assert.equal(late.answered, false);
  await cancel(late.requestId);
  await db.exec("update public.organization_payments set due_on = '2099-01-01'");
  const { pricing } = (await admin("quotes")).data;
  await admin("pricing-save", { ...pricing, autoAccept: "none" });
  assert.equal((await ask({})).answered, false);
  await admin("pricing-save", { ...pricing, autoAccept: "all" });
  const { token } = await submit({ email: "neuf@ecole.fr", client: "Neuve" });
  assert.equal((await site("track", { token })).data.state, "proposal");
});

test("responsables : invitation, nouveau lien seulement avant l'ouverture du compte, jamais se retirer soi-même", async () => {
  const { org, session } = await openSchool();
  const call = (action, body) => school(action, { organizationId: org.id, ...body }, session);
  const added = await call("org-manager-add", { email: "Prof@curie.fr", name: "M. Ali" });
  assert.match(added.data.token, /^[\w-]{43}$/);
  assert.equal((await call("org-manager-add", { email: "prof@curie.fr" })).status, 409);
  let { managers } = (await call("org-managers", {})).data;
  assert.deepEqual(managers.map((m) => [m.email, m.self, m.canInvite]), [["roy@curie.fr", true, false], ["prof@curie.fr", false, true]]);
  assert.equal((await call("org-manager-link", { managerId: added.data.managerId })).status, 200);
  await db.exec("update auth.users set last_sign_in_at = now()");
  assert.equal((await call("org-manager-link", { managerId: added.data.managerId })).status, 409);
  assert.equal((await call("org-manager-link", { managerId: managers[0].id })).status, 409);
  assert.equal((await call("org-manager-remove", { managerId: managers[0].id })).status, 409);
  assert.equal((await call("org-manager-remove", { managerId: added.data.managerId })).status, 200);
  assert.equal((await call("org-managers", {})).data.managers.length, 1);
});

test("plusieurs élèves : suspendre, changer de classe, supprimer ; un compte personnel est seulement retiré", async () => {
  const { org, session } = await openSchool({ students: 5 });
  await school("org-import", { organizationId: org.id, students: [{ email: "e1@curie.fr" }, { email: "e2@curie.fr" }] }, session);
  const perso = await account("perso@mail.fr");
  await db.query("insert into public.organization_students (organization_id, user_id, email) values ($1, $2, 'perso@mail.fr')", [org.id, perso.id]);
  const list = async () => (await school("org-students", { organizationId: org.id }, session)).data.students;
  const ids = (await list()).map((s) => s.id);
  const bulk = (operation, body = {}) => school("org-students-bulk", { organizationId: org.id, studentIds: ids, operation, ...body }, session);
  assert.equal((await bulk("suspend")).data.done, 2);
  const suspended = async (email) => (await school("context", {}, await login(email))).data.suspended;
  assert.deepEqual([await suspended("e1@curie.fr"), await suspended("perso@mail.fr")], [true, false]);
  await bulk("resume");
  assert.equal(await suspended("e1@curie.fr"), false);
  await bulk("group", { group: "T2" });
  assert.ok((await list()).every((s) => s.group === "T2"));
  assert.equal((await bulk("autre")).status, 400);
  const other = await openSchool({ client: "Autre", email: "x@autre.fr" });
  const foreign = await school("org-students-bulk", { organizationId: other.org.id, studentIds: ids, operation: "delete" }, other.session);
  assert.deepEqual([foreign.data.done, foreign.data.failed.length], [0, 3]);
  assert.deepEqual((await bulk("delete")).data, { done: 3, failed: [] });
  assert.equal((await list()).length, 0);
  assert.deepEqual((await db.query("select email from auth.users where email in ('e1@curie.fr', 'e2@curie.fr', 'perso@mail.fr')")).rows.map((r) => r.email), ["perso@mail.fr"]);
});

test("consommation : réponses et part du budget pour l'école, euros pour l'administration", async () => {
  const { org, session } = await openSchool();
  await school("org-import", { organizationId: org.id, students: [{ email: "e1@curie.fr" }] }, session);
  const { rows: [{ id }] } = await db.query("select id from auth.users where email = 'e1@curie.fr'");
  await db.query("insert into public.user_attempts (user_id, correct) values ($1, true), ($1, false)", [id]);
  await db.query("insert into public.ai_usage_events (actor, status, reserved_usd, actual_usd) values ($1, 'succeeded', 0.5, 0.25), ($1 || ':course', 'released', 1, null)", [`user:${id}`]);
  const { data } = await school("overview", { organizationId: org.id }, session);
  assert.deepEqual([data.usage.answers, data.usage.requests, data.usage.activeStudents, data.students.length], [2, 1, 1, 1]);
  assert.ok(data.usage.share > 0 && data.usage.share < 100);
  const { organizations: [seen] } = (await admin("overview")).data;
  assert.deepEqual([seen.usage.maxCents, seen.usage.contract.unitCents], [100, 1000]);
  assert.ok(seen.usage.spentCents > 0);
});

test("SQL : élèves et visiteurs n'ont aucun accès", async () => {
  for (const role of ["anon", "authenticated"]) for (const query of ["select * from public.organization_managers", "select public.quote_request_track('x')", "select public.quote_request_claim('x', gen_random_uuid(), 'x')", "select public.quote_request_accept(gen_random_uuid(), '{}', 'L', 'x', 'x')",
    "select public.quote_request_access(gen_random_uuid(), 'x')", "select public.school_context(gen_random_uuid())", "select public.org_set_status(gen_random_uuid(), 'active')", "select public.account_suspended(gen_random_uuid())", "select public.org_managers(gen_random_uuid())",
    "select public.org_usage(null, 1, 1)", "select public.payments_all()", "select public.quote_bill(gen_random_uuid(), current_date)", "select public.org_quote_accept(gen_random_uuid(), gen_random_uuid())", "select public.org_payment_mark(gen_random_uuid(), gen_random_uuid(), current_date)", "select public.org_manager_link(gen_random_uuid(), gen_random_uuid(), 'x', 1)",
    "select public.school_add_student(gen_random_uuid(), gen_random_uuid(), 'x', '', '', '', true)"]) {
    await assert.rejects(asRole(db, role, () => db.query(query)), /permission denied/, `${role} : ${query}`);
  }
});
