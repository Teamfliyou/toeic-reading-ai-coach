// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { useAuth } from "@/lib/AuthContext";
import { usePricing } from "@/lib/usePricing";
import "@/pages/lexora.css";

type Mode = "signin" | "signup" | "reset" | "newpassword";

const MIN_PASSWORD = 8;

/**
 * Écran de connexion plein page : tant qu'aucun compte n'est connecté, rien
 * d'autre n'est accessible. La case « Rester connecté » garde la session sur
 * cet appareil ; décochée, elle disparaît à la fermeture de l'onglet.
 */
export default function AuthGate({ signup = false }: { signup?: boolean }) {
  const { signIn, signUp, resetPassword, recovering, saveNewPassword, cancelRecovery, linkError } = useAuth();
  const [mode, setMode] = useState<Mode>(recovering ? "newpassword" : linkError ? "reset" : signup ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(linkError);
  const [notice, setNotice] = useState<string | null>(null);

  const { pricing, failed } = usePricing();
  const closed = mode === "signup" && !pricing?.soloOpen;

  const switchMode = (next: Mode) => {
    if (mode === "newpassword") cancelRecovery();
    setMode(next);
    setError(null);
    setNotice(null);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || closed) return;
    setError(null);
    setNotice(null);
    if (mode !== "newpassword" && !/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError("Saisissez une adresse e-mail valide.");
      return;
    }
    if (mode !== "reset" && password.length < MIN_PASSWORD) {
      setError(`Le mot de passe doit contenir au moins ${MIN_PASSWORD} caractères.`);
      return;
    }
    setBusy(true);
    try {
      if (mode === "signin") {
        await signIn(email, password, remember);
      } else if (mode === "signup") {
        const { needsConfirmation } = await signUp(email, password, remember);
        if (needsConfirmation) {
          setNotice("Compte créé. Ouvrez le message de confirmation reçu par e-mail, puis connectez-vous.");
          setMode("signin");
          setPassword("");
        }
      } else if (mode === "newpassword") {
        await saveNewPassword(password);
      } else {
        await resetPassword(email);
        setNotice("Si un compte existe avec cette adresse, un lien de réinitialisation vient d'être envoyé.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Une erreur est survenue.");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "signin" ? "Connexion" : mode === "signup" ? "Créer mon compte" : mode === "newpassword" ? "Nouveau mot de passe" : "Mot de passe oublié";
  const action = mode === "signin" ? "Se connecter →" : mode === "signup" ? "Créer mon compte →" : mode === "newpassword" ? "Enregistrer et me connecter →" : "Envoyer le lien";

  return (
    <div className="lexora-page">
      <main className="lexora-shell lexora-content" style={{ maxWidth: 480, minHeight: "100vh", display: "grid", alignContent: "center" }}>
        <a className="lexora-brand" href="#/" style={{ marginBottom: 26 }}>
          <span className="lexora-mark">L</span>
          <span>Lernoviq</span>
        </a>
        <p className="lexora-eyebrow">Coach TOEIC Reading</p>
        <h1 className="lexora-heading" style={{ fontSize: 38 }}>{title}</h1>
        <p className="lexora-muted">
          {mode === "reset"
            ? "Indiquez votre adresse : nous vous envoyons un lien pour choisir un nouveau mot de passe."
            : mode === "newpassword"
            ? "Choisissez le mot de passe que vous utiliserez désormais pour vous connecter."
            : closed
            ? (pricing || failed ? "Ce n'est pas possible pour l'instant : les inscriptions des particuliers ne sont pas encore ouvertes. Si votre établissement utilise Lernoviq, demandez-lui votre lien d'accès." : "Chargement…")
            : mode === "signup"
            ? "Créez votre compte pour retrouver vos progrès, vos erreurs et votre coach personnel."
            : window.location.hash.startsWith("#/ecole")
            ? "Connectez-vous pour ouvrir l'espace de votre établissement."
            : "Connectez-vous pour retrouver vos progrès, vos erreurs et votre coach personnel sur tous vos appareils."}
        </p>

        {!closed && <form className="lexora-card" onSubmit={submit} style={{ display: "grid", gap: 14, marginTop: 18 }} noValidate>
          {mode !== "newpassword" && <label className="lexora-muted" htmlFor="gate-email">Adresse e-mail
            <input id="gate-email" className="lexora-admin-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              autoComplete="email" spellCheck={false} placeholder="vous@exemple.com" required />
          </label>}
          {mode !== "reset" && (
            <label className="lexora-muted" htmlFor="gate-password">Mot de passe
              <input id="gate-password" className="lexora-admin-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "signin" ? "current-password" : "new-password"} placeholder="8 caractères minimum" required />
            </label>
          )}
          {(mode === "signin" || mode === "signup") && (
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14 }}>
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Rester connecté sur cet appareil
                <span className="lexora-subtle" style={{ display: "block" }}>À décocher sur un ordinateur partagé.</span>
              </span>
            </label>
          )}
          {error && <p role="alert" className="lexora-notice" style={{ margin: 0 }}>{error}</p>}
          {notice && <p role="status" className="lexora-subtle" style={{ margin: 0, color: "#1B6B3A" }}>{notice}</p>}
          <button className="lexora-primary" type="submit" disabled={busy}>{busy ? "Veuillez patienter…" : action}</button>
        </form>}

        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 18, fontSize: 14 }}>
          {mode !== "signin" && <button type="button" className="lexora-smalllink" onClick={() => switchMode("signin")} style={linkButton}>J'ai déjà un compte</button>}
          {mode !== "signup" && <button type="button" className="lexora-smalllink" onClick={() => switchMode("signup")} style={linkButton}>Créer un compte</button>}
          {mode === "signin" && <button type="button" className="lexora-smalllink" onClick={() => switchMode("reset")} style={linkButton}>Mot de passe oublié ?</button>}
        </div>
        <p className="lexora-subtle" style={{ marginTop: 28 }}>
          Votre adresse sert uniquement à votre compte Lernoviq. <a className="lexora-admin-link" href="#/devis">Écoles et entreprises : demander un devis</a> · <a className="lexora-admin-link" href="#/admin">Administration</a>
        </p>
      </main>
    </div>
  );
}

const linkButton = { background: "none", border: 0, padding: 0, cursor: "pointer", textDecoration: "underline", color: "inherit", font: "inherit" } as const;
