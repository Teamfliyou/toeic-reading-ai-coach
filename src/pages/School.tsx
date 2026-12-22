// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";
import "./lexora.css";
import "@/components/admin/bank.css";
import "@/components/admin/admin.css";
import "./landing.css";
import OrgStudents from "@/components/admin/OrgStudents";
import StudentImport from "@/components/admin/StudentImport";
import { useAuth } from "@/lib/AuthContext";
import { frDate } from "@/lib/organizations";
import { schoolRequest, useSchool } from "@/lib/school";
import { QuoteSummary } from "./Tracking";

/** Espace du responsable : élèves, places et contrat de son établissement. */
export default function SchoolPage() {
  const { signOut } = useAuth();
  const { access, reload } = useSchool();
  const [chosen, setChosen] = useState("");
  const [view, setView] = useState<"students" | "contract">("students");
  const [importing, setImporting] = useState(false);
  const schools = access?.schools ?? [];
  const school = schools.find((s) => s.id === chosen) ?? schools[0];
  const left = school && school.seats !== null ? Math.max(0, school.seats - school.students) : null;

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
            <header>
              <h1>{school.name}</h1>
              {school.endsOn && <p className="lexora-muted">Contrat jusqu'au {frDate(school.endsOn)}</p>}
            </header>
            <div className="adm-stack">
              {schools.length > 1 && <label className="adm-label">Établissement<select className="lexora-admin-input" value={school.id} onChange={(e) => { setChosen(e.target.value); setImporting(false); }}>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
              {!school.open ? <p role="alert" className="lexora-notice adm-flush">L'accès de votre établissement est suspendu. Vos élèves et leurs progrès sont conservés. Contactez Lernoviq pour le rouvrir.</p>
                : importing ? <StudentImport key={school.id} organization={school} request={schoolRequest} places={left} onImported={reload} onClose={() => setImporting(false)} /> : <>
                <div className="adm-orghead">
                  <div className="adm-views" role="group" aria-label="Sections">
                    <button type="button" aria-pressed={view === "students"} onClick={() => setView("students")}>Élèves</button>
                    <button type="button" aria-pressed={view === "contract"} onClick={() => setView("contract")}>Mon contrat</button>
                  </div>
                  <span className="lexora-subtle">{school.seats === null ? `${school.students} élèves inscrits` : `${school.students} place${school.students > 1 ? "s" : ""} sur ${school.seats} utilisée${school.students > 1 ? "s" : ""}`}</span>
                  <button type="button" className="lexora-primary adm-push" disabled={left === 0} onClick={() => setImporting(true)}>Importer des élèves</button>
                </div>
                {view === "students" ? <OrgStudents key={school.id} school organization={school} request={schoolRequest} onChange={reload} onImport={() => setImporting(true)} />
                  : school.quote ? <div className="track"><QuoteSummary quote={school.quote} /></div> : <section className="lexora-card"><p className="lexora-muted adm-flush">Votre devis n'est pas disponible en ligne. Demandez-le à Lernoviq.</p></section>}
              </>}
            </div>
          </>}
      </main>
    </div>
  );
}
