import { handleHealth } from "../server/explain.mjs";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  return handleHealth(req, res);
}
