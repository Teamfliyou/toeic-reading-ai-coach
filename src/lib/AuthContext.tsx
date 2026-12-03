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
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => getSession());
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => onAuthChange(setSession), []);
  // Au démarrage, renouvelle un jeton périmé : une session « mémorisée » depuis
  // longtemps est ainsi validée (ou fermée) avant le premier appel au coach.
  useEffect(() => {
    void getAccessToken();
  }, []);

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
