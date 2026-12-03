import { useAuth } from "@/lib/AuthContext";
import { useSettings } from "@/lib/SettingsContext";

/** Bouton de compte des en-têtes : ouvre « Mon compte » (déconnexion comprise). */
export default function AuthButton() {
  const { enabled, user } = useAuth();
  const { open } = useSettings();
  if (!enabled || !user) return null;

  return (
    <button type="button" onClick={open} className="settings-trigger" title={user.email ?? "Mon compte"}>
      {user.email ?? "Mon compte"}
    </button>
  );
}
