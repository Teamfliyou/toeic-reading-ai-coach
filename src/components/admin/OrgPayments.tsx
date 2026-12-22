// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { downloadFile } from "@/lib/bank/template";
import { METHOD_LABELS, PAYMENT_LABELS, euros, frDate, parseEuros, paymentsFile, today, type Organization, type Payment } from "@/lib/organizations";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Draft = { id: string | null; label: string; reference: string; amount: string; dueOn: string; paidOn: string; method: string; note: string };
const draftOf = (p: Payment): Draft => ({ id: p.id, label: p.label, reference: p.reference, amount: (p.amountCents / 100).toFixed(2).replace(".", ","), dueOn: p.dueOn, paidOn: p.paidOn ?? "", method: p.method, note: p.note });

/** Sommes dues par une organisation : saisie et pointage manuels, sans encaissement en ligne. */
export default function OrgPayments({ organization, onChange }: { organization: Organization; onChange: () => Promise<void> }) {
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const organizationId = organization.id;

  const load = useCallback(async () => {
    try {
      setPayments((await adminRequest<{ payments: Payment[] }>("org-payments", { organizationId })).payments);
    } catch (e) {
      setPayments((current) => current ?? []);
      setError(message(e));
    }
  }, [organizationId]);
  useEffect(() => { void load(); }, [load]);

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try { await run(); await Promise.all([load(), onChange()]); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const { id, amount, ...payment } = draft;
    const amountCents = parseEuros(amount);
    if (amountCents === null) return setError("Montant invalide : écrivez par exemple 1200 ou 1200,50.");
    void act(async () => { await adminRequest("org-payment-save", { organizationId, paymentId: id, payment: { ...payment, amountCents } }); setDraft(null); });
  };
  const mark = (p: Payment, paidOn: string | null) => void act(() => adminRequest("org-payment-save", {
    organizationId, paymentId: p.id, payment: { label: p.label, reference: p.reference, amountCents: p.amountCents, dueOn: p.dueOn, method: p.method, note: p.note, paidOn },
  }));
  const remove = (p: Payment) => {
    if (window.confirm(`Supprimer définitivement « ${p.label} » (${euros(p.amountCents)}) du suivi ?`)) void act(() => adminRequest("org-payment-delete", { organizationId, paymentId: p.id }));
  };
  const set = (key: keyof Draft) => ({ className: "lexora-admin-input", value: draft?.[key] ?? "", onChange: (e: { target: { value: string } }) => setDraft((d) => d && { ...d, [key]: e.target.value }) });

  return <>
    {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
    <div className="adm-stats">
      <div className="adm-stat adm-stat--money" data-tone="lime"><strong>{euros(organization.paidCents)}</strong><span>payés</span></div>
      <div className="adm-stat adm-stat--money"><strong>{euros(organization.pendingCents)}</strong><span>à venir</span></div>
      <div className="adm-stat adm-stat--money" data-tone={organization.lateCents ? "warn" : undefined}><strong>{euros(organization.lateCents)}</strong><span>en retard</span></div>
    </div>
    {draft && (
      <form className="lexora-card adm-stack" onSubmit={save}>
        <h2 className="adm-flush">{draft.id ? "Modifier le paiement" : "Nouveau paiement"}</h2>
        <div className="adm-fields">
          <label>Intitulé<input {...set("label")} autoFocus required maxLength={160} placeholder="Ex : Abonnement 2026-2027" /></label>
          <label>Montant (€)<input {...set("amount")} required inputMode="decimal" placeholder="1200,00" /></label>
          <label>À payer avant le<input type="date" {...set("dueOn")} required /></label>
          <label>Référence de facture<input {...set("reference")} maxLength={60} placeholder="Facultatif" /></label>
          <label>Payé le<input type="date" {...set("paidOn")} /></label>
          <label>Moyen de paiement<select {...set("method")}>{Object.entries(METHOD_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
        </div>
        <label>Note<textarea rows={2} {...set("note")} maxLength={1000} /></label>
        <p className="lexora-subtle adm-flush">Laissez « Payé le » vide tant que l'argent n'est pas reçu.</p>
        <div className="adm-actions">
          <button type="button" className="lexora-secondary" onClick={() => { setDraft(null); setError(""); }}>Annuler</button>
          <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
        </div>
      </form>
    )}
    <section className="lexora-card" aria-label="Paiements">
      {payments === null ? <p className="lexora-muted adm-flush" role="status">Chargement des paiements…</p> : payments.length === 0 ? (
        <div className="adm-empty"><h2>Aucun paiement suivi</h2><p className="lexora-muted">Notez ici ce que l'organisation doit vous payer, puis marquez chaque somme comme payée quand vous la recevez.</p>{!draft && <button type="button" className="lexora-primary" onClick={() => setDraft(empty())}>Ajouter un paiement</button>}</div>
      ) : <>
        <div className="adm-row-actions adm-toolbar">
          {!draft && <button type="button" className="lexora-primary" onClick={() => setDraft(empty())}>Ajouter un paiement</button>}
          <button type="button" className="adm-btn" onClick={() => { const f = paymentsFile(payments); downloadFile(`paiements-${today()}.xlsx`, f.bytes as BlobPart, f.type); }}>Exporter (Excel)</button>
        </div>
        {payments.map((p) => (
          <div key={p.id} className="adm-row">
            <div className="adm-row-main">
              <strong className="adm-break">{p.label}</strong>
              <span className="lexora-subtle">{p.paidOn ? `Payé le ${frDate(p.paidOn)}${p.method ? ` · ${METHOD_LABELS[p.method]}` : ""}` : `À payer avant le ${frDate(p.dueOn)}`}{p.reference && ` · ${p.reference}`}</span>
              {p.note && <span className="lexora-subtle adm-break">{p.note}</span>}
            </div>
            <strong className="adm-amount">{euros(p.amountCents)}</strong>
            <span className="adm-tag" data-tone={p.state === "late" ? "warn" : p.state === "paid" ? "ok" : undefined}>{PAYMENT_LABELS[p.state]}</span>
            <div className="adm-row-actions">
              <button type="button" className="adm-btn" disabled={busy} onClick={() => mark(p, p.paidOn ? null : today())}>{p.paidOn ? "Annuler le paiement" : "Marquer payé"}</button>
              <button type="button" className="adm-btn" disabled={busy} onClick={() => setDraft(draftOf(p))}>Modifier</button>
              <button type="button" className="adm-btn adm-btn--danger" disabled={busy} onClick={() => remove(p)}>Supprimer</button>
            </div>
          </div>
        ))}
      </>}
    </section>
  </>;
}
const empty = (): Draft => ({ id: null, label: "", reference: "", amount: "", dueOn: today(), paidOn: "", method: "", note: "" });
