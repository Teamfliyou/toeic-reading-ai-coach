// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Demande de devis envoyée depuis le site, sans compte : POST /api/quote-request
import "dotenv/config";
import { rpc } from "./bank/db.mjs";
import { parseQuoteRequest } from "./quotes.mjs";
import { checkRateLimit, clientIp } from "./rate-limit.mjs";
import { reporterHash } from "./report.mjs";

const MAX_BODY = 16 * 1024;
const RATE = "Trop de demandes envoyées. Réessayez plus tard.";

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

export async function handleQuoteRequest(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "Méthode non autorisée." });
  if (!sameOrigin(req)) return send(res, 403, { error: "Origine non autorisée." });
  const ip = clientIp(req);
  const gate = checkRateLimit(`quote-request:${ip}`, { limit: 20, windowMs: 3_600_000 });
  if (!gate.ok) {
    res.setHeader("Retry-After", String(gate.retryAfterSec));
    return send(res, 429, { error: RATE });
  }
  let body;
  try { body = await readJson(req); } catch { return send(res, 400, { error: "Requête invalide." }); }
  // Champ invisible pour une personne : seul un robot le remplit.
  if (body?.website) return send(res, 201, { ok: true });
  let data;
  try {
    data = parseQuoteRequest(body);
    if (!data.email) throw new Error("Indiquez votre adresse e-mail pour recevoir le devis.");
    if (!data.students) throw new Error("Indiquez le nombre d'élèves.");
  } catch (error) {
    return send(res, 400, { error: error.message });
  }
  try {
    const saved = await rpc("quote_request_add", { p_data: data, p_source: "site", p_hash: reporterHash(ip) });
    return saved?.ok ? send(res, 201, { ok: true }) : send(res, 429, { error: RATE });
  } catch {
    return send(res, 503, { error: "Votre demande n'a pas pu être envoyée. Réessayez dans un instant." });
  }
}
