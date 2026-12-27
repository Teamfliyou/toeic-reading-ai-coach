// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Devis en libre-service, sans compte : /api/quote-request
//
// GET                         → tarifs du site, pour la simulation
// POST                        → envoie une demande et renvoie son lien de suivi (une seule fois)
// POST ?action=track          → état de la demande
// POST ?action=decline        → l'école refuse la proposition
// POST ?action=access         → l'école valide le devis ; son espace et son responsable sont créés
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { tokenHash } from "./activation.mjs";
import { recordAudit } from "./audit.mjs";
import { bearerToken, verifyToken } from "./auth.mjs";
import { rpc } from "./bank/db.mjs";
import { authAdmin } from "./organizations.mjs";
import { publicPricing, readPricing } from "./pricing.mjs";
import { acceptRequest, parseQuoteRequest, readSettings } from "./quotes.mjs";
import { checkRateLimit, clientIp } from "./rate-limit.mjs";
import { reporterHash } from "./report.mjs";

const RATE = "Trop de demandes envoyées. Réessayez plus tard.";
const DOWN = "Service indisponible pour le moment. Réessayez dans un instant.";
const BAD_LINK = "Ce lien n'est pas valable. Vérifiez qu'il est complet.";
export const newToken = () => randomBytes(32).toString("base64url");

export function send(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

export function sameOrigin(req) {
  try {
    return new URL(req.headers.origin).host === (req.headers["x-forwarded-host"] || req.headers.host);
  } catch {
    return false;
  }
}

export async function readJson(req, max = 16 * 1024) {
  if (req.body && typeof req.body === "object") return req.body;
  let data = typeof req.body === "string" ? req.body : "";
  if (!data) for await (const chunk of req) {
    data += chunk;
    if (data.length > max) break;
  }
  if (data.length > max) throw new Error("trop volumineux");
  return JSON.parse(data || "{}");
}

/** Demande complète : prix et durée doivent faire partie de ceux que le site propose. */
export async function parsePublic(body) {
  const data = parseQuoteRequest(body);
  if (!data.contact) throw new Error("Indiquez votre prénom et votre nom.");
  if (!data.email) throw new Error("Indiquez votre adresse e-mail.");
  if (!data.students) throw new Error("Indiquez le nombre d'élèves.");
  const pricing = await readPricing();
  const commitment = pricing.commitments.find((c) => c.months === data.months);
  if (!commitment) throw new Error("Choisissez une durée d'engagement proposée.");
  if (data.priceCents === null || data.priceCents % 100 || data.priceCents < pricing.minCents || data.priceCents > pricing.maxCents) throw new Error("Choisissez un prix par élève proposé.");
  return { ...data, discountPct: commitment.pct, pricing };
}

/** Étape de la demande, telle que la page de suivi l'affiche. */
export function trackState(r) {
  if (r.claimed) return "open";
  if (["refused", "closed"].includes(r.status)) return "refused";
  if (!r.quote) return "pending";
  if (r.quote.status === "refused") return "declined";
  return r.expired ? "expired" : "proposal";
}

/** Réponse immédiate, si elle est activée. Un besoin particulier est toujours lu par une personne. */
export async function autoAccept(requestId, { message }, enabled) {
  if (!enabled || message) return false;
  try {
    await acceptRequest(requestId, { actor: "automatique" });
    return true;
  } catch (error) {
    // La demande est enregistrée : elle attend simplement l'administration.
    console.warn(`Devis automatique impossible : ${error.message}`);
    return false;
  }
}

async function create(req, res, body, ip) {
  // Champ invisible pour une personne : seul un robot le remplit.
  if (body?.website) return send(res, 201, { ok: true });
  let data;
  try {
    data = await parsePublic(body);
  } catch (error) {
    return error?.status >= 500 ? send(res, 503, { error: DOWN }) : send(res, 400, { error: error.message });
  }
  const token = newToken();
  const { pricing, ...request } = data;
  const saved = await rpc("quote_request_add", { p_data: { ...request, trackHash: tokenHash(token) }, p_source: "site", p_hash: reporterHash(ip) });
  if (!saved?.ok) return send(res, 429, { error: RATE });
  await autoAccept(saved.id, request, pricing.autoAccept === "all");
  return send(res, 201, { ok: true, token });
}

async function access(req, res, body, p_hash, request) {
  if (trackState(request) !== "proposal") return send(res, 409, { error: "Cette proposition n'est plus disponible." });
  if (body.agree !== true) return send(res, 400, { error: "Cochez la case pour accepter le devis." });
  const bearer = bearerToken(req);
  let user = null, created = false;
  if (bearer) {
    user = await verifyToken(bearer);
    if (!user) return send(res, 401, { error: "Votre session a expiré. Reconnectez-vous." });
  } else if (request.hasAccount) {
    return send(res, 409, { error: "Un compte existe déjà avec cette adresse : connectez-vous avec son mot de passe." });
  } else {
    const { password } = body;
    if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72) return send(res, 400, { error: "Le mot de passe doit contenir entre 8 et 72 caractères." });
    const account = await authAdmin("POST", "", { email: request.email, password, email_confirm: true });
    user = { id: account?.id ?? account?.user?.id, email: request.email };
    if (!user.id) return send(res, 503, { error: DOWN });
    created = true;
  }
  let opened;
  try {
    opened = await rpc("quote_request_claim", { p_hash, p_user: user.id, p_email: user.email ?? request.email });
  } catch (error) {
    // Le compte tout neuf ne sert à rien sans son espace : l'école doit pouvoir recommencer.
    if (created) await authAdmin("DELETE", `/${user.id}`).catch(() => {});
    throw error;
  }
  await recordAudit({ actor: { id: user.id, username: `école : ${opened.name}`.slice(0, 80) }, action: "school.open", target: opened.number, req });
  return send(res, 200, { ok: true, email: user.email ?? request.email });
}

export async function handleQuoteRequest(req, res) {
  if (!["GET", "POST"].includes(req.method)) return send(res, 405, { error: "Méthode non autorisée." });
  try {
    if (req.method === "GET") return send(res, 200, await publicPricing(await readSettings()));
    if (!sameOrigin(req)) return send(res, 403, { error: "Origine non autorisée." });
    const action = new URL(req.url || "/", "http://localhost").searchParams.get("action") || "create";
    const ip = clientIp(req);
    const gate = checkRateLimit(`quote-request:${action === "create"}:${ip}`, { limit: action === "create" ? 20 : 200, windowMs: 3_600_000 });
    if (!gate.ok) {
      res.setHeader("Retry-After", String(gate.retryAfterSec));
      return send(res, 429, { error: RATE });
    }
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: "Requête invalide." }); }
    if (action === "create") return await create(req, res, body, ip);

    if (typeof body?.token !== "string" || !/^[\w-]{43}$/.test(body.token)) return send(res, 404, { error: BAD_LINK });
    const p_hash = tokenHash(body.token);
    const request = await rpc("quote_request_track", { p_hash });
    if (!request) return send(res, 404, { error: BAD_LINK });
    if (action === "track") {
      const { status: _s, expired: _e, claimed: _c, ...view } = request;
      return send(res, 200, { ...view, state: trackState(request) });
    }
    if (action === "decline") {
      await rpc("quote_request_decline", { p_hash });
      return send(res, 200, { ok: true });
    }
    if (action === "access") return await access(req, res, body, p_hash, request);
    return send(res, 404, { error: "Action inconnue." });
  } catch (error) {
    const known = error?.expose && error.status < 500;
    return send(res, known ? error.status : 503, { error: known ? error.message : DOWN });
  }
}
