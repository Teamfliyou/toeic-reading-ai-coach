// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { handleActivate } from "../server/activation.mjs";

export default async function handler(req, res) {
  return handleActivate(req, res);
}
