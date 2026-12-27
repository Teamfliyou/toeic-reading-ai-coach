// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Espace école : POST /api/school?action=… avec le jeton Supabase du responsable.
//
// Le responsable ne voit que ses écoles et n'agit que sur leurs élèves, dans la limite des places
// du devis. L'administration peut couper l'accès à tout moment (Organisations > Couper l'accès).
import "dotenv/config";
import { currentAiUser } from "./auth.mjs";
import { recordAudit } from "./audit.mjs";
import { addManager, authAdmin, bulkStudents, createLinks, date, db, fail, importStudents, managedStudent, MAX_LINKS, renewManagerLink, text, usageOf, uuid } from "./organizations.mjs";
import { readPricing } from "./pricing.mjs";
import { readSettings, SCHEDULES } from "./quotes.mjs";
import { checkRateLimit } from "./rate-limit.mjs";
import { autoAccept, parsePublic, readJson, sameOrigin, send, trackState } from "./quote-requests.mjs";

const share = (u) => (u.maxCents > 0 ? Math.min(100, Math.round((u.spentCents / u.maxCents) * 100)) : 0);
/** Consommation en pourcentage : l'école ne voit jamais le budget IA en euros. */
const publicUsage = (u) => ({ requests: u.requests, answers: u.answers, share: share(u) });

async function overview(id) {
  const [[usage], payments, requests, contract, pricing, { companies }] = [await usageOf(id), await db("org_payments", { p_org: id }), await db("org_quote_requests", { p_org: id }), await db("org_contract", { p_org: id }), await readPricing(), await readSettings()];
  // Coordonnées du moment plutôt que celles figées dans le devis, qui ont pu être complétées depuis.
  const signed = contract.quote?.company;
  const company = companies.find((c) => c.name === signed?.name) ?? companies[0];
  return {
    pay: { bank: company?.bank || signed?.bank || "", email: company?.email || signed?.email || "" },
    usage: { ...publicUsage(usage), activeStudents: usage.activeStudents },
    students: usage.students.map((s) => ({ id: s.id, ...publicUsage(s) })),
    // Les notes de l'administration restent internes.
    payments: payments.map(({ note: _n, ...p }) => p),
    requests: requests.map(({ status, expired, claimed, ...r }) => ({ ...r, state: status === "closed" ? "cancelled" : trackState({ status, expired, claimed, quote: r.quote }) })),
    extend: extension(contract),
    instant: pricing.autoAccept !== "none" && !contract.late,
  };
}

/** Conditions d'un ajout de places : prix et remise du contrat, pour les mois restants. `null` si c'est impossible. */
function extension(contract) {
  const { quote, seats, endsOn, today } = contract;
  if (!quote || seats === null || !endsOn || endsOn <= today) return null;
  const months = Math.min(60, Math.max(1, Math.round((Date.parse(endsOn) - Date.parse(today)) / 86_400_000 / 30.44)));
  return { months, unitCents: quote.limitCents + quote.feeCents, discountPct: quote.discountPct ?? 0, vatPct: quote.vatPct, endsOn };
}

/** Demande de renouvellement ou de places, au tarif du site ou du contrat. Jamais un prix envoyé par le navigateur. */
async function requestQuote(id, body, user, managerName) {
  const contract = await db("org_contract", { p_org: id });
  const pricing = await readPricing();
  let data;
  if (body.purpose === "seats") {
    const offer = extension(contract);
    if (!offer) throw fail("Votre contrat ne permet pas d'ajouter des places : demandez un nouveau devis.");
    const students = Number(body.students);
    if (!Number.isInteger(students) || students < 1 || students > 100_000) throw fail("Indiquez le nombre de places à ajouter.");
    data = { client: contract.name, contact: managerName, email: user.email, phone: contract.phone, students, months: offer.months, priceCents: offer.unitCents, discountPct: offer.discountPct,
      message: text(body.message, 2000), kind: "", schedule: SCHEDULES.includes(body.schedule) ? body.schedule : "once" };
  } else if (body.purpose === "renew") {
    try {
      const { pricing: _p, ...parsed } = await parsePublic({ ...body, client: contract.name, contact: managerName || user.email, email: user.email, phone: contract.phone, kind: "" });
      data = parsed;
    } catch (error) {
      throw error?.status >= 500 ? error : fail(error.message);
    }
  } else throw fail("Demande inconnue.");
  const { id: requestId } = await db("org_quote_request", { p_org: id, p_data: data, p_purpose: body.purpose });
  return { requestId, answered: await autoAccept(requestId, data, pricing.autoAccept !== "none" && !contract.late) };
}

export async function handleSchool(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Méthode non autorisée." });
  if (!sameOrigin(req)) return send(res, 403, { error: "Origine non autorisée." });
  const action = new URL(req.url || "/", "http://localhost").searchParams.get("action") || "context";
  try {
    const user = await currentAiUser(req);
    if (!user) return send(res, 401, { error: "Connectez-vous pour ouvrir votre espace." });
    const gate = checkRateLimit(`school:${user.id}`, { limit: 600, windowMs: 600_000 });
    if (!gate.ok) return send(res, 429, { error: "Trop de demandes. Réessayez dans quelques minutes." });
    const context = await db("school_context", { p_user: user.id });
    if (action === "context") return send(res, 200, context);

    const body = await readJson(req, 64 * 1024).catch(() => { throw fail("Requête invalide."); });
    const id = uuid(body?.organizationId);
    const school = context.schools.find((s) => s.id === id);
    if (!school) throw fail("Vous ne gérez pas cet établissement.", 403);
    if (!school.open) throw fail("L'accès de votre établissement est suspendu. Contactez Lernoviq.", 403);
    const audit = (name, target, details) => recordAudit({ actor: { id: user.id, username: `école : ${school.name}`.slice(0, 80) }, action: name, target, details, req });

    if (action === "overview") return send(res, 200, await overview(id));
    if (action === "org-managers") return send(res, 200, { managers: (await db("org_managers", { p_org: id })).map((m) => ({ ...m, self: m.id === user.id })) });
    if (action === "org-manager-add") {
      const added = await addManager(id, body);
      await audit("school.manager_add", added.managerId, { invite: Boolean(added.token) });
      return send(res, 200, added);
    }
    if (action === "org-manager-link") {
      const link = await renewManagerLink(id, body.managerId);
      await audit("school.manager_link", body.managerId);
      return send(res, 200, link);
    }
    if (action === "org-manager-remove") {
      const managerId = uuid(body.managerId);
      // Il reste donc toujours au moins une personne pour gérer l'école.
      if (managerId === user.id) throw fail("Vous ne pouvez pas vous retirer vous-même : demandez-le à un autre responsable.", 409);
      await db("org_manager_remove", { p_org: id, p_user: managerId });
      await audit("school.manager_remove", managerId);
      return send(res, 200, { ok: true });
    }
    if (action === "org-students-bulk") {
      const result = await bulkStudents(id, body, { school: true });
      await audit("school.students_bulk", id, { action: body.operation, eleves: result.done, erreurs: result.failed.length });
      return send(res, 200, result);
    }
    if (action === "payment-declare") {
      const on = date(body.on, "Date du paiement");
      if (on && !["transfer", "card", "check", "cash", "other"].includes(body.method)) throw fail("Choisissez un moyen de paiement.");
      const { label } = await db("org_payment_declare", { p_org: id, p_id: uuid(body.paymentId), p_on: on, p_method: on ? body.method : "" });
      await audit("school.payment_declare", label, { le: on });
      return send(res, 200, { ok: true });
    }
    if (action === "quote-request") {
      const manager = (await db("org_managers", { p_org: id })).find((m) => m.id === user.id);
      const saved = await requestQuote(id, body, user, manager?.name ?? "");
      await audit("school.quote_request", saved.requestId, { type: body.purpose, reponse_immediate: saved.answered });
      return send(res, 201, saved);
    }
    if (action === "quote-accept") {
      if (body.agree !== true) throw fail("Cochez la case pour accepter le devis.");
      const { number } = await db("org_quote_accept", { p_org: id, p_request: uuid(body.requestId) });
      await audit("school.quote_accept", number);
      return send(res, 200, { number });
    }
    if (action === "quote-cancel") {
      await db("org_quote_cancel", { p_org: id, p_request: uuid(body.requestId) });
      await audit("school.quote_cancel", body.requestId);
      return send(res, 200, { ok: true });
    }
    if (action === "org-students") return send(res, 200, { students: await db("org_students", { p_org: id }) });
    if (action === "org-import") {
      const { results } = await importStudents(id, body.students, { school: true });
      await audit("school.import", school.name, { crees: results.filter((r) => r.status === "created").length, erreurs: results.filter((r) => r.status === "error").length });
      return send(res, 200, { results });
    }
    if (action === "org-student-links") {
      if (!Array.isArray(body.studentIds) || !body.studentIds.length || body.studentIds.length > MAX_LINKS) throw fail(`Demandez entre 1 et ${MAX_LINKS} liens à la fois.`);
      const links = await createLinks(id, [...new Set(body.studentIds.map(uuid))]);
      if (!links.size) throw fail("Aucun lien créé : ces élèves gèrent eux-mêmes leur compte.", 403);
      await audit("school.student_links", id, { liens: links.size });
      return send(res, 200, { links: [...links].map(([studentId, token]) => ({ studentId, token })) });
    }
    if (!["org-student-update", "org-student-remove", "org-student-delete"].includes(action)) throw fail("Action inconnue.", 404);
    const studentId = uuid(body.studentId);
    if (action === "org-student-update") {
      await db("org_update_student", { p_org: id, p_user: studentId, p_first: text(body.firstName, 80), p_last: text(body.lastName, 80), p_group: text(body.group, 80) });
      await audit("school.student_update", studentId);
    } else if (action === "org-student-remove") {
      await db("org_remove_student", { p_org: id, p_user: studentId });
      await audit("school.student_remove", studentId);
    } else {
      await managedStudent(id, studentId);
      if (await db("student_shared", { p_org: id, p_user: studentId })) throw fail("Cet élève est aussi inscrit dans un autre établissement : retirez-le au lieu de supprimer son compte.", 409);
      await authAdmin("DELETE", `/${studentId}`);
      await audit("school.student_delete", studentId);
    }
    return send(res, 200, { ok: true });
  } catch (error) {
    return send(res, error?.expose ? error.status : 503, { error: error?.expose ? error.message : "Service indisponible pour le moment. Réessayez dans un instant." });
  }
}
