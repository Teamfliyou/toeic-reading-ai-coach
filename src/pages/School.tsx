// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";
import "./lexora.css";
import "@/components/admin/bank.css";
import "@/components/admin/admin.css";
import "./landing.css";
import Managers from "@/components/admin/Managers";
import OrgStudents from "@/components/admin/OrgStudents";
import StudentImport from "@/components/admin/StudentImport";
import SchoolContract from "@/components/school/SchoolContract";
import SchoolOverviewPanel, { duePayments, type SchoolView } from "@/components/school/SchoolOverviewPanel";
import SchoolPayments from "@/components/school/SchoolPayments";
import { useAuth } from "@/lib/AuthContext";
import { frDate } from "@/lib/organizations";
import { schoolRequest, useSchool, type SchoolOverview } from "@/lib/school";

const VIEWS: Record<SchoolView, string> = { overview: "Vue d'ensemble", students: "Élèves", payments: "Paiements", contract: "Devis et contrat", managers: "Responsables" };

/** Espace du responsable : élèves, consommation, paiements, contrat et collègues de son établissement. */
export default function SchoolPage() {
  const { signOut } = useAuth();
  const { access, reload } = useSchool();
  const [chosen, setChosen] = useState("");
  const [view, setView] = useState<SchoolView>("overview");
  const [importing, setImporting] = useState(false);
  const schools = access?.schools ?? [];
  const school = schools.find((s) => s.id === chosen) ?? schools[0];
  const left = school && school.seats !== null ? Math.max(0, school.seats - school.students) : null;

  const [data, setData] = useState<{ id: string; value: SchoolOverview } | null>(null);
  const [error, setError] = useState("");
  const id = school?.open ? school.id : "";
  const loadData = useCallback(async () => {
    if (!id) return;
    setError("");
    try { setData({ id, value: await schoolRequest<SchoolOverview>("overview", { organizationId: id }) }); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [id]);
  useEffect(() => { void loadData(); }, [loadData]);
  const refresh = useCallback(async () => { await Promise.all([reload(), loadData()]); }, [reload, loadData]);
  const info = data && data.id === id ? data.value : null;
  const go = (next: SchoolView) => { setView(next); window.scrollTo(0, 0); };
  const late = info ? duePayments(info).filter((p) => p.state === "late").length : 0;
  const proposals = info ? info.requests.filter((r) => r.state === "proposal").length : 0;
  const badge = (key: SchoolView) => (key === "payments" ? late : key === "contract" ? proposals : 0);

  return (
    <div className="lexora-page adm adm--school">
      <header className="site-head"><div className="lexora-shell">
        <a className="lexora-brand" href="#/ecole"><span className="lexora-mark">L</span><span>Lernoviq</span></a>
        <div className="site-account" style={{ marginLeft: "auto" }}><a className="site-login" href="#/">Voir les exercices</a><button type="button" className="lexora-secondary" onClick={() => { void signOut(); window.location.hash = "#/"; }}>Se déconnecter</button></div>
      </div></header>
      <main className="adm-main">
        {!access ? <div className="adm-stack"><p className="lexora-muted adm-flush" role="status">Chargement de votre espace…</p><div><button type="button" className="adm-btn" onClick={() => void reload()}>Réessayer</button></div></div>
          : !school ? <><h1 className="lexora-heading">Aucun établissement</h1><p className="lexora-muted">Ce compte ne gère pas d'établissement. Vérifiez que vous utilisez la bonne adresse e-mail.</p><a className="lexora-secondary" href="#/">Retour à l'accueil</a></>
          : <>
            <header className="adm-orghead">
              <div className="adm-row-main"><h1>{school.name}</h1>
              {school.endsOn && <p className="lexora-muted">Contrat jusqu'au {frDate(school.endsOn)}</p>}</div>
              {school.open && !importing && view === "students" && <><span className="lexora-subtle">{school.seats === null ? `${school.students} élèves inscrits` : `${school.students} place${school.students > 1 ? "s" : ""} sur ${school.seats} utilisée${school.students > 1 ? "s" : ""}`}</span>
                {school.students > 0 && <button type="button" className="lexora-primary adm-push" disabled={left === 0} onClick={() => setImporting(true)}>Importer des élèves</button>}</>}
            </header>
            <div className="adm-stack">
              {schools.length > 1 && <label className="adm-label">Établissement<select className="lexora-admin-input" value={school.id} onChange={(e) => { setChosen(e.target.value); setImporting(false); }}>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
              {!school.open ? <p role="alert" className="lexora-notice adm-flush">L'accès de votre établissement est suspendu. Vos élèves et leurs progrès sont conservés. Contactez Lernoviq pour le rouvrir.</p>
                : importing ? <StudentImport key={school.id} organization={school} request={schoolRequest} places={left} onImported={refresh} onClose={() => setImporting(false)} /> : <>
                <div className="adm-orghead">
                  <div className="adm-views" role="group" aria-label="Sections">
                    {(Object.keys(VIEWS) as SchoolView[]).map((key) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{VIEWS[key]}{badge(key) > 0 && <span className="adm-count">{badge(key)}</span>}</button>)}
                  </div>
                </div>
                {error && <div role="alert" className="lexora-notice adm-flush adm-orghead"><span className="adm-row-main">{error}</span><button type="button" className="adm-btn" onClick={() => void loadData()}>Réessayer</button></div>}
                {view === "students" ? <OrgStudents key={school.id} school organization={school} request={schoolRequest} usage={info?.students} onChange={refresh} onImport={() => setImporting(true)} />
                  : view === "managers" ? <Managers key={school.id} organization={school} request={schoolRequest} />
                  : !info ? !error && <p className="lexora-muted adm-flush" role="status">Chargement…</p>
                  : view === "overview" ? <SchoolOverviewPanel school={school} data={info} onGo={go} onImport={() => setImporting(true)} />
                  : view === "payments" ? <SchoolPayments school={school} data={info} onChange={refresh} />
                  : <SchoolContract key={school.id} school={school} data={info} onChange={refresh} />}
              </>}
            </div>
          </>}
      </main>
    </div>
  );
}
