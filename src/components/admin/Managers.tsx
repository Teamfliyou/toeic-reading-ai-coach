// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { activationUrl } from "@/lib/activation";
import { adminRequest } from "@/lib/bank/api";
import type { Requester } from "@/lib/school";
import CopyButton from "./CopyButton";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
interface Manager { id: string; email: string; name: string; canInvite: boolean; self?: boolean }

/** E-mail prêt à envoyer avec le lien personnel ; il part de la messagerie de la personne. */
export function accessMail(email: string, firstName: string, school: string, url: string) {
  const body = `Bonjour${firstName ? ` ${firstName}` : ""},\n\nVoici votre lien personnel pour choisir votre mot de passe et accéder à Lernoviq (${school}) :\n${url}\n\nCe lien est valable 30 jours et ne sert qu'une fois. Ne le partagez pas.`;
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Votre accès à Lernoviq")}&body=${encodeURIComponent(body)}`;
}

/** Personnes qui gèrent l'établissement : liste, invitation, nouveau lien et retrait. */
export default function Managers({ organization, request = adminRequest }: { organization: { id: string; name: string }; request?: Requester }) {
  const [managers, setManagers] = useState<Manager[] | null>(null);
  const [form, setForm] = useState<{ email: string; name: string } | null>(null);
  const [link, setLink] = useState<{ email: string; name: string; url: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const organizationId = organization.id;

  const load = useCallback(async () => {
    try { setManagers((await request<{ managers: Manager[] }>("org-managers", { organizationId })).managers); } catch (e) { setManagers((m) => m ?? []); setError(message(e)); }
  }, [organizationId, request]);
  useEffect(() => { void load(); }, [load]);
  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await run(); await load(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const show = (m: { email: string; name: string }, token: string) => setLink({ email: m.email, name: m.name, url: activationUrl(window.location.origin, token) });
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    void act(async () => {
      const { token } = await request<{ token?: string }>("org-manager-add", { organizationId, ...form });
      if (token) show(form, token);
      else setNotice(`${form.email} a déjà un compte Lernoviq : cette personne se connecte avec son mot de passe habituel.`);
      setForm(null);
    });
  };
  const renew = (m: Manager) => void act(async () => show(m, (await request<{ token: string }>("org-manager-link", { organizationId, managerId: m.id })).token));
  const remove = (m: Manager) => {
    if (window.confirm(`Retirer ${m.email} des responsables de « ${organization.name} » ? Son compte est conservé, mais il ne verra plus cet établissement.`)) void act(() => request("org-manager-remove", { organizationId, managerId: m.id }));
  };

  return <>
    {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
    {notice && <p role="status" className="adm-success">{notice}</p>}
    {link && <div role="status" className="adm-success adm-password">
      <span className="adm-row-main">Lien personnel de {link.email}, valable 30 jours et une seule fois : <code className="adm-break">{link.url}</code></span>
      <span className="adm-row-actions"><a className="adm-btn adm-btnlink" href={accessMail(link.email, link.name, organization.name, link.url)}>Préparer l'e-mail</a><CopyButton text={link.url} /><button type="button" className="adm-btn" onClick={() => setLink(null)}>Fermer</button></span>
    </div>}
    <section className="lexora-card" aria-label="Responsables">
      <div className="adm-orghead"><div className="adm-row-main"><h2 className="adm-flush">Responsables</h2><span className="lexora-subtle">Ils gèrent les élèves, les devis et les paiements de l'établissement.</span></div>
        {!form && <button type="button" className="lexora-secondary" onClick={() => setForm({ email: "", name: "" })}>Inviter un responsable</button>}</div>
      {form && <form className="adm-inline" style={{ marginTop: 16 }} onSubmit={add}>
        <label>Adresse e-mail<input className="lexora-admin-input" type="email" required autoFocus maxLength={255} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label>Nom<input className="lexora-admin-input" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <button className="lexora-primary" disabled={busy}>Inviter</button><button type="button" className="adm-btn" onClick={() => setForm(null)}>Annuler</button>
      </form>}
      <div style={{ marginTop: 16 }}>
        {managers === null ? <p className="lexora-muted adm-flush" role="status">Chargement…</p> : managers.length === 0 ? <p className="lexora-muted adm-flush">Personne ne gère encore cet établissement. Invitez un responsable pour lui ouvrir son espace.</p>
          : managers.map((m) => (
            <div key={m.id} className="adm-row">
              <div className="adm-row-main"><strong className="adm-break">{m.name || m.email}{m.self && " (vous)"}</strong><span className="lexora-subtle adm-break">{m.email}</span></div>
              {m.canInvite && <span className="adm-tag" data-tone="warn">Pas encore connecté</span>}
              <div className="adm-row-actions">
                {m.canInvite && <button type="button" className="adm-btn" disabled={busy} onClick={() => renew(m)}>Renvoyer l'accès</button>}
                {!m.self && <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={() => remove(m)}>Retirer</button>}
              </div>
            </div>
          ))}
      </div>
    </section>
  </>;
}
