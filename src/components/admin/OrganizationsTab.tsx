// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import StudentImport from "./StudentImport";

export interface Organization { id: string; name: string; createdAt: string; students: number; groups: number }
interface Student { id: string; email: string; firstName: string; lastName: string; group: string; managed: boolean }
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, word: string) => `${n.toLocaleString("fr-FR")} ${word}${n > 1 ? "s" : ""}`;
const PAGE = 50;

/** Organisations clientes : liste, puis fiche d'une organisation avec ses élèves. */
export default function OrganizationsTab() {
  const [organizations, setOrganizations] = useState<Organization[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setOrganizations((await adminRequest<{ organizations: Organization[] }>("org-list")).organizations);
    } catch (e) {
      setOrganizations((current) => current ?? []);
      setError(message(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { organization } = await adminRequest<{ organization: Organization }>("org-create", { name });
      setName("");
      await load();
      setSelected(organization.id);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const current = organizations?.find((o) => o.id === selected);
  if (current) return <OrganizationView key={current.id} organization={current} onBack={() => setSelected(null)} onChange={load} />;

  return (
    <div className="adm-stack">
      <form className="lexora-card adm-inline" onSubmit={create}>
        <label>Nouvelle organisation
          <input className="lexora-admin-input" required minLength={2} maxLength={120} placeholder="Ex : Lycée Pasteur, IUT de Lille…" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="lexora-primary" disabled={busy}>{busy ? "Création…" : "Créer"}</button>
      </form>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {organizations === null ? <p className="lexora-muted" role="status">Chargement…</p> : organizations.length === 0 ? (
        !error && <section className="lexora-card adm-empty"><h2>Aucune organisation</h2><p className="lexora-muted">Créez une école ou une entreprise ci-dessus, puis importez la liste de ses élèves : leurs comptes sont créés automatiquement.</p></section>
      ) : (
        <div className="adm-orgs">
          {organizations.map((o) => (
            <button key={o.id} type="button" className="adm-org" onClick={() => { setError(""); setSelected(o.id); }}>
              <span className="adm-avatar" aria-hidden="true">{o.name[0].toUpperCase()}</span>
              <strong>{o.name}</strong>
              <span className="lexora-subtle">{plural(o.students, "élève")}{o.groups > 0 && ` · ${plural(o.groups, "classe")}`}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function OrganizationView({ organization, onBack, onChange }: { organization: Organization; onBack: () => void; onChange: () => Promise<void> }) {
  const [students, setStudents] = useState<Student[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(organization.name);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [page, setPage] = useState(0);
  const [password, setPassword] = useState<{ email: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const organizationId = organization.id;

  const load = useCallback(async () => {
    try {
      setStudents((await adminRequest<{ students: Student[] }>("org-students", { organizationId })).students);
    } catch (e) {
      setStudents((current) => current ?? []);
      setError(message(e));
    }
  }, [organizationId]);
  useEffect(() => { void load(); }, [load]);
  const refresh = useCallback(async () => { await Promise.all([load(), onChange()]); }, [load, onChange]);

  const groups = useMemo(() => [...new Set((students ?? []).map((s) => s.group).filter(Boolean))], [students]);
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (students ?? []).filter((s) => (!group || s.group === group) && `${s.firstName} ${s.lastName} ${s.firstName} ${s.email}`.toLowerCase().includes(query));
  }, [students, search, group]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const at = Math.min(page, pages - 1);

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const rename = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => { await adminRequest("org-rename", { organizationId, name }); await onChange(); setRenaming(false); });
  };
  const remove = () => {
    if (!window.confirm(`Supprimer « ${organization.name} » ? La liste des élèves rattachés sera perdue ; leurs comptes et leurs progrès sont conservés.`)) return;
    void act(async () => { await adminRequest("org-delete", { organizationId }); await onChange(); onBack(); });
  };
  const resetPassword = (s: Student) => {
    if (!window.confirm(`Donner un nouveau mot de passe à ${s.email} ? L'ancien ne fonctionnera plus.`)) return;
    void act(async () => {
      const { student } = await adminRequest<{ student: { password: string } }>("org-student-password", { organizationId, studentId: s.id });
      setPassword({ email: s.email, value: student.password });
    });
  };
  const detach = (s: Student) => {
    if (!window.confirm(`Retirer ${s.email} de « ${organization.name} » ? Son compte et ses progrès sont conservés.`)) return;
    void act(async () => { await adminRequest("org-student-remove", { organizationId, studentId: s.id }); await refresh(); });
  };

  if (importing) return <StudentImport organization={organization} onImported={refresh} onClose={() => setImporting(false)} />;

  return (
    <div className="adm-stack">
      <div><button type="button" className="adm-back" onClick={onBack}>← Toutes les organisations</button></div>
      <section className="lexora-card adm-orghead">
        <span className="adm-avatar adm-avatar--big" aria-hidden="true">{organization.name[0].toUpperCase()}</span>
        {renaming ? (
          <form className="adm-inline adm-row-main" onSubmit={rename}>
            <label>Nom de l'organisation<input className="lexora-admin-input" autoFocus required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <button className="lexora-primary" disabled={busy}>Enregistrer</button>
            <button type="button" className="lexora-secondary" onClick={() => { setRenaming(false); setName(organization.name); }}>Annuler</button>
          </form>
        ) : <>
          <div className="adm-row-main">
            <h2 className="adm-flush">{organization.name}</h2>
            <span className="lexora-subtle">{plural(organization.students, "élève")}{organization.groups > 0 && ` · ${plural(organization.groups, "classe")}`} · créée le {new Date(organization.createdAt).toLocaleDateString("fr-FR")}</span>
          </div>
          <div className="adm-row-actions">
            <button type="button" className="adm-btn" disabled={busy} onClick={() => setRenaming(true)}>Renommer</button>
            <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={remove}>Supprimer</button>
            <button type="button" className="lexora-primary" onClick={() => setImporting(true)}>Importer des élèves</button>
          </div>
        </>}
      </section>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {password && (
        <div role="status" className="adm-success adm-password">
          <span>Nouveau mot de passe de {password.email} : <code>{password.value}</code><br />Notez-le maintenant, il ne sera plus affiché.</span>
          <button type="button" className="adm-btn" onClick={() => setPassword(null)}>Fermer</button>
        </div>
      )}
      <section className="lexora-card" aria-label="Élèves">
        {students === null ? <p className="lexora-muted adm-flush" role="status">Chargement des élèves…</p> : students.length === 0 ? (
          <div className="adm-empty"><h2>Aucun élève pour l'instant</h2><p className="lexora-muted">Importez une liste Excel ou CSV avec le nom et l'adresse e-mail de chaque élève.</p><button type="button" className="lexora-primary" onClick={() => setImporting(true)}>Importer des élèves</button></div>
        ) : <>
          <div className="adm-filters" role="search">
            <input className="lexora-admin-input" type="search" aria-label="Rechercher un élève" placeholder="Rechercher un nom ou un e-mail…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            {groups.length > 0 && <select className="lexora-admin-input" aria-label="Filtrer par classe" value={group} onChange={(e) => { setGroup(e.target.value); setPage(0); }}><option value="">Toutes les classes</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>}
          </div>
          {visible.length === 0 && <p className="lexora-muted adm-flush">Aucun élève ne correspond à cette recherche.</p>}
          {visible.slice(at * PAGE, (at + 1) * PAGE).map((s) => (
            <div key={s.id} className="adm-row">
              <div className="adm-row-main">
                <strong>{`${s.firstName} ${s.lastName}`.trim() || s.email}</strong>
                <span className="lexora-subtle adm-break">{s.email}</span>
              </div>
              {s.group && <span className="adm-tag">{s.group}</span>}
              <div className="adm-row-actions">
                {s.managed ? <button type="button" className="adm-btn" disabled={busy} onClick={() => resetPassword(s)}>Nouveau mot de passe</button> : <span className="adm-tag" title="L'élève a créé ce compte lui-même : il gère son mot de passe.">Compte personnel</span>}
                <button type="button" className="adm-btn" disabled={busy} onClick={() => detach(s)}>Retirer</button>
              </div>
            </div>
          ))}
          {pages > 1 && <nav className="bank-pager" aria-label="Pagination"><button type="button" className="adm-btn" disabled={at === 0} onClick={() => setPage(at - 1)}>← Précédent</button><span className="lexora-subtle">Page {at + 1} sur {pages}</span><button type="button" className="adm-btn" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Suivant →</button></nav>}
        </>}
      </section>
    </div>
  );
}
