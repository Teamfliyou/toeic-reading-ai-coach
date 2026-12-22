// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { handleSchool } from "../server/school.mjs";

export default async function handler(req, res) {
  return handleSchool(req, res);
}
