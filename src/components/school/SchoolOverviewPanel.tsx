// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { contractAlert, euros, frDate } from "@/lib/organizations";
import type { School, SchoolOverview } from "@/lib/school";

export type SchoolView = "overview" | "students" | "payments" | "contract" | "managers";
const n = (value: number, word: string) => `${value.toLocaleString("fr-FR")} ${word}${value > 1 ? "s" : ""}`;
/** Paiements restant à faire, du plus ancien au plus récent. */
export const duePayments = (o: SchoolOverview) => o.payments.filter((p) => p.state === "late" || p.state === "pending").sort((a, b) => a.dueOn.localeCompare(b.dueOn));

/** Ce que le responsable doit savoir en arrivant : actions en attente, places, consommation et prochain paiement. */
export default function SchoolOverviewPanel({ school, data, onGo, onImport }: { school: School; data: SchoolOverview; onGo: (view: SchoolView) => void; onImport: () => void }) {
  const due = duePayments(data);
  const late = due.filter((p) => p.state === "late");
  const total = (list: { amountCents: number }[]) => list.reduce((sum, p) => sum + p.amountCents, 0);
  const paid = data.payments.filter((p) => p.state === "paid");
  const declared = data.payments.filter((p) => p.state === "declared");
  const proposal = data.requests.find((r) => r.state === "proposal");
  const ending = contractAlert({ status: "active", endsOn: school.endsOn });
  const full = school.seats !== null && school.students >= school.seats;
  const todo: { text: string; action: string; run: () => void; warn?: boolean }[] = [];
  if (late.length) todo.push({ text: `${n(late.length, "paiement")} en retard, pour ${euros(total(late))}.`, action: "Voir les paiements", run: () => onGo("payments"), warn: true });
  if (proposal) todo.push({ text: "Un devis attend votre validation.", action: "Voir le devis", run: () => onGo("contract") });
  if (ending) todo.push({ text: `${ending}.`, action: "Renouveler", run: () => onGo("contract"), warn: true });
  if (school.students === 0) todo.push({ text: "Aucun élève n'est encore inscrit.", action: "Importer des élèves", run: onImport });
  else if (full && data.extend) todo.push({ text: "Toutes vos places sont utilisées.", action: "Ajouter des places", run: () => onGo("contract") });

  return <>
    {todo.length > 0 && <section className="lexora-card" aria-label="À faire">
      <h2>À faire</h2>
      {todo.map((t) => <div key={t.text} className="adm-row"><div className="adm-row-main"><span className={t.warn ? "adm-alert adm-alert--big" : undefined}>{t.text}</span></div><button type="button" className="lexora-secondary" onClick={t.run}>{t.action}</button></div>)}
    </section>}
    <div className="adm-stats adm-stats--4">
      <div className="adm-stat"><strong>{school.students.toLocaleString("fr-FR")}{school.seats !== null && ` / ${school.seats.toLocaleString("fr-FR")}`}</strong><span>{school.seats === null ? "élèves inscrits" : "places utilisées"}</span></div>
      <div className="adm-stat"><strong>{data.usage.activeStudents.toLocaleString("fr-FR")}</strong><span>{data.usage.activeStudents > 1 ? "élèves actifs" : "élève actif"} ce mois-ci</span></div>
      <div className="adm-stat"><strong>{data.usage.answers.toLocaleString("fr-FR")}</strong><span>{data.usage.answers > 1 ? "réponses" : "réponse"} aux exercices ce mois-ci</span></div>
      <div className="adm-stat"><strong>{data.usage.share} %</strong><span>du coach IA utilisé ce mois-ci</span><small>{n(data.usage.requests, "demande")} à l'IA</small></div>
    </div>
    <section className="lexora-card" aria-label="Contrat et paiements">
      <h2>Contrat et paiements</h2>
      <div className="adm-row">
        <div className="adm-row-main"><strong>{school.quote ? `${euros(school.quote.unitCents)}${school.quote.vatPct > 0 ? " HT" : ""} par élève et par mois` : "Contrat"}</strong><span className="lexora-subtle">{school.endsOn ? `Jusqu'au ${frDate(school.endsOn)}` : "Sans date de fin"}{school.quote && ` · devis ${school.quote.number}`}</span></div>
        <button type="button" className="adm-btn" onClick={() => onGo("contract")}>Voir le contrat</button>
      </div>
      <div className="adm-row">
        <div className="adm-row-main"><strong>{due[0] ? `Prochain paiement : ${euros(due[0].amountCents)} avant le ${frDate(due[0].dueOn)}` : declared.length ? "Vos paiements sont en cours de vérification" : data.payments.length ? "Tout est payé" : "Aucun paiement demandé"}</strong>
          {data.payments.length > 0 && <span className="lexora-subtle">{euros(total(paid))} reçus sur {euros(total(data.payments))}{declared.length > 0 && ` · ${euros(total(declared))} en vérification`}</span>}</div>
        {data.payments.length > 0 && <button type="button" className="adm-btn" onClick={() => onGo("payments")}>Voir les paiements</button>}
      </div>
    </section>
  </>;
}
