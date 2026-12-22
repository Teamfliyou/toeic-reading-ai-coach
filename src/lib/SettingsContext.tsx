// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/** Ancienne clé DeepSeek personnelle : l'IA est désormais choisie par l'administrateur. */
const LEGACY_KEY = "deepseek_user_api_key";

interface SettingsContextValue {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  // Efface une éventuelle clé mémorisée par une version précédente.
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_KEY);
    } catch {
      /* Stockage inaccessible : rien à effacer. */
    }
  }, []);

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  return <SettingsContext.Provider value={{ isOpen, open, close }}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error("useSettings doit être utilisé dans un SettingsProvider");
  }
  return ctx;
}
