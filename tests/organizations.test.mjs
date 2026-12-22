// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Organisations et import d'élèves : vraie migration SQL (PGlite) et faux Supabase Auth.
import test, { before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { asRole, fakeSupabase } from "./pg-helper.mjs";
import { jsonResponse, setSupabaseEnv, clearSupabaseEnv } from "./helpers.mjs";
import { handleOrgAction } from "../server/organizations.mjs";
import { handleActivate, tokenHash } from "../server/activation.mjs";
import { resetRateLimit } from "../server/rate-limit.mjs";
import { activationUrl, readActivationToken } from "../src/lib/activation.ts";
import { billingOf, contractAlert, organizationsFile, parseEuros, paymentsFile } from "../src/lib/organizations.ts";
import { readStudentBytes, readStudentText, toStudents, templateFile, linksFile } from "../src/lib/studentImport.ts";
import { readXlsx } from "../src/lib/bank/xlsx.ts";

const originalFetch = globalThis.fetch;
const sql = readFileSync(new URL("../supabase/organizations.sql", import.meta.url), "utf8");
let db, authCalls, audits, failLink, failPassword;

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text unique, raw_app_meta_data jsonb default '{}', last_sign_in_at timestamptz);
    create table public.user_attempts (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, correct boolean, created_at timestamptz default now());
    -- Le faux service de comptes partage la connexion ; la lecture des adresses reste interdite au rôle.
    grant usage on schema auth to service_role; grant insert, delete, select (id) on auth.users to service_role;`);
  await db.exec(sql);
  await db.exec(sql); // rejouable
});
after(async () => {
  globalThis.fetch = originalFetch;
  clearSupabaseEnv();
  await db.close();
});
beforeEach(async () => {
  setSupabaseEnv();
  authCalls = [];
  audits = [];
  failLink = false;
  failPassword = false;
  resetRateLimit();
  await db.exec("delete from public.organization_payments; delete from public.organizations; delete from auth.users;");
  const database = fakeSupabase(db, async (url, init = {}) => {
    const href = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    if (href.includes("admin_audit_log")) { audits.push(body[0]); return jsonResponse(null, 201); }
    assert.match(href, /\/auth\/v1\/admin\/users/);
    authCalls.push({ method: init.method, href, body });
    if (init.method === "POST") {
      const id = randomUUID();
      await db.query("insert into auth.users values ($1, $2, $3)", [id, body.email, JSON.stringify(body.app_metadata)]);
      return jsonResponse({ id, email: body.email });
    }
    if (init.method === "PUT" && failPassword) return jsonResponse({ error_code: "weak_password", msg: "Password is weak" }, 422);
    if (init.method === "DELETE") await db.query("delete from auth.users where id = $1", [href.split("/").pop()]);
    return jsonResponse({});
  });
  globalThis.fetch = (url, init) => (failLink && String(url).endsWith("org_add_student") ? Promise.resolve(jsonResponse({ code: "XX000", message: "panne" }, 500)) : database(url, init));
});

async function call(action, body = {}, role = "admin") {
  let out;
  await handleOrgAction(action, {
    req: { headers: {}, socket: {} }, res: {}, user: { id: "a", username: "alice", role },
    json: (_res, status, data) => { out = { status, data }; }, readBody: async () => body,
  });
  return out;
}
const createOrg = async (name = "Lycée Pasteur") => (await call("org-create", { name })).data.organization.id;

test("import : crée les comptes, renvoie un lien unique et n'en garde que l'empreinte", async () => {
  const organizationId = await createOrg();
  const students = Array.from({ length: 12 }, (_, i) => ({ email: `Eleve${i}@Ecole.fr `, firstName: "Léa", lastName: `N${i}`, group: i % 2 ? "TA" : "TB" }));
  const { status, data } = await call("org-import", { organizationId, students });
  assert.equal(status, 200);
  assert.ok(data.results.every((r) => r.status === "created" && /^[\w-]{43}$/.test(r.token)), JSON.stringify(data.results));
  assert.equal(new Set(data.results.map((r) => r.token)).size, 12);
  assert.equal(data.results[3].email, "eleve3@ecole.fr");
  assert.ok(authCalls.every((c) => !("password" in c.body)), "aucun mot de passe choisi par l'administration");
  assert.ok(authCalls.every((c) => c.body.email_confirm === true && c.body.app_metadata.lernoviq_managed === true));
  const [org] = (await call("org-list")).data.organizations;
  assert.equal(org.students, 12);
  assert.equal(org.groups, 2);
  const stored = JSON.stringify([(await db.query("select * from public.organization_students")).rows, (await db.query("select * from public.student_activations")).rows, audits]);
  for (const r of data.results) assert.ok(!stored.includes(r.token));
  assert.ok(!JSON.stringify(audits).includes("@"), "aucune adresse d'élève dans le journal");
});

test("import relancé : aucun doublon ni nouveau lien, infos conservées", async () => {
  const organizationId = await createOrg();
  await call("org-import", { organizationId, students: [{ email: "a@b.fr", firstName: "Ana", group: "TA" }] });
  const { data } = await call("org-import", { organizationId, students: [{ email: "A@b.fr" }] });
  assert.equal(data.results[0].status, "already");
  assert.equal(data.results[0].token, undefined);
  assert.equal(authCalls.length, 1);
  const { students } = (await call("org-students", { organizationId })).data;
  assert.deepEqual([students.length, students[0].firstName, students[0].group], [1, "Ana", "TA"]);
});

test("compte existant : rattaché sans modification, l'administration ne peut ni créer de lien ni le supprimer", async () => {
  const organizationId = await createOrg();
  const id = randomUUID();
  await db.query("insert into auth.users values ($1, 'Deja@Inscrit.fr', '{}')", [id]);
  const { data } = await call("org-import", { organizationId, students: [{ email: "deja@inscrit.fr" }] });
  assert.equal(data.results[0].status, "linked");
  assert.equal(authCalls.length, 0);
  assert.equal((await call("org-student-links", { organizationId, studentIds: [id] })).status, 403);
  assert.equal((await call("org-student-delete", { organizationId, studentId: id })).status, 403);
  assert.equal(authCalls.length, 0);
});

async function activate(body, headers = {}) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(text) { this.data = JSON.parse(text); } };
  await handleActivate({ method: "POST", headers: { host: "site.fr", origin: "https://site.fr", ...headers }, socket: { remoteAddress: "1.1.1.1" }, body }, res);
  return { status: res.statusCode, data: res.data };
}
async function importOne(organizationId) {
  const { data } = await call("org-import", { organizationId, students: [{ email: "a@b.fr", firstName: "Ana" }] });
  return { token: data.results[0].token, student: (await call("org-students", { organizationId })).data.students[0] };
}

test("activation : l'élève choisit son mot de passe, le lien ne sert qu'une fois", async () => {
  const organizationId = await createOrg();
  const { token, student } = await importOne(organizationId);
  assert.equal(student.active, false);
  assert.deepEqual((await activate({ token })).data, { email: "a@b.fr", firstName: "Ana" });
  assert.equal((await activate({ token, password: "court" })).status, 400);
  assert.equal((await activate({ token, password: "motdepasse1" }, { origin: "https://pirate.fr" })).status, 403);
  failPassword = true;
  const weak = await activate({ token, password: "motdepasse1" });
  assert.equal(weak.status, 400);
  assert.match(weak.data.error, /trop simple/);
  failPassword = false;
  const [first, second] = await Promise.all([activate({ token, password: "motdepasse1" }), activate({ token, password: "motdepasse2" })]);
  assert.deepEqual([first.status, second.status].sort(), [200, 410]);
  assert.equal(authCalls.filter((c) => c.method === "PUT").length, 2); // refus + un seul succès
  assert.ok(authCalls.at(-1).href.endsWith(student.id));
  assert.equal((await activate({ token })).status, 410);
  assert.equal((await call("org-students", { organizationId })).data.students[0].active, true);
});

test("activation : lien remplacé, expiré ou inventé refusé", async () => {
  const organizationId = await createOrg();
  const { token, student } = await importOne(organizationId);
  const { links } = (await call("org-student-links", { organizationId, studentIds: [student.id, randomUUID()] })).data;
  assert.equal(links.length, 1);
  assert.equal((await activate({ token })).status, 410);
  assert.equal((await activate({ token: links[0].token })).status, 200);
  await db.query("update public.student_activations set expires_at = now() - interval '1 minute' where token_hash = $1", [tokenHash(links[0].token)]);
  assert.equal((await activate({ token: links[0].token, password: "motdepasse1" })).status, 410);
  for (const bad of ["x", null, "a".repeat(43)]) assert.equal((await activate({ token: bad })).status, 410);
  assert.equal(authCalls.filter((c) => c.method === "PUT").length, 0);
  const other = await createOrg("Autre école");
  assert.equal((await call("org-student-links", { organizationId: other, studentIds: [student.id] })).status, 403);
});

test("élève : modification, activité, retrait sans suppression, puis suppression du compte", async () => {
  const organizationId = await createOrg();
  const { student } = await importOne(organizationId);
  await db.query("insert into public.user_attempts (user_id, correct) values ($1, true), ($1, false)", [student.id]);
  await call("org-student-update", { organizationId, studentId: student.id, firstName: "Anna", lastName: "B", group: "TC" });
  const [updated] = (await call("org-students", { organizationId })).data.students;
  assert.deepEqual([updated.firstName, updated.group, updated.answers, updated.correct], ["Anna", "TC", 2, 1]);
  assert.equal((await call("org-student-remove", { organizationId, studentId: student.id })).status, 200);
  assert.equal((await db.query("select count(*)::int n from auth.users")).rows[0].n, 1);
  assert.equal((await call("org-student-delete", { organizationId, studentId: student.id })).status, 404);
  await call("org-import", { organizationId, students: [{ email: "a@b.fr" }] });
  assert.equal((await call("org-student-delete", { organizationId, studentId: student.id })).status, 200);
  assert.equal((await db.query("select count(*)::int n from auth.users")).rows[0].n, 0);
});

test("paiements : payé, à venir, en retard, totaux et historique protégé", async () => {
  const organizationId = await createOrg();
  const base = { label: "Abonnement", reference: "F1", amountCents: 120050, dueOn: "2020-01-31", paidOn: null, method: "", note: "" };
  const save = (payment, paymentId = null) => call("org-payment-save", { organizationId, paymentId, payment: { ...base, ...payment } });
  assert.equal((await save({})).status, 200);
  assert.equal((await save({ label: "Solde", amountCents: 5000, dueOn: "2099-01-01" })).status, 200);
  const org = async () => (await call("org-list")).data.organizations[0];
  assert.deepEqual([(await org()).lateCents, (await org()).pendingCents, (await org()).paidCents], [120050, 5000, 0]);
  const { payments } = (await call("org-payments", { organizationId })).data;
  assert.deepEqual(payments.map((p) => p.state), ["pending", "late"]);
  assert.equal((await save({ paidOn: "2026-02-01", method: "transfer" }, payments[1].id)).status, 200);
  assert.deepEqual([(await org()).lateCents, (await org()).paidCents], [0, 120050]);
  for (const bad of [{ amountCents: 0 }, { amountCents: 1.5 }, { dueOn: "" }, { dueOn: "2026-02-31" }, { label: " " }, { method: "troc" }]) assert.equal((await save(bad)).status, 400, JSON.stringify(bad));
  const refused = await call("org-delete", { organizationId });
  assert.match(refused.data.error, /paiements enregistrés/);
  const other = await createOrg("Autre école");
  assert.notEqual((await call("org-payment-delete", { organizationId: other, paymentId: payments[0].id })).status, 200);
  for (const p of payments) assert.equal((await call("org-payment-delete", { organizationId, paymentId: p.id })).status, 200);
  assert.equal((await call("org-delete", { organizationId })).status, 200);
});

test("fiche : contact, contrat, places et contrôles", async () => {
  const organizationId = await createOrg();
  await createOrg("Autre école");
  const details = { organizationId, name: "Lycée Curie", status: "trial", contactName: "Mme Roy", contactEmail: "ROY@curie.fr", contactPhone: "01", address: "1 rue A\nParis", notes: "", seats: "30", startsOn: "2026-09-01", endsOn: "2027-06-30" };
  assert.equal((await call("org-update", details)).status, 200);
  const org = (await call("org-list")).data.organizations.find((o) => o.id === organizationId);
  assert.deepEqual([org.name, org.status, org.contactEmail, org.seats, org.endsOn, org.address], ["Lycée Curie", "trial", "roy@curie.fr", 30, "2027-06-30", "1 rue A\nParis"]);
  assert.equal((await call("org-update", { ...details, name: "autre école" })).status, 409);
  for (const bad of [{ status: "x" }, { seats: "0" }, { endsOn: "2026-01-01" }, { contactEmail: "non" }]) assert.equal((await call("org-update", { ...details, ...bad })).status, 400, JSON.stringify(bad));
});

test("montants, états et exports", () => {
  assert.deepEqual(["1 200,50 €", "1200", "0,5", "1\u202f000"].map(parseEuros), [120050, 120000, 50, 100000]);
  for (const bad of ["", "0", "-5", "1.200,50", "12,345", "abc"]) assert.equal(parseEuros(bad), null, bad);
  assert.deepEqual([[1, 0, 9], [1, 9, 0], [1, 0, 0], [0, 0, 0]].map(([payments, pendingCents, lateCents]) => billingOf({ payments, pendingCents, lateCents })), ["late", "pending", "paid", "none"]);
  assert.match(contractAlert({ status: "active", endsOn: "2026-01-10" }, "2026-01-01"), /renouveler avant le 10\/01\/2026/);
  assert.match(contractAlert({ status: "active", endsOn: "2025-12-31" }, "2026-01-01"), /terminé/);
  assert.equal(contractAlert({ status: "active", endsOn: "2026-06-01" }, "2026-01-01"), "");
  const p = { id: "1", label: "A", reference: "", amountCents: 120050, dueOn: "2026-01-31", paidOn: null, method: "", note: "", state: "late" };
  assert.deepEqual(readXlsx(paymentsFile([p]).bytes).rows[1].cells.slice(2, 5), ["1200,50", "31/01/2026", "En retard"]);
  const o = { name: "X", status: "active", payments: 0, paidCents: 0, pendingCents: 0, lateCents: 0, students: 2, seats: null, startsOn: null, endsOn: null, contactName: "", contactEmail: "", contactPhone: "" };
  assert.equal(readXlsx(organizationsFile([o]).bytes).rows.length, 2);
  const token = "a".repeat(43);
  assert.equal(readActivationToken(new URL(activationUrl("https://x.fr", token)).hash), token);
  assert.equal(readActivationToken("#/activer/court"), null);
});

test("lignes fautives signalées sans bloquer les autres ; rattachement impossible = compte annulé", async () => {
  const organizationId = await createOrg();
  const { data } = await call("org-import", { organizationId, students: [{ email: "ok@b.fr" }, { email: "pas-un-mail" }, { email: "OK@b.fr" }, null] });
  assert.deepEqual(data.results.map((r) => r.status), ["created", "error", "error", "error"]);
  failLink = true;
  const warn = console.warn;
  console.warn = () => {};
  const failed = await call("org-import", { organizationId, students: [{ email: "x@b.fr" }] });
  console.warn = warn;
  assert.equal(failed.data.results[0].status, "error");
  assert.equal(failed.data.results[0].token, undefined);
  assert.equal(authCalls.at(-1).method, "DELETE");
});

test("contrôles : rôle, nom en double, identifiants, taille du bloc, organisation inconnue", async () => {
  for (const action of ["org-list", "org-import", "org-student-links", "org-payments", "org-payment-save", "org-student-delete"]) assert.equal((await call(action, {}, "editor")).status, 403);
  const organizationId = await createOrg();
  const duplicate = await call("org-create", { name: "lycée pasteur" });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.data.error, /porte déjà ce nom/);
  assert.equal((await call("org-create", { name: " " })).status, 400);
  assert.equal((await call("org-delete", { organizationId: "x" })).status, 400);
  assert.equal((await call("org-import", { organizationId, students: Array(26).fill({ email: "a@b.fr" }) })).status, 400);
  assert.equal((await call("org-import", { organizationId: randomUUID(), students: [{ email: "a@b.fr" }] })).status, 409);
  assert.equal(authCalls.length, 0);
  assert.equal((await call("org-delete", { organizationId })).status, 200);
});

test("SQL : élèves et visiteurs n'ont accès ni aux tables ni aux fonctions", async () => {
  for (const role of ["anon", "authenticated"]) {
    for (const query of ["select * from public.organizations", "select * from public.organization_students", "select * from public.organization_payments", "select * from public.student_activations", "select public.org_list()", "select public.org_students(gen_random_uuid())", "select public.activation_check('x')", "select public.activation_claim('x')", "select public.org_find_accounts(gen_random_uuid(), '{}')"]) {
      await assert.rejects(asRole(db, role, () => db.query(query)), /permission denied/, `${role} : ${query}`);
    }
  }
});

test("lecture : CSV français (point-virgule, Windows-1252, titre au-dessus de l'en-tête)", () => {
  const csv = "Liste 2026;;;\r\nNom;Prénom;Adresse e-mail;Classe\r\nMartin;Zoé;ZOE@ecole.fr;TA\r\n;;;\r\nBernard;Yanis;;TB\r\nMartin;Zoé;zoe@ecole.fr;TA\r\n";
  const table = readStudentBytes("liste.csv", Uint8Array.from([...csv].map((c) => c.charCodeAt(0))));
  const rows = toStudents(table, table.mapping);
  assert.deepEqual({ ...rows[0] }, { n: 3, firstName: "Zoé", lastName: "Martin", email: "zoe@ecole.fr", group: "TA", problem: "" });
  assert.deepEqual(rows.map((r) => r.problem), ["", "Adresse e-mail manquante", "Adresse déjà présente plus haut"]);
});

test("lecture : texte collé sans en-tête, simple liste d'adresses, fichiers refusés", () => {
  const pasted = readStudentText("Zoé\tMartin\tzoe@ecole.fr\nYanis\tBernard\tyanis@ecole.fr");
  assert.equal(pasted.mapping.email, 2);
  assert.equal(pasted.rows.length, 2);
  assert.equal(readStudentText("a@b.fr\nc@d.fr").rows.length, 2);
  const titled = readStudentText("Liste 2026\nNom;Prénom;E-mail\nMartin;Zoé;zoe@ecole.fr");
  assert.equal(toStudents(titled, titled.mapping)[0].firstName, "Zoé");
  assert.throws(() => readStudentText("Nom;Prénom\nMartin;Zoé"), /Aucune adresse e-mail/);
  assert.throws(() => readStudentBytes("liste.pdf", new Uint8Array(3)), /Format/);
});

test("modèle Excel relisible et fichier de liens limité aux comptes créés", () => {
  const table = readStudentBytes("modele.xlsx", templateFile().bytes);
  assert.deepEqual(table.mapping, { firstName: 0, lastName: 1, email: 2, group: 3 });
  assert.ok(toStudents(table, table.mapping).every((r) => !r.problem));
  const base = { firstName: "A", lastName: "B", group: "", email: "a@b.fr" };
  const sheet = readXlsx(linksFile([{ ...base, status: "created", token: "a".repeat(43) }, { ...base, status: "linked" }], "https://x.fr").bytes);
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[1].cells[4], `https://x.fr/#/activer/${"a".repeat(43)}`);
});
