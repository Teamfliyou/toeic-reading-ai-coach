// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Synchronisation de l'historique et des cartes de révision avec Supabase.
//
// Les requêtes partent directement du navigateur avec le jeton de l'utilisateur :
// c'est la RLS (supabase/user_data.sql) qui garantit que chacun n'accède qu'à ses
// propres lignes. En cas d'échec (hors ligne, migration absente), les données
// restent en local et la synchronisation est retentée à la prochaine occasion.

import { getAccessToken, getSession, onAuthChange } from "./supabaseAuth";
import { supabaseUrl, supabasePublishableKey } from "./supabaseConfig";
import {
  fromRow,
  mergeAttempts,
  pendingSync,
  toRow,
  type AttemptRow,
} from "./attempts";
import { mergeCards, type ReviewCard } from "./srs";
import { claimAnonymousWords, readAllWords, writeWords } from "./vocabStore";
import { mergeWords, type VocabWord } from "./vocab";
import { claimAnonymousGoals, readGoals, writeGoals } from "./goalsStore";
import { DEFAULT_GOALS } from "./goals";
import {
  claimAnonymousCards,
  readAllAttempts,
  readCards,
  setSyncRequester,
  writeAttempts,
  writeCards,
} from "./tracker";

interface CardRow {
  user_id?: string;
  question_id: string;
  part: number;
  box: number;
  due: string;
  mastered: boolean;
  lapses: number;
  updated_at: string;
}

interface VocabRow {
  user_id?: string;
  id: string;
  term: string;
  meaning: string;
  example: string;
  source_question_id: string | null;
  box: number;
  due: string;
  mastered: boolean;
  lapses: number;
  deleted: boolean;
  created_at: string;
  updated_at: string;
}

const wordToRow = (w: VocabWord, userId: string): VocabRow => ({
  user_id: userId,
  id: w.id,
  term: w.term,
  meaning: w.meaning,
  example: w.example,
  source_question_id: w.sourceQuestionId ?? null,
  box: w.box,
  due: w.due,
  mastered: w.mastered,
  lapses: w.lapses,
  deleted: Boolean(w.deleted),
  created_at: w.createdAt,
  updated_at: w.updatedAt,
});

const wordFromRow = (r: VocabRow): VocabWord => ({
  id: r.id,
  term: r.term,
  meaning: r.meaning,
  example: r.example,
  sourceQuestionId: r.source_question_id ?? undefined,
  box: r.box,
  due: r.due,
  mastered: r.mastered,
  lapses: r.lapses,
  deleted: r.deleted || undefined,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const cardToRow = (c: ReviewCard, userId: string): CardRow => ({
  user_id: userId,
  question_id: c.questionId,
  part: c.part,
  box: c.box,
  due: c.due,
  mastered: c.mastered,
  lapses: c.lapses,
  updated_at: c.updatedAt,
});

const cardFromRow = (r: CardRow): ReviewCard => ({
  questionId: r.question_id,
  part: r.part,
  box: r.box,
  due: r.due,
  mastered: r.mastered,
  lapses: r.lapses,
  updatedAt: r.updated_at,
});

async function rest(
  token: string,
  path: string,
  init: { method?: string; body?: unknown; prefer?: string } = {}
): Promise<unknown> {
  const response = await fetch(new URL(`/rest/v1/${path}`, supabaseUrl), {
    method: init.method ?? "GET",
    headers: {
      apikey: supabasePublishableKey,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.prefer ? { Prefer: init.prefer } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Supabase ${response.status} sur ${path}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

let running = false;
let again = false;

/** Synchronise maintenant si un utilisateur est connecté et en ligne. */
export async function syncNow(): Promise<void> {
  const session = getSession();
  if (!session || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const token = await getAccessToken();
    if (!token) return;
    const userId = session.user.id;

    claimAnonymousCards(userId);
    claimAnonymousWords(userId);
    claimAnonymousGoals(userId);

    // 1) Envoi des tentatives en attente (doublons ignorés grâce à l'id).
    const pending = pendingSync(readAllAttempts(), userId);
    for (let i = 0; i < pending.length; i += 200) {
      const batch = pending.slice(i, i + 200);
      await rest(token, "user_attempts?on_conflict=id", {
        method: "POST",
        prefer: "resolution=ignore-duplicates,return=minimal",
        body: batch.map((a) => toRow(a, userId)),
      });
      const sent = new Set(batch.map((a) => a.id));
      writeAttempts(
        readAllAttempts().map((a) => (sent.has(a.id) ? { ...a, synced: true, owner: userId } : a))
      );
    }

    // 2) Réception des tentatives récentes (autres appareils).
    const remote = (await rest(
      token,
      "user_attempts?select=*&order=created_at.desc&limit=2000"
    )) as AttemptRow[] | null;
    if (Array.isArray(remote)) {
      writeAttempts(mergeAttempts(readAllAttempts(), remote.map(fromRow)));
    }

    // 3) Cartes de révision : envoi puis fusion (la plus récente gagne).
    const cards = readCards(userId);
    if (cards.length) {
      await rest(token, "user_review_cards?on_conflict=user_id,question_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: cards.map((c) => cardToRow(c, userId)),
      });
    }
    const remoteCards = (await rest(token, "user_review_cards?select=*&limit=2000")) as
      | CardRow[]
      | null;
    if (Array.isArray(remoteCards)) {
      writeCards(mergeCards(readCards(userId), remoteCards.map(cardFromRow)), userId);
    }

    // 4) Carnet de vocabulaire : même principe (la version la plus récente gagne).
    const words = readAllWords(userId);
    if (words.length) {
      await rest(token, "user_vocab?on_conflict=id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: words.map((w) => wordToRow(w, userId)),
      });
    }
    const remoteWords = (await rest(token, "user_vocab?select=*&limit=2000")) as VocabRow[] | null;
    if (Array.isArray(remoteWords)) {
      writeWords(mergeWords(readAllWords(userId), remoteWords.map(wordFromRow)), userId);
    }

    // 5) Objectifs : une seule ligne, la plus récente gagne.
    const local = readGoals(userId);
    const remoteGoals = (await rest(token, "user_goals?select=*&limit=1")) as
      | { exam_date: string | null; target_score: number | null; daily_goal: number; updated_at: string }[]
      | null;
    const remoteRow = remoteGoals?.[0];
    if (remoteRow && Date.parse(remoteRow.updated_at) > Date.parse(local.updatedAt)) {
      writeGoals(
        { examDate: remoteRow.exam_date, targetScore: remoteRow.target_score, dailyGoal: remoteRow.daily_goal, updatedAt: remoteRow.updated_at },
        userId
      );
    } else if (local.updatedAt !== DEFAULT_GOALS.updatedAt) {
      await rest(token, "user_goals?on_conflict=user_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: [{ user_id: userId, exam_date: local.examDate, target_score: local.targetScore, daily_goal: local.dailyGoal, updated_at: local.updatedAt }],
      });
    }
  } catch {
    /* Hors ligne ou migration absente : nouvel essai à la prochaine réponse. */
  } finally {
    running = false;
    if (again) {
      again = false;
      void syncNow();
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** Branche la synchronisation : après chaque réponse (temporisée), à la connexion et au retour en ligne. */
export function initSync() {
  setSyncRequester(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 2000);
  });
  onAuthChange((session) => {
    if (session) void syncNow();
  });
  window.addEventListener("online", () => void syncNow());
  void syncNow();
}
