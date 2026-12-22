// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  authEnabled,
  getSession,
  onAuthChange,
  signIn as apiSignIn,
  signOut as apiSignOut,
  signUp as apiSignUp,
  resetPassword as apiResetPassword,
  getAccessToken,
  openRedirectSession,
  takeAuthRedirect,
  type AuthSession,
} from "./supabaseAuth";

interface AuthContextValue {
  /** Vrai si Supabase Auth est configuré (URL + clé publishable). */
  enabled: boolean;
  session: AuthSession | null;
  user: AuthSession["user"] | null;
  isOpen: boolean;
  open: () => void;
  close: () => void;
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  signUp: (email: string, password: string, remember?: boolean) => Promise<{ needsConfirmation: boolean }>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Vrai après un clic sur le lien « mot de passe oublié » : l'élève doit choisir un nouveau mot de passe. */
  recovering: boolean;
  saveNewPassword: (password: string) => Promise<void>;
  cancelRecovery: () => void;
  /** Lien d'e-mail expiré ou invalide : message à afficher sur l'écran de connexion. */
  linkError: string | null;
}

// Lu une seule fois au chargement : l'adresse est nettoyée avant le premier rendu.
const redirect = takeAuthRedirect();

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => getSession());
  const [isOpen, setIsOpen] = useState(false);
  const [recovery, setRecovery] = useState(redirect?.kind === "recovery" ? redirect : null);
  const [linkError, setLinkError] = useState(redirect?.kind === "error" ? redirect.message : null);

  useEffect(() => onAuthChange(setSession), []);
  // Au démarrage, renouvelle un jeton périmé : une session « mémorisée » depuis
  // longtemps est ainsi validée (ou fermée) avant le premier appel au coach.
  useEffect(() => {
    void getAccessToken();
    if (redirect?.kind === "signup") {
      openRedirectSession(redirect).catch(() => setLinkError("Ce lien n'est plus valide. Connectez-vous avec votre mot de passe."));
    }
  }, []);

  const saveNewPassword = useCallback(async (password: string) => {
    if (!recovery) return;
    await openRedirectSession(recovery, password);
    setRecovery(null);
  }, [recovery]);
  const cancelRecovery = useCallback(() => setRecovery(null), []);

  const signIn = useCallback(async (email: string, password: string, remember = true) => {
    await apiSignIn(email, password, remember);
  }, []);

  const signUp = useCallback(
    (email: string, password: string, remember = true) => apiSignUp(email, password, remember),
    []
  );
  const resetPassword = useCallback((email: string) => apiResetPassword(email), []);

  const signOut = useCallback(async () => {
    await apiSignOut();
  }, []);

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  return (
    <AuthContext.Provider
      value={{
        enabled: authEnabled,
        session,
        user: session?.user ?? null,
        isOpen,
        open,
        close,
        signIn,
        signUp,
        resetPassword,
        signOut,
        recovering: recovery !== null,
        saveNewPassword,
        cancelRecovery,
        linkError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth doit être utilisé dans un AuthProvider");
  }
  return ctx;
}
