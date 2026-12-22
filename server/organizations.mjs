// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Organisations et création de comptes élèves en lot (réservé aux administrateurs).
//
// Les comptes sont créés dans Supabase Auth avec la clé service_role. Le mot de passe
// provisoire n'est jamais enregistré ni journalisé : il est renvoyé une seule fois à
// l'administrateur. Un compte qui existait déjà est seulement rattaché, sans y toucher.
import { randomInt } from "node:crypto";
import { rpc, BankError } from "./bank/db.mjs";
import { recordAudit } from "./audit.mjs";

export const MAX_IMPORT_ROWS = 25;
const CONCURRENCY = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

const ACTIONS = new Set(["org-list", "org-create", "org-rename", "org-delete", "org-students", "org-import", "org-student-password", "org-student-remove"]);
export const isOrgAction = (action) => ACTIONS.has(action);

const fail = (message, status = 400) => new BankError(message, { status, expose: true });
const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value)) throw fail("Identifiant invalide.");
  return value;
};
const orgName = (value) => {
  const name = text(value, 121);
  if (name.length < 2 || name.length > 120) throw fail("Le nom de l'organisation doit contenir entre 2 et 120 caractères.");
  return name;
};

async function db(name, args) {
  try {
    return await rpc(name, args);
  } catch (error) {
    if (/^Migration manquante/.test(error.message)) throw fail("Migration manquante : exécutez supabase/organizations.sql dans Supabase (SQL Editor).", 503);
    throw error;
  }
}

/** Mot de passe provisoire facile à recopier (sans l, 1, o, 0) : « Kavi-4829-remu ». */
export function temporaryPassword() {
  const pick = (chars) => chars[randomInt(chars.length)];
  const word = () => [0, 1].map(() => pick("bcdfghjkmnprstvz") + pick("aeiu")).join("");
  const first = word();
  const digits = Array.from({ length: 4 }, () => pick("23456789")).join("");
  return `${first[0].toUpperCase()}${first.slice(1)}-${digits}-${word()}`;
}

async function authAdmin(method, path, body) {
  let res;
  try {
    res = await fetch(new URL(`/auth/v1/admin/users${path}`, process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL), {
      method,
      headers: {
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw fail("Service de comptes injoignable : relancez l'import.", 503);
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return data;
  const reason = `${data?.error_code ?? ""} ${data?.msg ?? data?.message ?? ""}`;
  if (/email_exists|already/i.test(reason)) throw fail("Un compte vient d'être créé avec cette adresse : relancez l'import.", 409);
  if (/email.*invalid|validate email/i.test(reason)) throw fail("Adresse e-mail refusée par le service de comptes.");
  if (res.status === 429) throw fail("Trop de créations à la fois : relancez l'import dans une minute.", 429);
  console.warn(`Supabase Auth admin : ${res.status} ${String(data?.error_code ?? "")}`);
  throw fail("Le service de comptes a refusé l'opération.", 502);
}

/** Nettoie les lignes reçues ; les doublons du bloc et les adresses invalides portent un message. */
export function normalizeStudents(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_IMPORT_ROWS) throw fail(`Envoyez entre 1 et ${MAX_IMPORT_ROWS} élèves à la fois.`);
  const seen = new Set();
  return rows.map((row) => {
    const student = {
      email: text(row?.email, 255).toLowerCase(),
      firstName: text(row?.firstName, 80),
      lastName: text(row?.lastName, 80),
      group: text(row?.group, 80),
    };
    let message = "";
    if (!EMAIL.test(student.email)) message = "Adresse e-mail invalide.";
    else if (seen.has(student.email)) message = "Adresse présente plusieurs fois.";
    seen.add(student.email);
    return { ...student, message };
  });
}

export async function importStudents(organizationId, rows) {
  const students = normalizeStudents(rows);
  const emails = students.filter((s) => !s.message).map((s) => s.email);
  const found = await db("org_find_accounts", { p_org: organizationId, p_emails: emails });
  const accounts = new Map(found.accounts.map((a) => [a.email, a]));
  const link = (student, userId, managed) => db("org_add_student", {
    p_org: organizationId, p_user: userId, p_email: student.email,
    p_first: student.firstName, p_last: student.lastName, p_group: student.group, p_managed: managed,
  });

  async function one({ message, ...student }) {
    if (message) return { ...student, status: "error", message };
    try {
      const existing = accounts.get(student.email);
      if (existing) {
        await link(student, existing.id, existing.managed);
        return { ...student, status: existing.member ? "already" : "linked" };
      }
      const password = temporaryPassword();
      const created = await authAdmin("POST", "", {
        email: student.email,
        password,
        email_confirm: true,
        user_metadata: { first_name: student.firstName, last_name: student.lastName },
        app_metadata: { lernoviq_managed: true },
      });
      const id = created?.id ?? created?.user?.id;
      if (!id) throw fail("Réponse inattendue du service de comptes.", 502);
      try {
        await link(student, id, true);
      } catch (error) {
        // Sans rattachement, le mot de passe serait perdu : on annule ce compte tout neuf.
        await authAdmin("DELETE", `/${id}`).catch(() => {});
        throw error;
      }
      return { ...student, status: "created", password };
    } catch (error) {
      return { ...student, status: "error", message: error?.expose ? error.message : "Erreur du serveur : relancez l'import." };
    }
  }

  const results = new Array(students.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, students.length) }, async () => {
    while (next < students.length) {
      const i = next;
      next += 1;
      results[i] = await one(students[i]);
    }
  }));
  return { name: found.name, results };
}

async function resetStudentPassword(organizationId, userId) {
  const student = (await db("org_students", { p_org: organizationId })).find((s) => s.id === userId);
  if (!student) throw fail("Élève introuvable dans cette organisation.", 404);
  if (!student.managed) throw fail("Cet élève a créé son compte lui-même : il doit utiliser « Mot de passe oublié ».", 403);
  const password = temporaryPassword();
  await authAdmin("PUT", `/${userId}`, { password });
  return { ...student, password };
}

export async function handleOrgAction(action, { req, res, user, json, readBody }) {
  if (user.role !== "admin") return json(res, 403, { error: "Réservé aux administrateurs" });
  try {
    const body = (await readBody(req)) ?? {};
    const audit = (name, target, details) => recordAudit({ actor: user, action: name, target, details, req });
    if (action === "org-list") return json(res, 200, { organizations: await db("org_list", {}) });
    if (action === "org-create") {
      const organization = await db("org_save", { p_id: null, p_name: orgName(body.name), p_actor: user.username });
      await audit("org.create", organization.name);
      return json(res, 201, { organization });
    }
    const id = uuid(body.organizationId);
    if (action === "org-rename") {
      const organization = await db("org_save", { p_id: id, p_name: orgName(body.name), p_actor: user.username });
      await audit("org.rename", organization.name);
      return json(res, 200, { organization });
    }
    if (action === "org-delete") {
      const removed = await db("org_delete", { p_id: id });
      await audit("org.delete", removed.name);
      return json(res, 200, { ok: true });
    }
    if (action === "org-students") return json(res, 200, { students: await db("org_students", { p_org: id }) });
    if (action === "org-import") {
      const { name, results } = await importStudents(id, body.students);
      const count = (status) => results.filter((r) => r.status === status).length;
      await audit("org.import", name, { crees: count("created"), rattaches: count("linked"), deja_inscrits: count("already"), erreurs: count("error") });
      return json(res, 200, { results });
    }
    // Le journal est inaltérable : on y note l'identifiant de l'élève, jamais son nom ni son adresse.
    const studentId = uuid(body.studentId);
    if (action === "org-student-password") {
      const student = await resetStudentPassword(id, studentId);
      await audit("org.student_password", studentId);
      return json(res, 200, { student });
    }
    await db("org_remove_student", { p_org: id, p_user: studentId });
    await audit("org.student_remove", studentId);
    return json(res, 200, { ok: true });
  } catch (error) {
    if (error?.expose) return json(res, error.status, { error: error.message });
    return json(res, error?.status ?? 400, { error: error instanceof BankError ? error.message : "Requête invalide." });
  }
}
