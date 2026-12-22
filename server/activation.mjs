// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Activation d'un compte élève : le porteur du lien personnel choisit son mot de passe.
//
// POST /api/activate { token }            → adresse et prénom du compte à activer
// POST /api/activate { token, password }  → enregistre le mot de passe (lien à usage unique)
import "dotenv/config";
import { createHash } from "node:crypto";
import { rpc } from "./bank/db.mjs";
import { checkRateLimit, clientIp } from "./rate-limit.mjs";
import { authAdmin } from "./organizations.mjs";

const MAX_BODY = 2048;
const EXPIRED = "Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau à votre établissement.";

export const tokenHash = (token) => createHash("sha256").update(token).digest("hex");

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function sameOrigin(req) {
  try {
    return new URL(req.headers.origin).host === (req.headers["x-forwarded-host"] || req.headers.host);
  } catch {
    return false;
  }
}

async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let data = typeof req.body === "string" ? req.body : "";
  if (!data) for await (const chunk of req) {
    data += chunk;
    if (data.length > MAX_BODY) break;
  }
  if (data.length > MAX_BODY) throw new Error("trop volumineux");
  return JSON.parse(data || "{}");
}

export async function handleActivate(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Méthode non autorisée." });
  if (!sameOrigin(req)) return send(res, 403, { error: "Origine non autorisée." });
  // Large : toute une classe peut activer ses comptes derrière la même adresse IP.
  const gate = checkRateLimit(`activate:${clientIp(req)}`, { limit: 600, windowMs: 600_000 });
  if (!gate.ok) {
    res.setHeader("Retry-After", String(gate.retryAfterSec));
    return send(res, 429, { error: "Trop de tentatives. Réessayez dans quelques minutes." });
  }
  let body;
  try { body = await readJson(req); } catch { return send(res, 400, { error: "Requête invalide." }); }
  const { token, password } = body ?? {};
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token)) return send(res, 410, { error: EXPIRED });
  const p_hash = tokenHash(token);
  try {
    if (password === undefined) {
      const account = await rpc("activation_check", { p_hash });
      return account ? send(res, 200, account) : send(res, 410, { error: EXPIRED });
    }
    if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72) {
      return send(res, 400, { error: "Le mot de passe doit contenir entre 8 et 72 caractères." });
    }
    const claimed = await rpc("activation_claim", { p_hash });
    if (!claimed) return send(res, 410, { error: EXPIRED });
    try {
      await authAdmin("PUT", `/${claimed.userId}`, { password });
    } catch (error) {
      // Mot de passe refusé ou service en panne : le lien doit rester utilisable.
      await rpc("activation_release", { p_hash }).catch(() => {});
      throw error;
    }
    return send(res, 200, { email: claimed.email });
  } catch (error) {
    const known = error?.expose && error.status < 500 && error.status !== 429;
    return send(res, known ? error.status : 503, { error: known ? error.message : "Service indisponible pour le moment. Réessayez dans un instant." });
  }
}
