// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Validation de la réponse JSON du professeur IA pour un cours dédié.
// Même principe que explanation-schema.mjs : jamais de JSON.parse brut, textes bornés.

import { z } from "zod";
import { extractJsonText } from "./explanation-schema.mjs";

const text = (max) => z.string().trim().min(1).transform((value) => value.slice(0, max));

const ruleSchema = z.object({
  title: text(160),
  explanation: text(900),
  example: z.string().trim().transform((v) => v.slice(0, 400)).catch(""),
});

const exerciseSchema = z
  .object({
    question: text(500),
    options: z.object({ A: text(200), B: text(200), C: text(200), D: text(200) }),
    answer: z.string().trim().toUpperCase().pipe(z.enum(["A", "B", "C", "D"])),
    why: z.string().trim().transform((v) => v.slice(0, 600)).catch(""),
  });

export const courseSchema = z.object({
  title: text(160),
  diagnostic: text(1200),
  rules: z.array(ruleSchema).min(1).max(6),
  traps: z.array(text(300)).max(6).catch([]),
  method: z.string().trim().transform((v) => v.slice(0, 700)).catch(""),
  exercises: z.array(z.unknown()).max(8).transform((list) => list.map((item) => exerciseSchema.safeParse(item)).filter((r) => r.success).map((r) => r.data)),
  goal: z.string().trim().transform((v) => v.slice(0, 300)).catch(""),
});

/** @returns {{ok:true, course:object}|{ok:false, reason:string}} */
export function parseCourse(raw) {
  const jsonText = extractJsonText(raw);
  if (jsonText === null) return { ok: false, reason: String(raw ?? "").trim() ? "truncated" : "empty" };
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    return { ok: false, reason: "json" };
  }
  const parsed = courseSchema.safeParse(data);
  if (!parsed.success || parsed.data.exercises.length < 2) return { ok: false, reason: "schema" };
  return { ok: true, course: parsed.data };
}
