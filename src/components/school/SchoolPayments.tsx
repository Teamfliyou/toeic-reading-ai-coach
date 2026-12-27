// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { euros, frDate, METHOD_LABELS, PAYMENT_LABELS, today, type PaymentMethod } from "@/lib/organizations";
import { schoolRequest, type School, type SchoolOverview } from "@/lib/school";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ce que l'école doit et a payé. Elle signale un paiement ; Lernoviq confirme sa réception. */
export default function SchoolPayments({ school, data, onChange }: { school: School; data: SchoolOverview; onChange: () => Promise<void> }) {
  const [form, setForm] = useState<{ id: string; on: string; method: PaymentMethod } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function declare(paymentId: string, on: string | null, method: PaymentMethod) {
    setBusy(true);
    setError("");
    try { await schoolRequest("payment-declare", { organizationId: school.id, paymentId, on, method }); setForm(null); await onChange(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const submit = (e: FormEvent) => { e.preventDefault(); if (form) void declare(form.id, form.on, form.method); };
  const total = (...states: string[]) => data.payments.filter((p) => states.includes(p.state)).reduce((sum, p) => sum + p.amountCents, 0);
  const list = [...data.payments].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const bank = data.pay.bank;
  if (!list.length) return <section className="lexora-card adm-empty"><h2>Aucun paiement demandé</h2><p className="lexora-muted">Les paiements prévus par vos devis s'afficheront ici.</p></section>;
  return <>
    {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
    <div className="adm-stats">
      <div className="adm-stat adm-stat--money" data-tone="lime"><strong>{euros(total("paid"))}</strong><span>payés</span></div>
      <div className="adm-stat adm-stat--money"><strong>{euros(total("pending", "declared"))}</strong><span>à venir ou en vérification</span></div>
      <div className="adm-stat adm-stat--money" data-tone={total("late") ? "warn" : undefined}><strong>{euros(total("late"))}</strong><span>en retard</span></div>
    </div>
    <section className="lexora-card" aria-label="Paiements">
      <h2>Vos paiements</h2>
      {total("pending", "late") > 0 && <div className="adm-bank">{bank ? <><strong>Virement à :</strong><br /><span className="quote-lines adm-break">{bank}</span><br /></> : <>Demandez les coordonnées bancaires à Lernoviq{data.pay.email && <> : <a href={`mailto:${data.pay.email}`}>{data.pay.email}</a></>}.<br /></>}Indiquez la référence du paiement dans le libellé du virement.</div>}
      <div style={{ marginTop: 16 }}>{list.map((p) => (
        <div key={p.id} className="adm-row">
          <div className="adm-row-main"><strong className="adm-break">{p.label}</strong><span className="lexora-subtle">{p.paidOn ? `Reçu le ${frDate(p.paidOn)}` : p.declaredOn ? `Signalé payé le ${frDate(p.declaredOn)}` : `À payer avant le ${frDate(p.dueOn)}`}{p.reference && ` · référence ${p.reference}`}</span></div>
          <strong className="adm-amount">{euros(p.amountCents)}</strong>
          <span className="adm-tag" data-tone={p.state === "late" ? "warn" : p.state === "paid" ? "ok" : undefined}>{p.state === "declared" ? "En vérification" : PAYMENT_LABELS[p.state]}</span>
          {!p.paidOn && form?.id !== p.id && <div className="adm-row-actions">{p.declaredOn
            ? <button type="button" className="adm-btn" disabled={busy} onClick={() => void declare(p.id, null, "")}>Annuler le signalement</button>
            : <button type="button" className="adm-btn" disabled={busy} onClick={() => setForm({ id: p.id, on: today(), method: "transfer" })}>J'ai payé</button>}</div>}
          {form?.id === p.id && <form className="adm-inline" onSubmit={submit}>
            <label>Payé le<input className="lexora-admin-input" type="date" required max={today()} value={form.on} onChange={(e) => setForm({ ...form, on: e.target.value })} /></label>
            <label>Moyen de paiement<select className="lexora-admin-input" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMethod })}>{Object.entries(METHOD_LABELS).filter(([k]) => k).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
            <button className="lexora-primary" disabled={busy}>Signaler le paiement</button><button type="button" className="adm-btn" onClick={() => setForm(null)}>Annuler</button>
          </form>}
        </div>
      ))}</div>
    </section>
  </>;
}
