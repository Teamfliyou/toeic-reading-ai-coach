// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Cours dédiés générés par le professeur IA : appel au serveur, copie locale et
// lecture des cours enregistrés sur le compte (table user_courses protégée par RLS).

import { aiHeaders } from "./aiClient";
import { getAccessToken } from "./supabaseAuth";
import { supabaseUrl, supabasePublishableKey } from "./supabaseConfig";
import { currentUserId, newId } from "./tracker";
import type { MistakeRef } from "./errorProfile.ts";

export type ChoiceKey = "A" | "B" | "C" | "D";

export interface CourseExercise {
  question: string;
  options: Record<ChoiceKey, string>;
  answer: ChoiceKey;
  why: string;
}

export interface Course {
  /** Identifiant Supabase (null tant que le cours n'est pas enregistré sur le compte). */
  id: string | null;
  /** Clé stable d'affichage. */
  key: string;
  category: string;
  createdAt: string;
  mistakesCount: number;
  title: string;
  diagnostic: string;
  rules: { title: string; explanation: string; example: string }[];
  traps: string[];
  method: string;
  exercises: CourseExercise[];
  goal: string;
}

const LOCAL_KEY = "lernoviq_courses_v1";
const MAX_LOCAL = 30;
const localKey = (userId: string | null) => `${LOCAL_KEY}:${userId ?? "anon"}`;

export function readLocalCourses(userId: string | null = currentUserId()): Course[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(localKey(userId)) || "[]");
    return Array.isArray(raw) ? (raw as Course[]).filter((c) => c && typeof c.key === "string" && Array.isArray(c.rules)) : [];
  } catch {
    return [];
  }
}

function writeLocalCourses(courses: Course[], userId: string | null = currentUserId()) {
  try {
    localStorage.setItem(localKey(userId), JSON.stringify(courses.slice(0, MAX_LOCAL)));
  } catch {
    /* Stockage plein ou bloqué : le cours reste affiché pour cette visite. */
  }
}

interface CourseRow {
  id: string;
  category: string;
  created_at: string;
  mistakes_count: number;
  content: Partial<Course>;
}

function fromRow(row: CourseRow): Course | null {
  const c = row.content;
  if (!c || !Array.isArray(c.rules) || !Array.isArray(c.exercises)) return null;
  return {
    id: row.id,
    key: row.id,
    category: row.category,
    createdAt: row.created_at,
    mistakesCount: row.mistakes_count,
    title: c.title ?? "Cours",
    diagnostic: c.diagnostic ?? "",
    rules: c.rules,
    traps: c.traps ?? [],
    method: c.method ?? "",
    exercises: c.exercises,
    goal: c.goal ?? "",
  };
}

/** Cours de l'élève : copie locale fusionnée avec ceux de son compte (récents d'abord). */
export async function loadCourses(): Promise<Course[]> {
  const userId = currentUserId();
  const local = readLocalCourses(userId);
  const token = await getAccessToken();
  if (!token) return local;
  try {
    const response = await fetch(
      new URL("/rest/v1/user_courses?select=id,category,created_at,mistakes_count,content&order=created_at.desc&limit=30", supabaseUrl),
      { headers: { apikey: supabasePublishableKey, Authorization: `Bearer ${token}` } }
    );
    if (!response.ok) return local;
    const remote = ((await response.json()) as CourseRow[]).map(fromRow).filter((c): c is Course => c !== null);
    const remoteIds = new Set(remote.map((c) => c.id));
    const merged = [...remote, ...local.filter((c) => !c.id || !remoteIds.has(c.id))].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    writeLocalCourses(merged, userId);
    return merged;
  } catch {
    return local;
  }
}

export interface GenerateResult {
  course?: Course;
  error?: string;
}

/** Demande au professeur IA un cours dédié à une famille d'erreurs. */
export async function generateCourse(category: string, mistakes: MistakeRef[]): Promise<GenerateResult> {
  try {
    const response = await fetch("/api/course", {
      method: "POST",
      headers: await aiHeaders(),
      body: JSON.stringify({ category, mistakes: mistakes.map(({ questionId, selectedKey }) => ({ questionId, selectedKey })) }),
    });
    const data = (await response.json()) as { course?: Omit<Course, "key"> & { id: string | null }; error?: string };
    if (!response.ok || !data.course) return { error: data.error ?? "Impossible de générer le cours pour le moment." };
    const course: Course = { ...data.course, key: data.course.id ?? newId() };
    const userId = currentUserId();
    writeLocalCourses([course, ...readLocalCourses(userId).filter((c) => c.key !== course.key)], userId);
    return { course };
  } catch {
    return { error: "Connexion impossible au professeur IA. Vérifiez votre connexion internet et réessayez." };
  }
}

/** Supprime un cours (compte et copie locale). */
export async function deleteCourse(course: Course): Promise<void> {
  const userId = currentUserId();
  writeLocalCourses(readLocalCourses(userId).filter((c) => c.key !== course.key), userId);
  if (!course.id) return;
  const token = await getAccessToken();
  if (!token) return;
  try {
    await fetch(new URL(`/rest/v1/user_courses?id=eq.${encodeURIComponent(course.id)}`, supabaseUrl), {
      method: "DELETE",
      headers: { apikey: supabasePublishableKey, Authorization: `Bearer ${token}` },
    });
  } catch {
    /* Suppression distante impossible hors ligne : le cours reste sur le compte. */
  }
}
