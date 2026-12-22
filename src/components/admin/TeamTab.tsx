// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";

interface Member { id: string; username: string; role: "admin" | "editor"; active: boolean }
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Comptes de l'équipe qui gère le site (à ne pas confondre avec les comptes élèves). */
export default function TeamTab({ currentUser }: { currentUser: string }) {
  const [users, setUsers] = useState<Member[] | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("editor");
  const [editing, setEditing] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => setUsers((await adminRequest<{ users: Member[] }>("users")).users), []);
  useEffect(() => { load().catch((e) => { setUsers([]); setError(message(e)); }); }, [load]);

  async function act(action: string, body: unknown, done: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await adminRequest(action, body);
      setNotice(done);
      await load();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function create(e: FormEvent) {
    e.preventDefault();
    if (await act("create-user", { username: name, password, role }, `Compte « ${name} » créé.`)) { setName(""); setPassword(""); }
  }
  async function savePassword(e: FormEvent, user: Member) {
    e.preventDefault();
    if (await act("update-user", { id: user.id, password: newPassword }, `Mot de passe de « ${user.username} » modifié.`)) { setEditing(null); setNewPassword(""); }
  }

  return (
    <div className="adm-stack">
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {notice && <p role="status" className="adm-success">{notice}</p>}
      <section className="lexora-card" aria-label="Comptes de l'équipe">
        <h2>Membres</h2>
        {users === null ? <p className="lexora-muted">Chargement…</p> : !users.length && <p className="lexora-muted">Aucun compte à afficher.</p>}
        {users?.map((u) => (
          <div key={u.id} className="adm-row">
            <span className="adm-avatar" aria-hidden="true">{u.username[0].toUpperCase()}</span>
            <div className="adm-row-main">
              <strong>{u.username}</strong>
              <span className="adm-tags">
                <span className="adm-tag" data-tone={u.role === "admin" ? "ink" : undefined}>{u.role === "admin" ? "Administrateur" : "Éditeur"}</span>
                {!u.active && <span className="adm-tag" data-tone="warn">Désactivé</span>}
              </span>
            </div>
            <div className="adm-row-actions">
              <button type="button" className="adm-btn" disabled={busy} onClick={() => { setEditing(editing === u.id ? null : u.id); setNewPassword(""); }}>Changer le mot de passe</button>
              {u.username !== currentUser && <>
                <button type="button" className="adm-btn" disabled={busy} onClick={() => act("update-user", { id: u.id, role: u.role === "admin" ? "editor" : "admin" }, "Rôle modifié.")}>{u.role === "admin" ? "Passer éditeur" : "Passer administrateur"}</button>
                <button type="button" className="adm-btn" disabled={busy} onClick={() => act("update-user", { id: u.id, active: !u.active }, u.active ? "Compte désactivé." : "Compte réactivé.")}>{u.active ? "Désactiver" : "Réactiver"}</button>
              </>}
            </div>
            {editing === u.id && (
              <form className="adm-inline" onSubmit={(e) => savePassword(e, u)}>
                <label>Nouveau mot de passe (12 caractères minimum)
                  <input className="lexora-admin-input" type="password" required minLength={12} maxLength={256} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                </label>
                <button className="lexora-primary" disabled={busy}>Enregistrer</button>
              </form>
            )}
          </div>
        ))}
      </section>
      <form className="lexora-card adm-stack" onSubmit={create}>
        <div><h2 className="adm-flush">Ajouter un membre</h2><p className="lexora-muted adm-flush">Un éditeur gère les questions. Un administrateur gère aussi les organisations, l'IA et l'équipe.</p></div>
        <div className="lexora-admin-grid adm-grid-3">
          <label>Identifiant<input className="lexora-admin-input" required minLength={3} maxLength={32} pattern="[A-Za-z][A-Za-z0-9_.\-]{2,31}" title="3 à 32 caractères, en commençant par une lettre" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Mot de passe initial<input className="lexora-admin-input" type="password" required minLength={12} maxLength={256} placeholder="12 caractères minimum" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label>Rôle<select className="lexora-admin-input" value={role} onChange={(e) => setRole(e.target.value)}><option value="editor">Éditeur</option><option value="admin">Administrateur</option></select></label>
        </div>
        <div><button className="lexora-primary" disabled={busy}>Créer le compte</button></div>
      </form>
    </div>
  );
}
