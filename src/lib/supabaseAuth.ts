// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Authentification Supabase (client léger, sans dépendance npm).
//
// On utilise l'API REST d'authentification de Supabase directement, comme
// `src/lib/data.ts` le fait pour PostgREST. La session est conservée dans le
// `localStorage` et le jeton d'accès est rafraîchi automatiquement avant
// expiration. Seul le jeton de l'utilisateur est manipulé côté navigateur :
// jamais la clé DeepSeek.

import { parseAuthRedirect, type AuthRedirect } from "./authRedirect";
import { supabaseUrl, supabasePublishableKey } from "./supabaseConfig";

export const SESSION_STORAGE_KEY = "lernoviq_auth_session";
const REFRESH_MARGIN_MS = 60_000;

export interface AuthUser {
  id: string;
  email: string | null;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  /** Horodatage (ms) d'expiration du jeton d'accès. */
  expiresAt: number;
  user: AuthUser;
}

/** Vrai si Supabase Auth est configuré (URL + clé publishable). */
export const authEnabled = Boolean(supabaseUrl && supabasePublishableKey);

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { id?: string; email?: string | null } | null;
  error_description?: string;
  msg?: string;
  message?: string;
}

/** Vrai : session gardée dans le localStorage (« rester connecté »). Faux : onglet seulement. */
let remembered = true;
let current: AuthSession | null = readStored();
const listeners = new Set<(session: AuthSession | null) => void>();

function parseStored(raw: string | null): AuthSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AuthSession;
    return parsed?.accessToken && parsed?.refreshToken && parsed?.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

function readStored(): AuthSession | null {
  try {
    const persistent = typeof localStorage === "undefined" ? null : parseStored(localStorage.getItem(SESSION_STORAGE_KEY));
    if (persistent) {
      remembered = true;
      return persistent;
    }
    const temporary = typeof sessionStorage === "undefined" ? null : parseStored(sessionStorage.getItem(SESSION_STORAGE_KEY));
    if (temporary) remembered = false;
    return temporary;
  } catch {
    return null;
  }
}

function writeStored(session: AuthSession | null) {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(SESSION_STORAGE_KEY);
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(SESSION_STORAGE_KEY);
    if (!session) return;
    const target = remembered ? localStorage : sessionStorage;
    target.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* Stockage bloqué : la session reste en mémoire pour cet onglet. */
  }
}

function emit() {
  for (const listener of listeners) listener(current);
}

/** S'abonne aux changements de session ; renvoie la fonction de désabonnement. */
export function onAuthChange(listener: (session: AuthSession | null) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Session courante (ou `null`). */
export function getSession(): AuthSession | null {
  return current;
}

function setSession(session: AuthSession | null) {
  current = session;
  writeStored(session);
  emit();
}

/** Vrai si le jeton d'accès doit être rafraîchi. */
export function isExpiring(expiresAt: number, now = Date.now()): boolean {
  return !Number.isFinite(expiresAt) || expiresAt - now <= REFRESH_MARGIN_MS;
}

/** Transforme une réponse Supabase en session exploitable (ou `null`). */
export function toSession(payload: TokenResponse | null): AuthSession | null {
  if (!payload) return null;
  const { access_token: access, refresh_token: refresh, user } = payload;
  if (typeof access !== "string" || typeof refresh !== "string" || !user?.id) {
    return null;
  }
  const expiresIn = Number(payload.expires_in) || 3600;
  return {
    accessToken: access,
    refreshToken: refresh,
    expiresAt: Date.now() + expiresIn * 1000,
    user: { id: String(user.id), email: user.email ?? null },
  };
}

/** Erreur d'authentification portant le code HTTP (0 : réseau indisponible). */
export class AuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request(path: string, init: RequestInit = {}): Promise<TokenResponse> {
  let response: Response;
  try {
    response = await fetch(new URL(path, supabaseUrl), {
      ...init,
      headers: {
        apikey: supabasePublishableKey,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new AuthError("Connexion impossible : vérifiez votre accès à internet.", 0);
  }
  const text = await response.text();
  let data: TokenResponse | null = null;
  try {
    data = text ? (JSON.parse(text) as TokenResponse) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new AuthError(
      friendlyMessage(data?.error_description || data?.msg || data?.message, response.status),
      response.status
    );
  }
  return data ?? {};
}

/** Messages d'erreur Supabase traduits pour l'élève. */
export function friendlyMessage(raw: string | undefined, status: number): string {
  const text = (raw ?? "").toLowerCase();
  if (text.includes("invalid login") || text.includes("invalid_credentials")) return "E-mail ou mot de passe incorrect.";
  if (text.includes("email not confirmed")) return "Adresse e-mail non confirmée : ouvrez le message reçu puis reconnectez-vous.";
  if (text.includes("already registered") || text.includes("already been registered")) return "Un compte existe déjà avec cette adresse : connectez-vous.";
  if (text.includes("password should be") || text.includes("weak")) return "Mot de passe trop faible : 8 caractères minimum, mélangez lettres et chiffres.";
  if (text.includes("different from the old")) return "Choisissez un mot de passe différent de l'ancien.";
  if (text.includes("rate limit") || status === 429) return "Trop de tentatives. Patientez quelques minutes puis réessayez.";
  return raw || "Échec de l'authentification.";
}

let refreshInFlight: Promise<AuthSession | null> | null = null;

async function refreshSession(): Promise<AuthSession | null> {
  const refreshToken = current?.refreshToken;
  if (!refreshToken) return null;
  try {
    const data = await request("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    const session = toSession(data);
    setSession(session);
    return session;
  } catch (error) {
    // Seul un refus du serveur (jeton révoqué ou expiré) ferme la session.
    // Hors ligne, on garde la session : l'élève reste connecté sur son appareil.
    if (error instanceof AuthError && error.status >= 400 && error.status < 500) setSession(null);
    return null;
  }
}

/** Connexion par e-mail + mot de passe. `remember` : rester connecté après fermeture. */
export async function signIn(email: string, password: string, remember = true): Promise<AuthSession> {
  const data = await request("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const session = toSession(data);
  if (!session) throw new Error("Réponse d'authentification invalide.");
  remembered = remember;
  setSession(session);
  return session;
}

/**
 * Création de compte. Si la confirmation par e-mail est activée côté Supabase,
 * aucune session n'est renvoyée : `needsConfirmation` vaut alors `true`.
 */
export async function signUp(
  email: string,
  password: string,
  remember = true
): Promise<{ needsConfirmation: boolean }> {
  const data = await request(`/auth/v1/signup${redirectQuery()}`, {
    method: "POST",
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const session = toSession(data);
  if (session) {
    remembered = remember;
    setSession(session);
    return { needsConfirmation: false };
  }
  return { needsConfirmation: true };
}

/** Les liens reçus par e-mail doivent ramener sur ce site (adresse à autoriser dans Supabase). */
function redirectQuery(): string {
  return typeof window === "undefined" ? "" : `?redirect_to=${encodeURIComponent(`${window.location.origin}/`)}`;
}

/** Lit le retour d'un lien reçu par e-mail et retire aussitôt les jetons de l'adresse. */
export function takeAuthRedirect(): AuthRedirect | null {
  if (typeof window === "undefined") return null;
  const redirect = parseAuthRedirect(window.location.hash);
  if (redirect) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/`);
  return redirect;
}

/** Ouvre la session portée par un lien d'e-mail ; avec `password`, enregistre d'abord le nouveau mot de passe. */
export async function openRedirectSession(link: Extract<AuthRedirect, { accessToken: string }>, password?: string): Promise<void> {
  const user = (await request("/auth/v1/user", {
    method: password ? "PUT" : "GET",
    headers: { Authorization: `Bearer ${link.accessToken}` },
    ...(password ? { body: JSON.stringify({ password }) } : {}),
  })) as TokenResponse["user"];
  const session = toSession({ access_token: link.accessToken, refresh_token: link.refreshToken, expires_in: link.expiresIn, user });
  if (!session) throw new Error("Ce lien n'est plus valide. Demandez-en un nouveau.");
  setSession(session);
}

/** Envoie un e-mail de réinitialisation du mot de passe. */
export async function resetPassword(email: string): Promise<void> {
  await request(`/auth/v1/recover${redirectQuery()}`, { method: "POST", body: JSON.stringify({ email: email.trim() }) });
}

/** Déconnexion (la session locale est effacée même si l'appel échoue). */
export async function signOut(): Promise<void> {
  const token = current?.accessToken;
  setSession(null);
  if (!token) return;
  try {
    await request("/auth/v1/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    /* La session locale est déjà supprimée. */
  }
}

/**
 * Jeton d'accès courant, rafraîchi si nécessaire. Renvoie `null` si aucun
 * utilisateur n'est connecté ou si Supabase Auth n'est pas configuré.
 */
export async function getAccessToken(): Promise<string | null> {
  if (!authEnabled) return null;
  const session = current;
  if (!session) return null;
  if (!isExpiring(session.expiresAt)) return session.accessToken;

  if (!refreshInFlight) {
    refreshInFlight = refreshSession().finally(() => {
      refreshInFlight = null;
    });
  }
  const refreshed = await refreshInFlight;
  return refreshed?.accessToken ?? null;
}
