// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Organisations et création de comptes élèves en lot (réservé aux administrateurs).
//
// Les comptes sont créés dans Supabase Auth avec la clé service_role, SANS mot de passe connu :
// chaque élève choisit le sien avec un lien personnel (server/activation.mjs). Le lien n'est
// renvoyé qu'une fois ; seule son empreinte est enregistrée. Un compte qui existait déjà est
// seulement rattaché, sans y toucher.
import { randomBytes } from "node:crypto";
import { tokenHash } from "./activation.mjs";
import { rpc, BankError } from "./bank/db.mjs";
import { recordAudit } from "./audit.mjs";
import { describeLimits, getLimits } from "./limits.mjs";
import { readSettings } from "./quotes.mjs";
import { eurPerUsd } from "./quota.mjs";

export const MAX_IMPORT_ROWS = 25;
const CONCURRENCY = 5;
export const LINK_DAYS = 30;
export const MAX_LINKS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

const ACTIONS = new Set(["org-list", "org-create", "org-delete", "org-students", "org-import", "org-student-links", "org-student-update", "org-student-remove", "org-student-delete", "org-update", "org-payments", "org-payment-save", "org-payment-delete", "org-access", "org-managers", "org-manager-remove", "org-manager-add", "org-manager-link", "org-students-bulk", "org-bill", "org-payment-mark", "overview"]);
export const isOrgAction = (action) => ACTIONS.has(action);

export const fail = (message, status = 400) => new BankError(message, { status, expose: true });
export const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
export const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value)) throw fail("Identifiant invalide.");
  return value;
};
const orgName = (value) => {
  const name = text(value, 121);
  if (name.length < 2 || name.length > 120) throw fail("Le nom de l'organisation doit contenir entre 2 et 120 caractères.");
  return name;
};

export async function db(name, args) {
  try {
    return await rpc(name, args);
  } catch (error) {
    if (/^Migration manquante/.test(error.message)) throw fail("Migration manquante : exécutez supabase/production_a_executer.sql dans Supabase (SQL Editor).", 503);
    throw error;
  }
}

export async function authAdmin(method, path, body) {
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
  if (/weak_password|password should|pwned/i.test(reason)) throw fail("Mot de passe trop simple ou trop courant : choisissez-en un autre.");
  if (/different from the old|same_password/i.test(reason)) throw fail("Choisissez un mot de passe différent de l'ancien.");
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

/** Crée un lien par élève et renvoie Map(identifiant → jeton) ; les liens précédents sont annulés. */
export async function createLinks(organizationId, userIds) {
  const tokens = new Map(userIds.map((id) => [id, randomBytes(32).toString("base64url")]));
  const done = await db("org_activation_create", {
    p_org: organizationId, p_days: LINK_DAYS,
    p_links: [...tokens].map(([userId, token]) => ({ userId, hash: tokenHash(token) })),
  });
  const accepted = new Set(done);
  return new Map([...tokens].filter(([id]) => accepted.has(id)));
}

/**
 * `school` : import fait par l'école elle-même. Ses places sont alors limitées, et elle ne peut pas
 * rattacher un compte existant : elle verrait les résultats d'une personne qui n'a rien accepté.
 */
export async function importStudents(organizationId, rows, { school = false } = {}) {
  const students = normalizeStudents(rows);
  const emails = students.filter((s) => !s.message).map((s) => s.email);
  const found = await db("org_find_accounts", { p_org: organizationId, p_emails: emails });
  const accounts = new Map(found.accounts.map((a) => [a.email, a]));
  const link = (student, userId, managed) => db(school ? "school_add_student" : "org_add_student", {
    p_org: organizationId, p_user: userId, p_email: student.email,
    p_first: student.firstName, p_last: student.lastName, p_group: student.group, p_managed: managed,
  });

  async function one({ message, ...student }) {
    if (message) return { ...student, status: "error", message };
    try {
      const existing = accounts.get(student.email);
      if (existing) {
        if (school && !existing.member) return { ...student, status: "error", message: "Un compte existe déjà avec cette adresse. Contactez Lernoviq pour le rattacher." };
        await link(student, existing.id, existing.managed);
        return { ...student, status: existing.member ? "already" : "linked" };
      }
      const created = await authAdmin("POST", "", {
        email: student.email,
        email_confirm: true,
        user_metadata: { first_name: student.firstName, last_name: student.lastName },
        app_metadata: { lernoviq_managed: true },
      });
      const id = created?.id ?? created?.user?.id;
      if (!id) throw fail("Réponse inattendue du service de comptes.", 502);
      let token;
      try {
        await link(student, id, true);
        token = (await createLinks(organizationId, [id])).get(id);
        if (!token) throw fail("Lien d'activation non créé : relancez l'import.", 500);
      } catch (error) {
        // Un compte sans rattachement ou sans lien serait inutilisable : on annule ce compte tout neuf.
        await authAdmin("DELETE", `/${id}`).catch(() => {});
        throw error;
      }
      return { ...student, status: "created", token };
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

export const date = (value, label, required = false) => {
  if (value === null || value === undefined || value === "") {
    if (required) throw fail(`${label} : date obligatoire.`);
    return null;
  }
  const valid = typeof value === "string" && /^(19|20)\d{2}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  if (!valid) throw fail(`${label} : date invalide.`);
  return value;
};
const longText = (value, max) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");

export function parseDetails(body) {
  const details = {
    name: orgName(body?.name),
    status: body?.status,
    contactName: text(body?.contactName, 120),
    contactEmail: text(body?.contactEmail, 255).toLowerCase(),
    contactPhone: text(body?.contactPhone, 40),
    address: longText(body?.address, 400),
    notes: longText(body?.notes, 4000),
    seats: body?.seats === null || body?.seats === undefined || body?.seats === "" ? null : Number(body.seats),
    startsOn: date(body?.startsOn, "Début du contrat"),
    endsOn: date(body?.endsOn, "Fin du contrat"),
  };
  if (!["trial", "active", "paused", "ended"].includes(details.status)) throw fail("Statut invalide.");
  if (details.contactEmail && !EMAIL.test(details.contactEmail)) throw fail("L'adresse e-mail du contact est invalide.");
  if (details.seats !== null && (!Number.isInteger(details.seats) || details.seats < 1 || details.seats > 100000)) throw fail("Le nombre de places doit être un entier positif.");
  if (details.startsOn && details.endsOn && details.endsOn < details.startsOn) throw fail("La fin du contrat doit être après son début.");
  return details;
}

export function parsePayment(body) {
  const payment = {
    label: text(body?.label, 160),
    reference: text(body?.reference, 60),
    amountCents: Number(body?.amountCents),
    dueOn: date(body?.dueOn, "Échéance", true),
    paidOn: date(body?.paidOn, "Date de paiement"),
    method: body?.method ?? "",
    note: longText(body?.note, 1000),
  };
  if (!payment.label) throw fail("Indiquez un intitulé.");
  if (!Number.isInteger(payment.amountCents) || payment.amountCents < 1 || payment.amountCents > 1e11) throw fail("Montant invalide.");
  if (!["", "transfer", "card", "check", "cash", "other"].includes(payment.method)) throw fail("Moyen de paiement invalide.");
  return payment;
}

/** Élève de l'organisation dont le compte est géré par l'administration (jamais un compte personnel). */
export async function managedStudent(organizationId, userId) {
  const student = (await db("org_students", { p_org: organizationId })).find((s) => s.id === userId);
  if (!student) throw fail("Élève introuvable dans cette organisation.", 404);
  if (!student.managed) throw fail("Cet élève a créé son compte lui-même : l'administration ne peut pas le modifier.", 403);
  return student;
}

export const MAX_BULK = 50;
const BULK = ["suspend", "resume", "group", "delete", "remove"];
/** Action sur plusieurs élèves. Renvoie le nombre d'élèves traités et ceux qui n'ont pas pu l'être. */
export async function bulkStudents(organizationId, body, { school = false } = {}) {
  if (!BULK.includes(body.operation)) throw fail("Action inconnue.");
  if (!Array.isArray(body.studentIds) || !body.studentIds.length || body.studentIds.length > MAX_BULK) throw fail(`Choisissez entre 1 et ${MAX_BULK} élèves à la fois.`);
  const ids = [...new Set(body.studentIds.map(uuid))];
  if (body.operation === "group") return { done: await db("org_students_group", { p_org: organizationId, p_users: ids, p_group: text(body.group, 80) }), failed: [] };
  if (body.operation !== "delete" && body.operation !== "remove") {
    const done = await db("org_students_suspend", { p_org: organizationId, p_users: ids, p_on: body.operation === "suspend" });
    if (!done) throw fail("Ces élèves gèrent eux-mêmes leur compte : vous pouvez seulement les retirer.", 403);
    return { done, failed: [] };
  }
  const members = new Map((await db("org_students", { p_org: organizationId })).map((s) => [s.id, s]));
  const failed = [];
  let done = 0, next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, async () => {
    while (next < ids.length) {
      const id = ids[next];
      next += 1;
      const student = members.get(id);
      try {
        if (!student) throw fail("Élève introuvable.");
        // Un compte personnel, ou suivi par une autre école, n'est jamais supprimé : il est seulement retiré.
        const own = body.operation === "delete" && student.managed && !(school && await db("student_shared", { p_org: organizationId, p_user: id }));
        if (own) await authAdmin("DELETE", `/${id}`);
        else await db("org_remove_student", { p_org: organizationId, p_user: id });
        done += 1;
      } catch (error) {
        failed.push({ email: student?.email ?? "", message: error?.expose ? error.message : "Erreur du serveur." });
      }
    }
  }));
  return { done, failed };
}

const managerLink = async (organizationId, userId) => {
  const token = randomBytes(32).toString("base64url");
  await db("org_manager_link", { p_org: organizationId, p_user: userId, p_hash: tokenHash(token), p_days: LINK_DAYS });
  return token;
};
/** Ajoute un responsable. Un compte neuf reçoit un lien pour choisir son mot de passe ; un compte existant est seulement rattaché. */
export async function addManager(organizationId, body) {
  const email = text(body.email, 255).toLowerCase(), name = text(body.name, 120);
  if (!EMAIL.test(email)) throw fail("Adresse e-mail invalide.");
  const { accounts: [existing] } = await db("org_find_accounts", { p_org: organizationId, p_emails: [email] });
  const add = (id) => db("org_manager_add", { p_org: organizationId, p_user: id, p_email: email, p_name: name });
  if (existing) {
    await add(existing.id);
    return { managerId: existing.id };
  }
  const created = await authAdmin("POST", "", { email, email_confirm: true, app_metadata: { lernoviq_invited: true } });
  const id = created?.id ?? created?.user?.id;
  if (!id) throw fail("Réponse inattendue du service de comptes.", 502);
  try {
    await add(id);
    return { managerId: id, token: await managerLink(organizationId, id) };
  } catch (error) {
    await authAdmin("DELETE", `/${id}`).catch(() => {});
    throw error;
  }
}
export const renewManagerLink = async (organizationId, managerId) => ({ token: await managerLink(organizationId, uuid(managerId)) });

export const usageOf = async (organizationId) => db("org_usage", { p_org: organizationId, p_default_cents: (await getLimits()).defaultCents, p_rate: eurPerUsd() });

/** Vue d'ensemble de l'administration : organisations, consommation, contrats, paiements et demandes en attente. */
async function overview() {
  const [organizations, usage, payments, requests, limits, settings] = [await db("org_list", {}), await usageOf(null), await db("payments_all", {}), await db("quote_request_list", {}), await describeLimits(), await readSettings()];
  const byId = new Map(usage.map(({ id, students: _s, ...u }) => [id, u]));
  return {
    organizations: organizations.map((o) => ({ ...o, usage: byId.get(o.id) })), payments,
    requests: requests.filter((r) => !r.claimedAt && !r.quoteId && ["new", "in_progress"].includes(r.status)).length,
    waiting: requests.filter((r) => !r.claimedAt && r.quoteStatus === "sent" && ["new", "in_progress"].includes(r.status)).length,
    siteSpentCents: limits.siteSpentCents, siteEffectiveCents: limits.siteEffectiveCents,
    // Sans coordonnées bancaires, les écoles ne savent pas où virer.
    bankMissing: !settings.companies[0]?.bank,
  };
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
    if (action === "overview") return json(res, 200, await overview());
    const id = uuid(body.organizationId);
    if (action === "org-manager-add") {
      const added = await addManager(id, body);
      await audit("org.manager_add", added.managerId, { organisation: id, invite: Boolean(added.token) });
      return json(res, 200, added);
    }
    if (action === "org-manager-link") {
      const link = await renewManagerLink(id, body.managerId);
      await audit("org.manager_link", body.managerId, { organisation: id });
      return json(res, 200, link);
    }
    if (action === "org-students-bulk") {
      const result = await bulkStudents(id, body);
      await audit("org.students_bulk", id, { action: body.operation, eleves: result.done, erreurs: result.failed.length });
      return json(res, 200, result);
    }
    if (action === "org-bill") {
      const { created } = await db("org_bill", { p_org: id });
      await audit("org.bill", id, { paiements: created });
      return json(res, 200, { created });
    }
    if (action === "org-payment-mark") {
      const paidOn = date(body.paidOn, "Date de paiement");
      const paid = await db("org_payment_mark", { p_org: id, p_id: uuid(body.paymentId), p_on: paidOn });
      await audit("org.payment_mark", paid.label, { organisation: id, montant: paid.amountCents / 100, recu_le: paidOn });
      return json(res, 200, { ok: true });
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
    if (action === "org-update") {
      const details = parseDetails(body);
      await db("org_update", { p_id: id, p_details: details });
      await audit("org.update", details.name, { status: details.status });
      return json(res, 200, { ok: true });
    }
    if (action === "org-access") {
      if (typeof body.open !== "boolean") throw fail("Choix invalide.");
      const { name } = await db("org_set_status", { p_id: id, p_status: body.open ? "active" : "paused" });
      await audit("org.access", name, { ouvert: body.open });
      return json(res, 200, { ok: true });
    }
    if (action === "org-managers") return json(res, 200, { managers: await db("org_managers", { p_org: id }) });
    if (action === "org-manager-remove") {
      const managerId = uuid(body.managerId);
      await db("org_manager_remove", { p_org: id, p_user: managerId });
      await audit("org.manager_remove", managerId, { organisation: id });
      return json(res, 200, { ok: true });
    }
    if (action === "org-payments") return json(res, 200, { payments: await db("org_payments", { p_org: id }) });
    if (action === "org-payment-save") {
      const payment = parsePayment(body.payment);
      const paymentId = body.paymentId ? uuid(body.paymentId) : null;
      await db("org_payment_save", { p_org: id, p_id: paymentId, p_payment: payment, p_actor: user.username });
      await audit("org.payment_save", payment.label, { organisation: id, montant: payment.amountCents / 100, echeance: payment.dueOn, paye_le: payment.paidOn, nouveau: !paymentId });
      return json(res, 200, { ok: true });
    }
    if (action === "org-payment-delete") {
      const removed = await db("org_payment_delete", { p_org: id, p_id: uuid(body.paymentId) });
      await audit("org.payment_delete", removed.label, { organisation: id });
      return json(res, 200, { ok: true });
    }
    if (action === "org-student-links") {
      if (!Array.isArray(body.studentIds) || !body.studentIds.length || body.studentIds.length > MAX_LINKS) throw fail(`Demandez entre 1 et ${MAX_LINKS} liens à la fois.`);
      const links = await createLinks(id, [...new Set(body.studentIds.map(uuid))]);
      if (!links.size) throw fail("Aucun lien créé : ces élèves gèrent eux-mêmes leur compte.", 403);
      await audit("org.student_links", id, { liens: links.size });
      return json(res, 200, { links: [...links].map(([studentId, token]) => ({ studentId, token })) });
    }
    // Le journal est inaltérable : on y note l'identifiant de l'élève, jamais son nom ni son adresse.
    const studentId = uuid(body.studentId);
    if (action === "org-student-update") {
      await db("org_update_student", { p_org: id, p_user: studentId, p_first: text(body.firstName, 80), p_last: text(body.lastName, 80), p_group: text(body.group, 80) });
      await audit("org.student_update", studentId);
      return json(res, 200, { ok: true });
    }
    if (action === "org-student-delete") {
      await managedStudent(id, studentId);
      await authAdmin("DELETE", `/${studentId}`);
      await audit("org.student_delete", studentId);
      return json(res, 200, { ok: true });
    }
    await db("org_remove_student", { p_org: id, p_user: studentId });
    await audit("org.student_remove", studentId);
    return json(res, 200, { ok: true });
  } catch (error) {
    if (error?.expose) return json(res, error.status, { error: error.message });
    return json(res, error?.status ?? 400, { error: error instanceof BankError ? error.message : "Requête invalide." });
  }
}
