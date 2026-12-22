// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { handleCourse } from "../server/course.mjs";

// Même enveloppe de protection que /api/explain (voir handleAiEndpoint).
export default async function handler(req, res) {
  return handleCourse(req, res);
}
