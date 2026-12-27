// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { BILLING_LABELS, STATUS_LABELS, billingOf, contractAlert, euros } from "@/lib/organizations";
import { expiring, isOpen, needsBilling, type AdminOverview, type OrgRow, type OrgSection } from "@/lib/overview";
import { priceSummary } from "@/lib/school";
import type { PaymentFilter } from "./PaymentsTab";

const n = (value: number, one: string, many = `${one}s`) => `${value.toLocaleString("fr-FR")} ${value > 1 ? many : one}`;
interface Props { data: AdminOverview; onOpen: (id: string, section: OrgSection) => void; onQuotes: () => void; onBank: () => void; onPayments: (filter: PaymentFilter) => void }

/** Accueil de l'administration : ce qui attend une réponse, l'argent, puis chaque organisation en une ligne. */
export default function OverviewTab({ data, onOpen, onQuotes, onBank, onPayments }: Props) {
  const { organizations: orgs, payments } = data;
  const of = (state: PaymentFilter) => payments.filter((p) => p.state === state);
  const total = (state: PaymentFilter) => of(state).reduce((sum, p) => sum + p.amountCents, 0);
  const [declared, late] = [of("declared"), of("late")];
  const todo: { key: string; text: string; detail?: string; action: string; run: () => void; main?: boolean }[] = [];
  if (data.requests) todo.push({ key: "requests", text: n(data.requests, "demande de devis à traiter", "demandes de devis à traiter"), action: "Répondre", run: onQuotes, main: true });
  if (declared.length) todo.push({ key: "declared", text: n(declared.length, "paiement signalé par une école", "paiements signalés par des écoles"), detail: `${euros(total("declared"))} à vérifier sur votre compte bancaire`, action: "Vérifier", run: () => onPayments("declared"), main: true });
  if (late.length) todo.push({ key: "late", text: n(late.length, "paiement en retard", "paiements en retard"), detail: euros(total("late")), action: "Relancer", run: () => onPayments("late") });
  if (data.bankMissing) todo.push({ key: "bank", text: "Vos coordonnées bancaires manquent", detail: "Les écoles ne savent pas où faire leur virement", action: "Les ajouter", run: onBank });
  for (const o of orgs.filter(needsBilling)) todo.push({ key: `bill-${o.id}`, text: `${o.name} : devis accepté, aucun paiement prévu`, action: "Créer les paiements", run: () => onOpen(o.id, "payments") });
  for (const o of orgs.filter(expiring)) todo.push({ key: `end-${o.id}`, text: `${o.name} : ${contractAlert(o).toLowerCase()}`, action: "Voir la fiche", run: () => onOpen(o.id, "details") });
  const share = data.siteEffectiveCents ? Math.min(100, (data.siteSpentCents / data.siteEffectiveCents) * 100) : 0;
  return (
    <div className="adm-stack">
      <section className="lexora-card" aria-label="À faire">
        <h2>À faire</h2>
        {todo.length === 0 && <p className="lexora-muted adm-flush">Rien ne vous attend pour le moment.</p>}
        {todo.map((t) => <div key={t.key} className="adm-row"><div className="adm-row-main"><strong className="adm-break">{t.text}</strong>{t.detail && <span className="lexora-subtle">{t.detail}</span>}</div><button type="button" className={t.main ? "lexora-primary" : "lexora-secondary"} onClick={t.run}>{t.action}</button></div>)}
        {data.waiting > 0 && <p className="lexora-subtle" style={{ margin: "14px 0 0" }}>{n(data.waiting, "devis attend", "devis attendent")} la réponse de l'école.</p>}
      </section>
      <div className="adm-stats adm-stats--4">
        <div className="adm-stat" data-tone="lime"><strong>{euros(total("paid"))}</strong><span>reçus</span></div>
        <div className="adm-stat"><strong>{euros(total("declared") + total("pending"))}</strong><span>à venir ou à vérifier</span></div>
        <div className="adm-stat" data-tone={late.length ? "warn" : undefined}><strong>{euros(total("late"))}</strong><span>en retard</span></div>
        <div className="adm-stat"><strong>{euros(data.siteSpentCents)}</strong><span>d'IA ce mois-ci</span><small>sur {euros(data.siteEffectiveCents)} au maximum</small><div className="adm-meter" style={{ marginTop: 8 }} data-tone={share >= 90 ? "warn" : undefined}><span style={{ width: `${share}%` }} /></div></div>
      </div>
      <section className="lexora-card" aria-label="Organisations">
        <h2>Organisations</h2>
        {orgs.length === 0 ? <p className="lexora-muted adm-flush">Aucune organisation. Elle est créée toute seule quand une école valide son devis.</p> : (
          <div className="adm-tablewrap"><table className="adm-table">
            <thead><tr><th scope="col">Organisation</th><th scope="col">Paiement</th><th scope="col">Reçu</th><th scope="col">Élèves</th><th scope="col">IA ce mois-ci</th><th scope="col">Tarif</th></tr></thead>
            <tbody>{orgs.map((o) => <Row key={o.id} o={o} onOpen={onOpen} />)}</tbody>
          </table></div>)}
      </section>
    </div>
  );
}

function Row({ o, onOpen }: { o: OrgRow; onOpen: Props["onOpen"] }) {
  const { usage: u } = o;
  const share = u.maxCents ? Math.min(100, (u.spentCents / u.maxCents) * 100) : 0;
  const billed = o.paidCents + o.declaredCents + o.pendingCents + o.lateCents;
  const state = billingOf(o);
  return (
    <tr>
      <td><button type="button" className="adm-linkbtn" onClick={() => onOpen(o.id, "students")}>{o.name}</button>{!isOpen(o) && <><br /><span className="lexora-subtle">{STATUS_LABELS[o.status]}</span></>}</td>
      <td><button type="button" className="adm-tag adm-tagbtn" data-tone={state === "late" || state === "declared" ? "warn" : state === "paid" ? "ok" : undefined} aria-label={`${BILLING_LABELS[state]}, voir les paiements de ${o.name}`} onClick={() => onOpen(o.id, "payments")}>{BILLING_LABELS[state]}</button></td>
      <td>{billed ? <>{euros(o.paidCents)}<br /><span className="lexora-subtle">sur {euros(billed)}</span></> : "–"}</td>
      <td>{o.students.toLocaleString("fr-FR")}{o.seats !== null && ` / ${o.seats.toLocaleString("fr-FR")}`}<br /><span className="lexora-subtle">{n(u.activeStudents, "actif")} ce mois-ci</span></td>
      <td><div className="adm-usage"><span>{euros(u.spentCents)} sur {euros(u.maxCents)}</span><div className="adm-meter" data-tone={share >= 90 ? "warn" : undefined}><span style={{ width: `${share}%` }} /></div></div></td>
      <td>{u.contract ? <>{euros(priceSummary(u.contract).monthlyNet)} HT / mois<br /><span className="lexora-subtle">{euros(u.contract.unitCents)} par élève</span></> : <span className="lexora-subtle">Sans devis</span>}</td>
    </tr>
  );
}
