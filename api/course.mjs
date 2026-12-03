import { handleCourse } from "../server/course.mjs";

// Même enveloppe de protection que /api/explain (voir handleAiEndpoint).
export default async function handler(req, res) {
  return handleCourse(req, res);
}
