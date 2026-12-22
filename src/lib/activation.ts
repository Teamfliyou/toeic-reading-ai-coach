// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Lien personnel d'activation d'un compte élève : https://site/#/activer/<jeton>

const LINK = /^#\/activer\/([\w-]{43})$/;
export const ACTIVATION_ROUTE = "#/activer";

export const activationUrl = (origin: string, token: string) => `${origin}/${ACTIVATION_ROUTE}/${token}`;
export const readActivationToken = (hash: string) => hash.match(LINK)?.[1] ?? null;

let token: string | null = null;

// Lien de suivi d'une demande de devis : https://site/#/suivi/<jeton>. Gardé sur l'appareil pour y revenir.
const TRACKING = /^#\/suivi\/([\w-]{43})$/;
const TRACKING_KEY = "lernoviq_suivi_devis";
export const TRACKING_ROUTE = "#/suivi";
export const trackingUrl = (origin: string, value: string) => `${origin}/${TRACKING_ROUTE}/${value}`;
let tracking: string | null = null;
export function currentTrackingToken(): string | null {
  try { return tracking ?? localStorage.getItem(TRACKING_KEY); } catch { return tracking; }
}
export function keepTrackingToken(value: string | null) {
  tracking = value;
  try {
    if (value) localStorage.setItem(TRACKING_KEY, value);
    else localStorage.removeItem(TRACKING_KEY);
  } catch { /* Stockage bloqué : le jeton reste en mémoire pour cet onglet. */ }
}

/**
 * Retire le jeton de l'adresse dès le chargement : il ne reste ni dans l'historique ni dans
 * la mesure d'audience. L'écoute est posée avant toutes les autres (import dans main.tsx).
 */
function capture(event?: Event) {
  const found = readActivationToken(window.location.hash);
  const followed = window.location.hash.match(TRACKING)?.[1];
  if (!found && !followed) return;
  event?.stopImmediatePropagation();
  if (found) token = found;
  if (followed) keepTrackingToken(followed);
  history.replaceState(null, "", found ? ACTIVATION_ROUTE : TRACKING_ROUTE);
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
