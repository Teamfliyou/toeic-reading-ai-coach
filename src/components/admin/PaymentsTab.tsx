// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";
import { adminRequest } from "@/lib/bank/api";
import { downloadFile } from "@/lib/bank/template";
import { euros, PAYMENT_LABELS, paymentsFile, today, type Payment } from "@/lib/organizations";
import type { AdminOverview, OrgPayment, OrgSection } from "@/lib/overview";
import PaymentRow from "./PaymentRow";

export type PaymentFilter = Payment["state"] | "all";
const ORDER: Payment["state"][] = ["declared", "late", "pending", "paid"];
const EMPTY: Record<PaymentFilter, string> = { declared: "Aucun paiement à vérifier.", late: "Aucun retard de paiement.", pending: "Aucun paiement à venir.", paid: "Aucun paiement reçu pour l'instant.", all: "Aucun paiement. Ils sont créés quand une école valide son devis." };
const PAGE = 50;

/** Tous les paiements, toutes organisations confondues : à vérifier, en retard, à venir et reçus. */
export default function PaymentsTab({ data, start, onReload, onOpen }: { data: AdminOverview; start?: PaymentFilter; onReload: () => Promise<void>; onOpen: (id: string, section: OrgSection) => void }) {
  const count = (state: PaymentFilter) => (state === "all" ? data.payments : data.payments.filter((p) => p.state === state)).length;
  const [filter, setFilter] = useState<PaymentFilter>(start ?? ORDER.find((s) => count(s) > 0) ?? "all");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const query = search.trim().toLowerCase();
  const list = data.payments.filter((p) => (filter === "all" || p.state === filter) && `${p.organization} ${p.label} ${p.reference}`.toLowerCase().includes(query))
    .sort((a, b) => (filter === "paid" ? (b.paidOn ?? "").localeCompare(a.paidOn ?? "") : filter === "all" ? b.dueOn.localeCompare(a.dueOn) : a.dueOn.localeCompare(b.dueOn)));
  const contactOf = (p: OrgPayment) => { const o = data.organizations.find((x) => x.id === p.organizationId); return { name: o?.contactName ?? "", email: o?.contactEmail ?? "" }; };
  async function mark(p: OrgPayment, paidOn: string | null) {
    setBusy(true);
    setError("");
    try { await adminRequest("org-payment-mark", { organizationId: p.organizationId, paymentId: p.id, paidOn }); await onReload(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <div className="adm-stack">
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      <div className="adm-choices" role="group" aria-label="État des paiements">
        {[...ORDER, "all" as const].map((s) => <button key={s} type="button" className="adm-btn" aria-pressed={filter === s} onClick={() => { setFilter(s); setShown(PAGE); }}>{s === "all" ? "Tous" : s === "paid" ? "Reçus" : PAYMENT_LABELS[s]} ({count(s)})</button>)}
      </div>
      <section className="lexora-card" aria-label="Liste des paiements">
        <div className="adm-filters"><input className="lexora-admin-input" type="search" aria-label="Rechercher un paiement" placeholder="Rechercher une organisation ou une référence…" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} />
          <button type="button" className="adm-btn" style={{ flex: "none" }} disabled={!list.length} onClick={() => { const f = paymentsFile(list.map((p) => ({ ...p, label: `${p.organization} · ${p.label}` }))); downloadFile(`paiements-${today()}.xlsx`, f.bytes as BlobPart, f.type); }}>Exporter (Excel)</button></div>
        {list.length === 0 ? <p className="lexora-muted adm-flush">{query ? "Aucun paiement ne correspond à cette recherche." : EMPTY[filter]}</p>
          : <p className="lexora-subtle adm-flush">Total : {euros(list.reduce((sum, p) => sum + p.amountCents, 0))}</p>}
        <div style={{ marginTop: 12 }}>{list.slice(0, shown).map((p) => <PaymentRow key={p.id} payment={p} contact={contactOf(p)} busy={busy} onMark={(on) => void mark(p, on)} title={<button type="button" className="adm-linkbtn" onClick={() => onOpen(p.organizationId, "payments")}>{p.organization}</button>} />)}</div>
        {list.length > shown && <div><button type="button" className="adm-btn" onClick={() => setShown(shown + PAGE)}>Afficher la suite ({list.length - shown})</button></div>}
      </section>
    </div>
  );
}
