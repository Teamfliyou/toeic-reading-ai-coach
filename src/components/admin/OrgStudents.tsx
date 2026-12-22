// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import type { Requester } from "@/lib/school";
import { downloadFile } from "@/lib/bank/template";
import { activationUrl } from "@/lib/activation";
import { frDate, today, type Organization, type Student } from "@/lib/organizations";
import { linksFile } from "@/lib/studentImport";
import CopyButton from "./CopyButton";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const PAGE = 50;
const LINK_CHUNK = 200;
const fullName = (s: Student) => `${s.firstName} ${s.lastName}`.trim();
type Links = { studentId: string; token: string }[];

/** Élèves d'une organisation : activation, activité, modification et retrait. */
export default function OrgStudents({ organization, onChange, onImport, request = adminRequest, school = false }: { organization: Pick<Organization, "id" | "name">; onChange: () => Promise<void>; onImport: () => void; request?: Requester; school?: boolean }) {
  const [students, setStudents] = useState<Student[] | null>(null);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [state, setState] = useState("");
  const [page, setPage] = useState(0);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; firstName: string; lastName: string; group: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const organizationId = organization.id;

  const load = useCallback(async () => {
    try {
      setStudents((await request<{ students: Student[] }>("org-students", { organizationId })).students);
    } catch (e) {
      setStudents((current) => current ?? []);
      setError(message(e));
    }
  }, [organizationId, request]);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => [...new Set((students ?? []).map((s) => s.group).filter(Boolean))], [students]);
  const waiting = useMemo(() => (students ?? []).filter((s) => !s.active), [students]);
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (students ?? []).filter((s) => (!group || s.group === group)
      && (!state || (state === "waiting" ? !s.active : state === "idle" ? s.active && s.answers === 0 : s.answers > 0))
      && `${s.firstName} ${s.lastName} ${s.firstName} ${s.email}`.toLowerCase().includes(query));
  }, [students, search, group, state]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const at = Math.min(page, pages - 1);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const refresh = async () => { await Promise.all([load(), onChange()]); };
  const newLink = (s: Student) => {
    if (s.active && !window.confirm(`Créer un lien pour que ${s.email} choisisse un nouveau mot de passe ? L'ancien reste valable tant que l'élève n'a pas utilisé le lien.`)) return;
    void act(async () => {
      const { links } = await request<{ links: Links }>("org-student-links", { organizationId, studentIds: [s.id] });
      setLink({ email: s.email, url: activationUrl(window.location.origin, links[0].token) });
      await load();
    });
  };
  const allLinks = () => {
    if (!window.confirm(`Créer un nouveau lien pour les ${waiting.length} élèves qui n'ont pas encore activé leur compte ? Les liens déjà distribués à ces élèves ne fonctionneront plus.`)) return;
    void act(async () => {
      const tokens = new Map<string, string>();
      try {
        for (let i = 0; i < waiting.length; i += LINK_CHUNK) {
          const { links } = await request<{ links: Links }>("org-student-links", { organizationId, studentIds: waiting.slice(i, i + LINK_CHUNK).map((s) => s.id) });
          for (const l of links) tokens.set(l.studentId, l.token);
        }
      } finally {
        // Même interrompu, les liens déjà créés doivent être remis : ils remplacent les anciens.
        if (tokens.size) {
          const file = linksFile(waiting.map((s) => ({ ...s, token: tokens.get(s.id) })), window.location.origin);
          downloadFile(`liens-activation-${today()}.xlsx`, file.bytes as BlobPart, file.type);
        }
      }
      await load();
    });
  };
  const saveStudent = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const { id, ...fields } = editing;
    void act(async () => { await request("org-student-update", { organizationId, studentId: id, ...fields }); setEditing(null); await refresh(); });
  };
  const detach = (s: Student) => {
    if (!window.confirm(`Retirer ${s.email} de « ${organization.name} » ? Son compte et ses progrès sont conservés.`)) return;
    void act(async () => { await request("org-student-remove", { organizationId, studentId: s.id }); await refresh(); });
  };
  const destroy = (s: Student) => {
    if (!window.confirm(`Supprimer DÉFINITIVEMENT le compte de ${s.email} et tous ses progrès ? Cette action est irréversible.`)) return;
    void act(async () => { await request("org-student-delete", { organizationId, studentId: s.id }); setEditing(null); await refresh(); });
  };

  return <>
    {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
    {link && (
      <div role="status" className="adm-success adm-password">
        <span className="adm-row-main">Lien personnel de {link.email}, valable 30 jours et une seule fois : <code className="adm-break">{link.url}</code></span>
        <span className="adm-row-actions"><CopyButton text={link.url} /><button type="button" className="adm-btn" onClick={() => setLink(null)}>Fermer</button></span>
      </div>
    )}
    <section className="lexora-card" aria-label="Élèves">
      {students === null ? <p className="lexora-muted adm-flush" role="status">Chargement des élèves…</p> : students.length === 0 ? (
        <div className="adm-empty"><h2>Aucun élève pour l'instant</h2><p className="lexora-muted">Importez une liste Excel ou CSV avec le nom et l'adresse e-mail de chaque élève.</p><button type="button" className="lexora-primary" onClick={onImport}>Importer des élèves</button></div>
      ) : <>
        {waiting.length > 0 && (
          <div className="adm-callout">
            <span><strong>{waiting.length} élève{waiting.length > 1 ? "s n'ont" : " n'a"} pas encore choisi {waiting.length > 1 ? "leur" : "son"} mot de passe.</strong></span>
            <button type="button" className="adm-btn" disabled={busy} onClick={allLinks}>Télécharger de nouveaux liens</button>
          </div>
        )}
        <div className="adm-filters" role="search">
          <input className="lexora-admin-input" type="search" aria-label="Rechercher un élève" placeholder="Rechercher un nom ou un e-mail…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
          {groups.length > 0 && <select className="lexora-admin-input" aria-label="Filtrer par classe" value={group} onChange={(e) => { setGroup(e.target.value); setPage(0); }}><option value="">Toutes les classes</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>}
          <select className="lexora-admin-input" aria-label="Filtrer par activité" value={state} onChange={(e) => { setState(e.target.value); setPage(0); }}><option value="">Tous les élèves</option><option value="waiting">Compte non activé</option><option value="idle">Activé, sans réponse</option><option value="working">A déjà répondu</option></select>
        </div>
        {visible.length === 0 && <p className="lexora-muted adm-flush">Aucun élève ne correspond à cette recherche.</p>}
        {visible.slice(at * PAGE, (at + 1) * PAGE).map((s) => (
          <div key={s.id} className="adm-row">
            {editing?.id === s.id ? (
              <form className="adm-stack adm-row-main" onSubmit={saveStudent}>
                <div className="adm-fields">
                  <label>Prénom<input className="lexora-admin-input" autoFocus maxLength={80} value={editing.firstName} onChange={(e) => setEditing({ ...editing, firstName: e.target.value })} /></label>
                  <label>Nom<input className="lexora-admin-input" maxLength={80} value={editing.lastName} onChange={(e) => setEditing({ ...editing, lastName: e.target.value })} /></label>
                  <label>Classe<input className="lexora-admin-input" maxLength={80} value={editing.group} onChange={(e) => setEditing({ ...editing, group: e.target.value })} /></label>
                </div>
                <div className="adm-row-actions">
                  <button className="lexora-primary" disabled={busy}>Enregistrer</button>
                  <button type="button" className="adm-btn" onClick={() => setEditing(null)}>Annuler</button>
                  {(!school || !s.managed) && <button type="button" className="adm-btn" disabled={busy} onClick={() => detach(s)}>{school ? "Retirer de l'établissement" : "Retirer de l'organisation"}</button>}
                  {s.managed && <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={() => destroy(s)}>Supprimer le compte</button>}
                </div>
              </form>
            ) : <>
              <div className="adm-row-main">
                <strong>{fullName(s) || s.email}</strong>
                <span className="lexora-subtle adm-break">{s.email}</span>
                <span className="lexora-subtle">{s.answers > 0 ? `${s.answers.toLocaleString("fr-FR")} réponse${s.answers > 1 ? "s" : ""} · ${Math.round((s.correct / s.answers) * 100)} % justes · vu le ${frDate(s.lastAnswerAt!)}` : "Aucune réponse pour l'instant"}</span>
              </div>
              {s.group && <span className="adm-tag">{s.group}</span>}
              {!s.managed ? <span className="adm-tag" title="L'élève a créé ce compte lui-même : il gère son mot de passe.">Compte personnel</span>
                : s.active ? <span className="adm-tag" data-tone="ok">Compte activé</span>
                : <span className="adm-tag" data-tone="warn">{s.linkExpiresAt && s.linkExpiresAt > new Date().toISOString() ? "À activer" : "Lien à renouveler"}</span>}
              <div className="adm-row-actions">
                {s.managed && <button type="button" className="adm-btn" disabled={busy} onClick={() => newLink(s)}>{s.active ? "Mot de passe oublié" : "Nouveau lien"}</button>}
                <button type="button" className="adm-btn" disabled={busy} onClick={() => setEditing({ id: s.id, firstName: s.firstName, lastName: s.lastName, group: s.group })}>Modifier</button>
              </div>
            </>}
          </div>
        ))}
        {pages > 1 && <nav className="bank-pager" aria-label="Pagination"><button type="button" className="adm-btn" disabled={at === 0} onClick={() => setPage(at - 1)}>← Précédent</button><span className="lexora-subtle">Page {at + 1} sur {pages}</span><button type="button" className="adm-btn" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Suivant →</button></nav>}
      </>}
    </section>
  </>;
}
