// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/lib/AuthContext";
import { activateAccount, checkActivation, currentActivationToken } from "@/lib/activation";
import "@/pages/lexora.css";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Première connexion d'un élève importé par son établissement : il choisit son mot de passe. */
export default function Activate() {
  const { enabled, signIn } = useAuth();
  const [token] = useState(currentActivationToken);
  const [account, setAccount] = useState<{ email: string; firstName: string } | null>(null);
  const [blocked, setBlocked] = useState(token ? "" : "Rouvrez le lien d'activation que votre établissement vous a donné.");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) return;
    let active = true;
    checkActivation(token).then((a) => { if (active) setAccount(a); }, (e) => { if (active) setBlocked(message(e)); });
    return () => { active = false; };
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !token) return;
    if (password.length < 8) return setError("Le mot de passe doit contenir au moins 8 caractères.");
    if (password !== confirm) return setError("Les deux mots de passe sont différents.");
    setBusy(true);
    setError("");
    try {
      const { email } = await activateAccount(token, password);
      setDone(true);
      if (enabled) {
        // Si la connexion automatique échoue, l'élève peut toujours se connecter lui-même.
        await signIn(email, password, remember).then(() => { window.location.hash = "#/"; }, () => {});
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lexora-page">
      <main className="lexora-shell lexora-content" style={{ maxWidth: 480, minHeight: "100vh", display: "grid", alignContent: "center" }}>
        <a className="lexora-brand" href="#/" style={{ marginBottom: 26 }}><span className="lexora-mark">L</span><span>Lernoviq</span></a>
        <h1 className="lexora-heading" style={{ fontSize: 38 }}>{done ? "Votre compte est prêt" : account?.firstName ? `Bienvenue ${account.firstName}` : "Activer mon compte"}</h1>
        {done ? <>
          <p className="lexora-muted">Votre mot de passe est enregistré. Utilisez-le avec l'adresse <strong>{account?.email}</strong> pour vous connecter.</p>
          <div><a className="lexora-primary" href="#/connexion">Aller à la connexion</a></div>
        </> : blocked ? <>
          <p role="alert" className="lexora-notice">{blocked}</p>
          <div><a className="lexora-secondary" href="#/connexion">J'ai déjà un mot de passe</a></div>
        </> : !account ? <p className="lexora-muted" role="status">Vérification du lien…</p> : <>
          <p className="lexora-muted">Choisissez votre mot de passe pour ouvrir votre compte. Vous seul le connaîtrez.</p>
          <form className="lexora-card" onSubmit={submit} style={{ display: "grid", gap: 14, marginTop: 18 }} noValidate>
            <label className="lexora-muted">Adresse e-mail
              <input className="lexora-admin-input" type="email" value={account.email} readOnly autoComplete="username" />
            </label>
            <label className="lexora-muted">Mot de passe
              <input className="lexora-admin-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" placeholder="8 caractères minimum" maxLength={72} required />
            </label>
            <label className="lexora-muted">Confirmer le mot de passe
              <input className="lexora-admin-input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" maxLength={72} required />
            </label>
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14 }}>
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Rester connecté sur cet appareil<span className="lexora-subtle" style={{ display: "block" }}>À éviter sur un ordinateur de l'école.</span></span>
            </label>
            {error && <p role="alert" className="lexora-notice" style={{ margin: 0 }}>{error}</p>}
            <button className="lexora-primary" type="submit" disabled={busy}>{busy ? "Enregistrement…" : "Ouvrir mon compte"}</button>
          </form>
        </>}
      </main>
    </div>
  );
}
