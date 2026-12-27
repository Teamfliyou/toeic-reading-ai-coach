// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Regroupe les migrations à exécuter en production dans un seul fichier à coller
// dans l'éditeur SQL de Supabase. Chaque migration est idempotente.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const FILES = [
  "ai_explanations.sql", "ai_hardening.sql", "user_data.sql", "user_vocab.sql", "user_goals.sql",
  "question_reports.sql", "admin_audit.sql", "listening_bank.sql", "listening_seed.sql",
  "app_settings.sql", "organizations.sql", "limits_quotes.sql", "quote_requests.sql", "school_access.sql", "school_management.sql",
];
const read = (name) => readFileSync(new URL(`../supabase/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

export function buildProductionSql() {
  return [
    "-- Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.",
    "-- FICHIER GÉNÉRÉ par scripts/build-production-sql.mjs : ne pas modifier à la main.",
    "-- À coller en entier dans Supabase > SQL Editor > Run. Peut être relancé sans risque.",
    ...FILES.map((name) => `\n-- ===== ${name} =====\n${read(name).trim()}`),
    "\n-- L'API prend en compte les nouvelles tables immédiatement.\nnotify pgrst, 'reload schema';\n",
  ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  writeFileSync(new URL("../supabase/production_a_executer.sql", import.meta.url), buildProductionSql());
  console.log("supabase/production_a_executer.sql généré.");
}
