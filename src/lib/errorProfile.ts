// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Analyse des erreurs de l'élève : regroupement par type de piège, détection des
// erreurs récurrentes et choix des réponses fausses à confier au professeur IA.
// Logique pure (aucun accès au stockage) pour rester testable.

import type { Attempt } from "./attempts.ts";

export interface MistakeRef {
  questionId: string;
  selectedKey: string;
  part: number;
  at: string;
}

export interface ErrorTheme {
  category: string;
  wrong: number;
  total: number;
  /** Pourcentage d'erreurs sur la période (0–100). */
  errorRate: number;
  lastWrongAt: string;
  /** Erreurs assez fréquentes pour mériter un cours dédié. */
  recurring: boolean;
  /** Réponses fausses distinctes à analyser (récentes et non corrigées d'abord). */
  mistakes: MistakeRef[];
}

export interface ErrorProfileOptions {
  now?: Date;
  /** Fenêtre d'analyse en jours. */
  windowDays?: number;
  /** Nombre minimal d'erreurs dans une catégorie pour parler de récurrence. */
  minWrong?: number;
  /** Taux d'erreur minimal (%) pour parler de récurrence. */
  minErrorRate?: number;
  maxMistakes?: number;
}

export const DEFAULTS = { windowDays: 60, minWrong: 3, minErrorRate: 30, maxMistakes: 8 } as const;
const DAY = 86_400_000;

/** Parties couvertes par les cours (Reading uniquement). */
const READING_PARTS = new Set([5, 6, 7]);

export function analyzeErrors(attempts: Attempt[], options: ErrorProfileOptions = {}): ErrorTheme[] {
  const now = (options.now ?? new Date()).getTime();
  const windowDays = options.windowDays ?? DEFAULTS.windowDays;
  const minWrong = options.minWrong ?? DEFAULTS.minWrong;
  const minRate = options.minErrorRate ?? DEFAULTS.minErrorRate;
  const maxMistakes = options.maxMistakes ?? DEFAULTS.maxMistakes;
  const since = now - windowDays * DAY;

  const recent = attempts
    .filter((a) => a.category && READING_PARTS.has(a.part) && Date.parse(a.at) >= since)
    .sort((x, y) => Date.parse(y.at) - Date.parse(x.at)); // récentes d'abord

  const byCategory = new Map<string, Attempt[]>();
  for (const a of recent) {
    const list = byCategory.get(a.category as string) ?? [];
    list.push(a);
    byCategory.set(a.category as string, list);
  }

  const themes: ErrorTheme[] = [];
  for (const [category, list] of byCategory) {
    const wrongAttempts = list.filter((a) => !a.correct);
    if (!wrongAttempts.length) continue;

    // Dernier résultat connu par question : une question réussie ensuite est « corrigée ».
    const latest = new Map<string, Attempt>();
    for (const a of list) if (!latest.has(a.questionId)) latest.set(a.questionId, a);

    const seen = new Set<string>();
    const unresolved: MistakeRef[] = [];
    const resolved: MistakeRef[] = [];
    for (const a of wrongAttempts) {
      if (seen.has(a.questionId)) continue;
      seen.add(a.questionId);
      const ref = { questionId: a.questionId, selectedKey: a.selectedKey, part: a.part, at: a.at };
      (latest.get(a.questionId)?.correct ? resolved : unresolved).push(ref);
    }

    const errorRate = Math.round((wrongAttempts.length / list.length) * 100);
    themes.push({
      category,
      wrong: wrongAttempts.length,
      total: list.length,
      errorRate,
      lastWrongAt: wrongAttempts[0].at,
      recurring: wrongAttempts.length >= minWrong && errorRate >= minRate,
      mistakes: [...unresolved, ...resolved].slice(0, maxMistakes),
    });
  }

  return themes.sort((a, b) => b.wrong - a.wrong || b.errorRate - a.errorRate);
}

/** Nombre d'erreurs commises dans une catégorie après une date (actualisation d'un cours). */
export function wrongSince(attempts: Attempt[], category: string, sinceIso: string): number {
  const since = Date.parse(sinceIso);
  if (!Number.isFinite(since)) return 0;
  return attempts.filter((a) => a.category === category && !a.correct && Date.parse(a.at) > since).length;
}
