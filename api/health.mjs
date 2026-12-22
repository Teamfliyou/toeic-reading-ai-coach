// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { handleHealth } from "../server/explain.mjs";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  return handleHealth(req, res);
}
