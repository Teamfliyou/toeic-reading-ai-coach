// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { handleQuoteRequest } from "../server/quote-requests.mjs";

export default async function handler(req, res) {
  return handleQuoteRequest(req, res);
}
