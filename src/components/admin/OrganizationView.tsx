// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";
import { BILLING_LABELS, STATUS_LABELS, billingOf, contractAlert, type Organization } from "@/lib/organizations";
import type { OrgSection } from "@/lib/overview";
import Managers from "./Managers";
import { plural } from "./OrganizationsTab";
import OrgAccess from "./OrgAccess";
import OrgDetails from "./OrgDetails";
import OrgLimits from "./OrgLimits";
import OrgPayments from "./OrgPayments";
import OrgStudents from "./OrgStudents";
import StudentImport from "./StudentImport";

const VIEWS: Record<OrgSection, string> = { students: "Élèves", payments: "Paiements", limits: "Consommation et limites", access: "Accès et responsables", details: "Fiche et contrat" };

/** Fiche d'une organisation : élèves, paiements, contact et contrat. */
export default function OrganizationView({ organization, start = "students", onBack, onChange }: { organization: Organization; start?: OrgSection; onBack: () => void; onChange: () => Promise<void> }) {
  const [view, setView] = useState<OrgSection>(start);
  const [importing, setImporting] = useState(false);
  if (importing) return <StudentImport organization={organization} onImported={onChange} onClose={() => setImporting(false)} />;

  const state = billingOf(organization);
  const alert = contractAlert(organization);
  const over = organization.seats !== null && organization.students > organization.seats;
  return (
    <div className="adm-stack">
      <div><button type="button" className="adm-back" onClick={onBack}>← Toutes les organisations</button></div>
      <section className="lexora-card adm-orghead">
        <span className="adm-avatar adm-avatar--big" aria-hidden="true">{organization.name[0].toUpperCase()}</span>
        <div className="adm-row-main">
          <h2 className="adm-flush">{organization.name}</h2>
          <span className="lexora-subtle">{organization.seats ? `${organization.students} / ${plural(organization.seats, "place")}` : plural(organization.students, "élève")}{organization.groups > 0 && ` · ${plural(organization.groups, "classe")}`} · créée le {new Date(organization.createdAt).toLocaleDateString("fr-FR")}</span>
          <span className="adm-tags">
            <span className="adm-tag" data-tone={organization.status === "paused" || organization.status === "ended" ? "warn" : undefined}>{STATUS_LABELS[organization.status]}</span>
            <span className="adm-tag" data-tone={state === "late" || state === "declared" ? "warn" : state === "paid" ? "ok" : undefined}>{BILLING_LABELS[state]}</span>
            {over && <span className="adm-tag" data-tone="warn">Places dépassées</span>}
            {alert && <span className="adm-tag" data-tone="warn">{alert}</span>}
          </span>
        </div>
        <button type="button" className="lexora-primary" onClick={() => setImporting(true)}>Importer des élèves</button>
      </section>
      <div className="adm-views" role="group" aria-label="Sections de l'organisation">
        {(Object.keys(VIEWS) as OrgSection[]).map((key) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{VIEWS[key]}</button>)}
      </div>
      {view === "students" && <OrgStudents organization={organization} onChange={onChange} onImport={() => setImporting(true)} />}
      {view === "access" && <><OrgAccess organization={organization} onChange={onChange} /><Managers organization={organization} /></>}
      {view === "limits" && <OrgLimits organizationId={organization.id} />}
      {view === "payments" && <OrgPayments organization={organization} onChange={onChange} />}
      {view === "details" && <OrgDetails organization={organization} onChange={onChange} onDeleted={async () => { await onChange(); onBack(); }} />}
    </div>
  );
}
