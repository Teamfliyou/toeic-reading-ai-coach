// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { handleExplain, handleHealth } from "./server/explain.mjs";
import { handleAdmin } from "./server/admin.mjs";
import { handleCoach } from "./server/coach.mjs";
import { handleCourse } from "./server/course.mjs";
import { handleReport } from "./server/report.mjs";
import { handleActivate } from "./server/activation.mjs";
import { handleSchool } from "./server/school.mjs";
import { handleQuoteRequest } from "./server/quote-requests.mjs";
import cron from "./api/cron.mjs";
import { securityHeaders } from "./server/security-headers.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();

// Derrière un reverse proxy, définir TRUST_PROXY=true pour lire l'IP réelle du client.
app.disable("x-powered-by");
app.use(securityHeaders);

app.get("/api/health", handleHealth);
app.all("/api/admin", handleAdmin);
app.post("/api/explain", handleExplain);
app.post("/api/coach", handleCoach);
app.post("/api/course", handleCourse);
app.post("/api/report", handleReport);
app.post("/api/activate", handleActivate);
app.all("/api/quote-request", handleQuoteRequest);
app.post("/api/school", handleSchool);
app.all("/api/cron", cron);

const distDir = join(__dirname, "dist");
app.use(
  express.static(distDir, {
    // Le service worker doit toujours être revalidé pour que les mises à jour arrivent.
    setHeaders(res, filePath) {
      if (filePath.endsWith("sw.js")) res.setHeader("Cache-Control", "no-cache");
    },
  })
);
app.get("*", (_req, res) => res.sendFile(join(distDir, "index.html")));

if (!process.env.AI_USD_EUR_RATE) {
  console.warn("AI_USD_EUR_RATE non défini : taux USD→EUR fixe de 0,93 utilisé pour le budget. Pensez à le mettre à jour.");
}

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`TOEIC Reading AI Coach : http://localhost:${port}`);
});
