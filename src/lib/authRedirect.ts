// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Retour des liens reçus par e-mail (mot de passe oublié, confirmation de compte).
// Supabase renvoie vers le site avec les jetons, ou une erreur, après le « # ».

export type AuthRedirect =
  | { kind: "recovery" | "signup"; accessToken: string; refreshToken: string; expiresIn: number }
  | { kind: "error"; message: string };

/** Analyse le fragment d'adresse ; `null` si ce n'est pas un retour d'authentification. */
export function parseAuthRedirect(hash: string): AuthRedirect | null {
  const raw = hash.replace(/^#\/?/, "");
  if (!/(^|&)(access_token|error|error_code)=/.test(raw)) return null;
  const params = new URLSearchParams(raw);
  if (params.get("error") || params.get("error_code")) {
    return {
      kind: "error",
      message: params.get("error_code") === "otp_expired"
        ? "Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau."
        : "Ce lien n'est pas valide. Demandez-en un nouveau.",
    };
  }
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (!accessToken || !refreshToken) return null;
  return {
    kind: params.get("type") === "recovery" ? "recovery" : "signup",
    accessToken,
    refreshToken,
    expiresIn: Number(params.get("expires_in")) || 3600,
  };
}
