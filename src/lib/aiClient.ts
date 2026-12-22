// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { getAccessToken } from "./supabaseAuth";

/** En-têtes d'un appel au coach IA : le jeton de connexion de l'élève (l'IA est celle de l'administrateur). */
export async function aiHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = await getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}
