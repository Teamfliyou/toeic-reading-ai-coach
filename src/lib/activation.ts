// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Lien personnel d'activation d'un compte élève : https://site/#/activer/<jeton>

const LINK = /^#\/activer\/([\w-]{43})$/;
export const ACTIVATION_ROUTE = "#/activer";

export const activationUrl = (origin: string, token: string) => `${origin}/${ACTIVATION_ROUTE}/${token}`;
export const readActivationToken = (hash: string) => hash.match(LINK)?.[1] ?? null;

let token: string | null = null;

/**
 * Retire le jeton de l'adresse dès le chargement : il ne reste ni dans l'historique ni dans
 * la mesure d'audience. L'écoute est posée avant toutes les autres (import dans main.tsx).
 */
function capture(event?: Event) {
  const found = readActivationToken(window.location.hash);
  if (!found) return;
  event?.stopImmediatePropagation();
  token = found;
  history.replaceState(null, "", ACTIVATION_ROUTE);
  if (event) window.dispatchEvent(new HashChangeEvent("hashchange"));
}
if (typeof window !== "undefined") {
  capture();
  window.addEventListener("hashchange", capture);
}
export const currentActivationToken = () => token;

async function post<T>(body: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/activate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Connexion impossible. Vérifiez votre accès à Internet.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? "Service indisponible pour le moment. Réessayez dans un instant.");
  return data as T;
}
export const checkActivation = (t: string) => post<{ email: string; firstName: string }>({ token: t });
export const activateAccount = (t: string, password: string) => post<{ email: string }>({ token: t, password });
