// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Organisations et import d'élèves : vraie migration SQL (PGlite) et faux Supabase Auth.
import test, { before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { asRole, fakeSupabase } from "./pg-helper.mjs";
import { jsonResponse, setSupabaseEnv, clearSupabaseEnv } from "./helpers.mjs";
import { handleOrgAction, temporaryPassword } from "../server/organizations.mjs";
import { readStudentBytes, readStudentText, toStudents, templateFile, credentialsFile } from "../src/lib/studentImport.ts";
import { readXlsx } from "../src/lib/bank/xlsx.ts";

const originalFetch = globalThis.fetch;
const sql = readFileSync(new URL("../supabase/organizations.sql", import.meta.url), "utf8");
let db, authCalls, audits, failLink;

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text unique, raw_app_meta_data jsonb default '{}');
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
  await db.exec("delete from public.organizations; delete from auth.users;");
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

test("import : crée les comptes, renvoie un mot de passe unique et n'en garde aucune trace", async () => {
  const organizationId = await createOrg();
  const students = Array.from({ length: 12 }, (_, i) => ({ email: `Eleve${i}@Ecole.fr `, firstName: "Léa", lastName: `N${i}`, group: i % 2 ? "TA" : "TB" }));
  const { status, data } = await call("org-import", { organizationId, students });
  assert.equal(status, 200);
  assert.ok(data.results.every((r) => r.status === "created" && /^[A-Z][a-z]{3}-\d{4}-[a-z]{4}$/.test(r.password)), JSON.stringify(data.results));
  assert.equal(new Set(data.results.map((r) => r.password)).size, 12);
  assert.equal(data.results[3].email, "eleve3@ecole.fr");
  assert.ok(authCalls.every((c) => c.body.email_confirm === true && c.body.app_metadata.lernoviq_managed === true));
  const [org] = (await call("org-list")).data.organizations;
  assert.equal(org.students, 12);
  assert.equal(org.groups, 2);
  const stored = JSON.stringify([(await db.query("select * from public.organization_students")).rows, audits]);
  for (const r of data.results) assert.ok(!stored.includes(r.password));
  assert.ok(!JSON.stringify(audits).includes("@"), "aucune adresse d'élève dans le journal");
});

test("import relancé : aucun doublon ni nouveau mot de passe, infos conservées", async () => {
  const organizationId = await createOrg();
  await call("org-import", { organizationId, students: [{ email: "a@b.fr", firstName: "Ana", group: "TA" }] });
  const { data } = await call("org-import", { organizationId, students: [{ email: "A@b.fr" }] });
  assert.equal(data.results[0].status, "already");
  assert.equal(data.results[0].password, undefined);
  assert.equal(authCalls.length, 1);
  const { students } = (await call("org-students", { organizationId })).data;
  assert.deepEqual([students.length, students[0].firstName, students[0].group], [1, "Ana", "TA"]);
});

test("compte existant : rattaché sans modification, son mot de passe ne peut pas être changé", async () => {
  const organizationId = await createOrg();
  const id = randomUUID();
  await db.query("insert into auth.users values ($1, 'Deja@Inscrit.fr', '{}')", [id]);
  const { data } = await call("org-import", { organizationId, students: [{ email: "deja@inscrit.fr" }] });
  assert.equal(data.results[0].status, "linked");
  assert.equal(authCalls.length, 0);
  assert.equal((await call("org-student-password", { organizationId, studentId: id })).status, 403);
  assert.equal(authCalls.length, 0);
});

test("compte créé par l'administration : nouveau mot de passe, puis retrait sans suppression du compte", async () => {
  const organizationId = await createOrg();
  await call("org-import", { organizationId, students: [{ email: "a@b.fr" }] });
  const studentId = (await call("org-students", { organizationId })).data.students[0].id;
  const reset = await call("org-student-password", { organizationId, studentId });
  assert.equal(reset.status, 200);
  assert.equal(authCalls.at(-1).method, "PUT");
  assert.equal(authCalls.at(-1).body.password, reset.data.student.password);
  assert.equal((await call("org-student-remove", { organizationId, studentId })).status, 200);
  assert.equal((await db.query("select count(*)::int n from auth.users")).rows[0].n, 1);
  // Un élève d'une autre organisation est hors de portée.
  assert.equal((await call("org-student-password", { organizationId, studentId })).status, 404);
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
  assert.equal(failed.data.results[0].password, undefined);
  assert.equal(authCalls.at(-1).method, "DELETE");
});

test("contrôles : rôle, nom en double, identifiants, taille du bloc, organisation inconnue", async () => {
  for (const action of ["org-list", "org-import", "org-student-password"]) assert.equal((await call(action, {}, "editor")).status, 403);
  const organizationId = await createOrg();
  const duplicate = await call("org-create", { name: "lycée pasteur" });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.data.error, /porte déjà ce nom/);
  assert.equal((await call("org-create", { name: " " })).status, 400);
  assert.equal((await call("org-delete", { organizationId: "x" })).status, 400);
  assert.equal((await call("org-import", { organizationId, students: Array(26).fill({ email: "a@b.fr" }) })).status, 400);
  assert.equal((await call("org-import", { organizationId: randomUUID(), students: [{ email: "a@b.fr" }] })).status, 409);
  assert.equal(authCalls.length, 0);
  assert.equal((await call("org-rename", { organizationId, name: "Lycée Curie" })).data.organization.name, "Lycée Curie");
  assert.equal((await call("org-delete", { organizationId })).status, 200);
});

test("SQL : élèves et visiteurs n'ont accès ni aux tables ni aux fonctions", async () => {
  for (const role of ["anon", "authenticated"]) {
    for (const query of ["select * from public.organizations", "select * from public.organization_students", "select public.org_list()", "select public.org_find_accounts(gen_random_uuid(), '{}')"]) {
      await assert.rejects(asRole(db, role, () => db.query(query)), /permission denied/, `${role} : ${query}`);
    }
  }
});

test("mot de passe provisoire : sans caractère ambigu", () => {
  for (let i = 0; i < 200; i += 1) assert.doesNotMatch(temporaryPassword(), /[lo01IO]/);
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

test("modèle Excel relisible et fichier d'identifiants limité aux comptes créés", () => {
  const table = readStudentBytes("modele.xlsx", templateFile().bytes);
  assert.deepEqual(table.mapping, { firstName: 0, lastName: 1, email: 2, group: 3 });
  assert.ok(toStudents(table, table.mapping).every((r) => !r.problem));
  const base = { firstName: "A", lastName: "B", group: "", email: "a@b.fr" };
  const sheet = readXlsx(credentialsFile([{ ...base, status: "created", password: "Kavi-4829-remu" }, { ...base, status: "linked" }], "https://x.fr").bytes);
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[1].cells[4], "Kavi-4829-remu");
});
