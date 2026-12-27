// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import type { Requester } from "@/lib/school";
import { downloadFile } from "@/lib/bank/template";
import { activationUrl } from "@/lib/activation";
import { frDate, today, type Organization, type Student } from "@/lib/organizations";
import { linksFile } from "@/lib/studentImport";
import CopyButton from "./CopyButton";
import { accessMail } from "./Managers";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const PAGE = 50;
const LINK_CHUNK = 200;
const BULK_CHUNK = 50;
type Operation = "suspend" | "resume" | "group" | "delete";
const fullName = (s: Student) => `${s.firstName} ${s.lastName}`.trim();
type Links = { studentId: string; token: string }[];

/** Élèves d'une organisation : activation, activité, modification et retrait. */
export default function OrgStudents({ organization, onChange, onImport, request = adminRequest, school = false, usage }: { organization: Pick<Organization, "id" | "name">; onChange: () => Promise<void>; onImport: () => void; request?: Requester; school?: boolean; usage?: { id: string; requests: number; share: number }[] }) {
  const [students, setStudents] = useState<Student[] | null>(null);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [state, setState] = useState("");
  const [page, setPage] = useState(0);
  const [link, setLink] = useState<{ email: string; firstName: string; url: string } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groupName, setGroupName] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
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
      && (!state || (state === "suspended" ? s.suspended : state === "waiting" ? !s.active : state === "idle" ? s.active && s.answers === 0 : s.answers > 0))
      && `${s.firstName} ${s.lastName} ${s.firstName} ${s.email}`.toLowerCase().includes(query));
  }, [students, search, group, state]);
  const chosen = (students ?? []).filter((s) => selected.has(s.id));
  const used = useMemo(() => new Map((usage ?? []).map((u) => [u.id, u])), [usage]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const at = Math.min(page, pages - 1);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const refresh = async () => { await Promise.all([load(), onChange()]); };
  const newLink = (s: Student) => {
    if (s.active && !window.confirm(`Créer un lien pour que ${s.email} choisisse un nouveau mot de passe ? L'ancien reste valable tant que l'élève n'a pas utilisé le lien.`)) return;
    void act(async () => {
      const { links } = await request<{ links: Links }>("org-student-links", { organizationId, studentIds: [s.id] });
      setLink({ email: s.email, firstName: s.firstName, url: activationUrl(window.location.origin, links[0].token) });
      await load();
    });
  };
  const linksFor = (list: Student[], question: string) => {
    if (!window.confirm(question)) return;
    void act(async () => {
      const tokens = new Map<string, string>();
      try {
        for (let i = 0; i < list.length; i += LINK_CHUNK) {
          const { links } = await request<{ links: Links }>("org-student-links", { organizationId, studentIds: list.slice(i, i + LINK_CHUNK).map((s) => s.id) });
          for (const l of links) tokens.set(l.studentId, l.token);
        }
      } finally {
        // Même interrompu, les liens déjà créés doivent être remis : ils remplacent les anciens.
        if (tokens.size) {
          const file = linksFile(list.map((s) => ({ ...s, token: tokens.get(s.id) })), window.location.origin);
          downloadFile(`liens-activation-${today()}.xlsx`, file.bytes as BlobPart, file.type);
        }
      }
      await load();
    });
  };
  const allLinks = () => linksFor(waiting, `Créer un nouveau lien pour les ${waiting.length} élèves qui n'ont pas encore activé leur compte ? Les liens déjà distribués à ces élèves ne fonctionneront plus.`);
  const toggle = (ids: string[], on: boolean) => setSelected((current) => { const next = new Set(current); for (const id of ids) { if (on) next.add(id); else next.delete(id); } return next; });
  const bulk = (operation: Operation, list: Student[], extra: object = {}) => void act(async () => {
    let done = 0;
    const failed: { email: string; message: string }[] = [];
    try {
      for (let i = 0; i < list.length; i += BULK_CHUNK) {
        const out = await request<{ done: number; failed: typeof failed }>("org-students-bulk", { organizationId, operation, studentIds: list.slice(i, i + BULK_CHUNK).map((s) => s.id), ...extra });
        done += out.done;
        failed.push(...out.failed);
      }
      setSelected(new Set());
      setGroupName(null);
    } finally { await refresh(); }
    setNotice(`${done} élève${done > 1 ? "s" : ""} ${{ suspend: "suspendu", resume: "réactivé", group: "mis à jour", delete: "supprimé" }[operation]}${done > 1 && operation !== "group" ? "s" : ""}.`);
    if (failed.length) setError(`${failed.length} élève${failed.length > 1 ? "s n'ont" : " n'a"} pas pu être traité${failed.length > 1 ? "s" : ""} : ${failed.slice(0, 3).map((f) => `${f.email} (${f.message})`).join(", ")}`);
  });
  const bulkDelete = (list: Student[]) => {
    const own = list.filter((s) => s.managed).length;
    const parts = [own > 0 && `supprimer DÉFINITIVEMENT ${own} compte${own > 1 ? "s" : ""} avec tous leurs progrès`, own < list.length && `retirer ${list.length - own} compte${list.length - own > 1 ? "s personnels" : " personnel"}, qui rest${list.length - own > 1 ? "ent" : "e"} à l'élève`].filter(Boolean);
    if (window.confirm(`Vous allez ${parts.join(" et ")}. Continuer ?`)) bulk("delete", list);
  };
  const suspend = (list: Student[]) => {
    if (window.confirm(`Suspendre l'accès de ${list.length > 1 ? `${list.length} élèves` : list[0].email} ? Leurs progrès sont conservés et leurs places restent occupées.`)) bulk("suspend", list);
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

  return <>
    {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
    {link && (
      <div role="status" className="adm-success adm-password">
        <span className="adm-row-main">Lien personnel de {link.email}, valable 30 jours et une seule fois : <code className="adm-break">{link.url}</code></span>
        <span className="adm-row-actions"><a className="adm-btn adm-btnlink" href={accessMail(link.email, link.firstName, organization.name, link.url)}>Préparer l'e-mail</a><CopyButton text={link.url} /><button type="button" className="adm-btn" onClick={() => setLink(null)}>Fermer</button></span>
      </div>
    )}
    {notice && <p role="status" className="adm-success">{notice}</p>}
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
          <select className="lexora-admin-input" aria-label="Filtrer par activité" value={state} onChange={(e) => { setState(e.target.value); setPage(0); }}><option value="">Tous les élèves</option><option value="waiting">Compte non activé</option><option value="idle">Activé, sans réponse</option><option value="working">A déjà répondu</option><option value="suspended">Accès suspendu</option></select>
        </div>
        {visible.length === 0 && <p className="lexora-muted adm-flush">Aucun élève ne correspond à cette recherche.</p>}
        {visible.length > 0 && <label className="adm-checkline adm-label"><input type="checkbox" checked={visible.every((s) => selected.has(s.id))} onChange={(e) => toggle(visible.map((s) => s.id), e.target.checked)} />Tout sélectionner ({visible.length})</label>}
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
                  {!school && s.managed && <button type="button" className="adm-btn" disabled={busy} onClick={() => detach(s)}>Retirer en gardant le compte</button>}
                </div>
              </form>
            ) : <>
              <label className="adm-check"><input type="checkbox" aria-label={`Sélectionner ${s.email}`} checked={selected.has(s.id)} onChange={(e) => toggle([s.id], e.target.checked)} /></label>
              <div className="adm-row-main">
                <strong>{fullName(s) || s.email}</strong>
                <span className="lexora-subtle adm-break">{s.email}</span>
                <span className="lexora-subtle">{s.answers > 0 ? `${s.answers.toLocaleString("fr-FR")} réponse${s.answers > 1 ? "s" : ""} · ${Math.round((s.correct / s.answers) * 100)} % justes · vu le ${frDate(s.lastAnswerAt!)}` : "Aucune réponse pour l'instant"}{used.get(s.id) && used.get(s.id)!.requests > 0 && ` · coach IA utilisé à ${used.get(s.id)!.share} % ce mois-ci`}</span>
              </div>
              {s.group && <span className="adm-tag">{s.group}</span>}
              {!s.managed ? <span className="adm-tag" title="L'élève a créé ce compte lui-même : il gère son mot de passe.">Compte personnel</span>
                : s.suspended ? <span className="adm-tag" data-tone="warn">Accès suspendu</span>
                : s.active ? <span className="adm-tag" data-tone="ok">Compte activé</span>
                : <span className="adm-tag" data-tone="warn">{s.linkExpiresAt && s.linkExpiresAt > new Date().toISOString() ? "À activer" : "Lien à renouveler"}</span>}
              <div className="adm-row-actions">
                {s.managed && <button type="button" className="adm-btn" disabled={busy} onClick={() => newLink(s)}>Renvoyer l'accès</button>}
                {s.managed && (s.suspended ? <button type="button" className="adm-btn" disabled={busy} onClick={() => bulk("resume", [s])}>Réactiver</button> : <button type="button" className="adm-btn" disabled={busy} onClick={() => suspend([s])}>Suspendre</button>)}
                <button type="button" className="adm-btn" disabled={busy} onClick={() => setEditing({ id: s.id, firstName: s.firstName, lastName: s.lastName, group: s.group })}>Modifier</button>
                <button type="button" className="adm-btn adm-btn--danger" disabled={busy} aria-label={`${s.managed ? "Supprimer" : "Retirer"} ${s.email}`} onClick={() => bulkDelete([s])}>{s.managed ? "Supprimer" : "Retirer"}</button>
              </div>
            </>}
          </div>
        ))}
        {pages > 1 && <nav className="bank-pager" aria-label="Pagination"><button type="button" className="adm-btn" disabled={at === 0} onClick={() => setPage(at - 1)}>← Précédent</button><span className="lexora-subtle">Page {at + 1} sur {pages}</span><button type="button" className="adm-btn" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Suivant →</button></nav>}
        {chosen.length > 0 && <div className="adm-bulk" role="region" aria-label="Actions sur la sélection">
          <strong>{chosen.length} sélectionné{chosen.length > 1 ? "s" : ""}</strong>
          <div className="adm-row-actions">
            {groupName === null ? <>
              {chosen.some((s) => s.managed) && <button type="button" className="adm-btn" disabled={busy} onClick={() => { const list = chosen.filter((s) => s.managed); linksFor(list, `Créer un lien d'accès pour ${list.length} élève${list.length > 1 ? "s" : ""} et télécharger la liste ? Leurs liens précédents ne fonctionneront plus.`); }}>Renvoyer les accès</button>}
              <button type="button" className="adm-btn" disabled={busy} onClick={() => setGroupName("")}>Changer de classe</button>
              {chosen.some((s) => s.managed && !s.suspended) && <button type="button" className="adm-btn" disabled={busy} onClick={() => suspend(chosen.filter((s) => s.managed && !s.suspended))}>Suspendre</button>}
              {chosen.some((s) => s.suspended) && <button type="button" className="adm-btn" disabled={busy} onClick={() => bulk("resume", chosen.filter((s) => s.suspended))}>Réactiver</button>}
              <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={() => bulkDelete(chosen)}>Supprimer</button>
              <button type="button" className="adm-btn" onClick={() => setSelected(new Set())}>Annuler</button>
            </> : <form className="adm-row-actions" onSubmit={(e) => { e.preventDefault(); bulk("group", chosen, { group: groupName }); }}>
              <input aria-label="Nouvelle classe" placeholder="Nouvelle classe" autoFocus maxLength={80} value={groupName} onChange={(e) => setGroupName(e.target.value)} />
              <button className="adm-btn" disabled={busy}>Enregistrer</button><button type="button" className="adm-btn" onClick={() => setGroupName(null)}>Retour</button>
            </form>}
          </div>
        </div>}
      </>}
    </section>
  </>;
}
