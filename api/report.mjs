// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { handleReport } from "../server/report.mjs";

export default async function handler(req, res) {
  return handleReport(req, res);
}
