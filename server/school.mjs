// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Espace école : POST /api/school?action=… avec le jeton Supabase du responsable.
//
// Le responsable ne voit que ses écoles et n'agit que sur leurs élèves, dans la limite des places
// du devis. L'administration peut couper l'accès à tout moment (Organisations > Couper l'accès).
import "dotenv/config";
import { currentAiUser } from "./auth.mjs";
import { recordAudit } from "./audit.mjs";
import { authAdmin, createLinks, db, fail, importStudents, managedStudent, MAX_LINKS, text, uuid } from "./organizations.mjs";
import { checkRateLimit } from "./rate-limit.mjs";
import { readJson, sameOrigin, send } from "./quote-requests.mjs";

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
