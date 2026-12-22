// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useEffect, useMemo, useState } from "react";
import { adminRequest } from "@/lib/bank/api";
import type { Requester } from "@/lib/school";
import { downloadFile } from "@/lib/bank/template";
import { FIELD_LABELS, IMPORT_CHUNK, linksFile, readStudentBytes, readStudentText, templateFile, toStudents, type StudentField, type StudentMapping, type StudentResult, type StudentTable } from "@/lib/studentImport";
import { activationUrl } from "@/lib/activation";
import type { Organization } from "@/lib/organizations";
import CopyButton from "./CopyButton";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const FIELDS: StudentField[] = ["firstName", "lastName", "email", "group"];
const PREVIEW = 8;
const slug = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "organisation";

/** Import d'une liste d'élèves : fichier ou texte collé, vérification, création des comptes, liens d'activation. */
export default function StudentImport({ organization, onImported, onClose, request = adminRequest, places }: { organization: Pick<Organization, "id" | "name">; onImported: () => Promise<void>; onClose: () => void; request?: Requester; places?: number | null }) {
  const [table, setTable] = useState<StudentTable | null>(null);
  const [mapping, setMapping] = useState<StudentMapping | null>(null);
  const [pasted, setPasted] = useState("");
  const [over, setOver] = useState(false);
  const [results, setResults] = useState<StudentResult[]>([]);
  const [phase, setPhase] = useState<"choose" | "check" | "running" | "done">("choose");
  const [downloaded, setDownloaded] = useState(false);
  const [error, setError] = useState("");

  const students = useMemo(() => (table && mapping ? toStudents(table, mapping) : []), [table, mapping]);
  const valid = useMemo(() => students.filter((s) => !s.problem), [students]);
  const invalid = useMemo(() => students.filter((s) => s.problem), [students]);
  const created = results.filter((r) => r.status === "created");
  const failed = results.filter((r) => r.status === "error");
  const attached = results.length - created.length - failed.length;
  const unsaved = phase === "running" || (created.length > 0 && !downloaded);

  // Les liens ne sont affichés qu'une fois : on prévient avant de quitter la page.
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  function open(read: () => StudentTable) {
    setError("");
    try {
      const next = read();
      setTable(next);
      setMapping(next.mapping);
      setPhase("check");
    } catch (e) {
      setError(message(e));
    }
  }
  async function openFile(file: File | undefined) {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    open(() => readStudentBytes(file.name, bytes));
  }

  async function run(rows: { firstName: string; lastName: string; email: string; group: string }[], previous: StudentResult[]) {
    setPhase("running");
    setError("");
    setDownloaded(false);
    let all = previous;
    setResults(all);
    try {
      for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
        const chunk = rows.slice(i, i + IMPORT_CHUNK).map(({ firstName, lastName, email, group }) => ({ firstName, lastName, email, group }));
        try {
          // Pas de nouvel essai automatique : un bloc rejoué ne redonnerait pas les liens.
          const response = await request<{ results: StudentResult[] }>("org-import", { organizationId: organization.id, students: chunk });
          all = [...all, ...response.results];
        } catch (e) {
          all = [...all, ...rows.slice(i).map((r) => ({ firstName: r.firstName, lastName: r.lastName, email: r.email, group: r.group, status: "error" as const, message: "Non traité" }))];
          setError(`Import interrompu : ${message(e)}`);
          break;
        } finally {
          setResults(all);
        }
      }
    } finally {
      setPhase("done");
      await onImported();
    }
  }
  function download() {
    const file = linksFile(created, window.location.origin);
    downloadFile(`liens-activation-${slug(organization.name)}.xlsx`, file.bytes as BlobPart, file.type);
    setDownloaded(true);
  }
  function close() {
    if (unsaved && !window.confirm("Vous n'avez pas téléchargé les liens d'activation : ils ne seront plus affichés (vous pourrez en créer de nouveaux). Quitter quand même ?")) return;
    onClose();
  }

  const total = valid.length;
  const short = typeof places === "number" && valid.length > places;
  const progress = total ? Math.min(100, Math.round((results.length / total) * 100)) : 0;
  return (
    <div className="adm-stack">
      {phase !== "running" && <div><button type="button" className="adm-back" onClick={close}>← {organization.name}</button></div>}
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}

      {phase === "choose" && (
        <section className="lexora-card adm-stack">
          <div><h2>Importer des élèves</h2><p className="lexora-muted adm-flush">Une ligne par élève, avec au minimum son adresse e-mail. Les colonnes prénom, nom et classe sont reconnues automatiquement.</p></div>
          <label className="adm-drop" data-over={over} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void openFile(e.dataTransfer.files[0]); }}>
            <strong>Déposez votre fichier ici</strong>
            <span className="lexora-subtle">ou cliquez pour le choisir · Excel (.xlsx) ou CSV</span>
            <input type="file" accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => { void openFile(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          <div><button type="button" className="adm-btn" onClick={() => { const f = templateFile(); downloadFile("modele-eleves.xlsx", f.bytes as BlobPart, f.type); }}>Télécharger un modèle Excel</button></div>
          <label className="adm-label">Ou collez la liste depuis Excel ou Google Sheets
            <textarea className="lexora-admin-input" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"Prénom\tNom\tE-mail\tClasse"} />
          </label>
          <div><button type="button" className="lexora-secondary" disabled={!pasted.trim()} onClick={() => open(() => readStudentText(pasted))}>Vérifier la liste collée</button></div>
        </section>
      )}

      {phase === "check" && table && mapping && (
        <section className="lexora-card adm-stack">
          <div><h2>Vérifier la liste</h2><p className="lexora-muted adm-flush">{valid.length} élève{valid.length > 1 ? "s" : ""} à importer{invalid.length > 0 && ` · ${invalid.length} ligne${invalid.length > 1 ? "s" : ""} ignorée${invalid.length > 1 ? "s" : ""}`}</p></div>
          <div className="adm-mapping">
            {FIELDS.map((field) => (
              <label key={field} className="adm-label">{FIELD_LABELS[field]}
                <select className="lexora-admin-input" value={mapping[field]} onChange={(e) => setMapping({ ...mapping, [field]: Number(e.target.value) })}>
                  {field !== "email" && <option value={-1}>Aucune colonne</option>}
                  {table.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          {valid.length > 0 && (
            <div className="adm-tablewrap">
              <table className="adm-table">
                <thead><tr>{FIELDS.map((f) => <th key={f} scope="col">{FIELD_LABELS[f]}</th>)}</tr></thead>
                <tbody>{valid.slice(0, PREVIEW).map((s) => <tr key={s.n}>{FIELDS.map((f) => <td key={f}>{s[f] || "—"}</td>)}</tr>)}</tbody>
              </table>
              {valid.length > PREVIEW && <p className="lexora-subtle adm-more">et {valid.length - PREVIEW} autres</p>}
            </div>
          )}
          {invalid.length > 0 && (
            <details className="adm-details" open={invalid.length <= 5}>
              <summary>Lignes ignorées ({invalid.length})</summary>
              <ul>{invalid.slice(0, 100).map((s) => <li key={s.n}>Ligne {s.n} : {s.problem}{s.email && ` (${s.email})`}</li>)}</ul>
            </details>
          )}
          <p className="lexora-subtle adm-flush">Chaque nouvel élève reçoit un lien personnel pour choisir lui-même son mot de passe. Aucun e-mail n'est envoyé : vous téléchargerez les liens pour les distribuer. {places === undefined ? "Un élève déjà inscrit est simplement rattaché à l'organisation." : "Si un élève a déjà un compte Lernoviq, contactez-nous pour le rattacher."}</p>
          {short && <p role="alert" className="lexora-notice adm-flush">Il vous reste {places} place{places! > 1 ? "s" : ""} pour {valid.length} élèves. Réduisez la liste, ou contactez Lernoviq pour ajouter des places.</p>}
          <div className="adm-actions">
            <button type="button" className="lexora-secondary" onClick={() => { setTable(null); setPhase("choose"); }}>Changer de liste</button>
            <button type="button" className="lexora-primary" disabled={!valid.length || short} onClick={() => run(valid, [])}>Importer {valid.length} élève{valid.length > 1 ? "s" : ""}</button>
          </div>
        </section>
      )}

      {phase === "running" && (
        <section className="lexora-card" role="status">
          <h2>Création des comptes…</h2>
          <div className="bank-progress" role="progressbar" aria-label="Avancement de l'import" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div style={{ width: `${progress}%` }} /></div>
          <p className="lexora-muted adm-flush">{Math.min(results.length, total)} sur {total}. Gardez cette page ouverte.</p>
        </section>
      )}

      {phase === "done" && <>
        <div className="adm-stats">
          <div className="adm-stat" data-tone="lime"><strong>{created.length}</strong><span>compte{created.length > 1 ? "s" : ""} créé{created.length > 1 ? "s" : ""}</span></div>
          <div className="adm-stat"><strong>{attached}</strong><span>déjà inscrit{attached > 1 ? "s" : ""}</span></div>
          <div className="adm-stat" data-tone={failed.length ? "warn" : undefined}><strong>{failed.length}</strong><span>en erreur</span></div>
        </div>
        {created.length > 0 && (
          <section className="lexora-card adm-stack">
            <div><h2>Liens d'activation à distribuer</h2><p className="lexora-muted adm-flush">Donnez à chaque élève son propre lien : il y choisira son mot de passe. Un lien est valable 30 jours et une seule fois. Téléchargez ce fichier maintenant, les liens ne seront plus affichés.</p></div>
            <div><button type="button" className="lexora-primary" onClick={download}>{downloaded ? "Télécharger à nouveau" : "Télécharger les liens (Excel)"}</button></div>
            <div className="adm-tablewrap adm-scroll" tabIndex={0} role="region" aria-label="Liens d'activation">
              <table className="adm-table">
                <thead><tr><th scope="col">Élève</th><th scope="col">Adresse e-mail</th><th scope="col">Lien personnel</th></tr></thead>
                <tbody>{created.map((r) => <tr key={r.email}><td>{`${r.firstName} ${r.lastName}`.trim() || "—"}</td><td>{r.email}</td><td><CopyButton text={activationUrl(window.location.origin, r.token ?? "")} /></td></tr>)}</tbody>
              </table>
            </div>
          </section>
        )}
        {failed.length > 0 && (
          <section className="lexora-card adm-stack">
            <h2 className="adm-flush">Élèves non importés</h2>
            <ul className="adm-list">{failed.slice(0, 100).map((r) => <li key={r.email}><strong>{r.email}</strong> : {r.message}</li>)}</ul>
            <div><button type="button" className="lexora-secondary" onClick={() => run(failed, results.filter((r) => r.status !== "error"))}>Réessayer ces élèves</button></div>
          </section>
        )}
        <div><button type="button" className="lexora-secondary" onClick={close}>Voir les élèves</button></div>
      </>}
    </div>
  );
}
