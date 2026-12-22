// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { STATUS_LABELS, type Organization } from "@/lib/organizations";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Contact, contrat et notes internes d'une organisation. */
export default function OrgDetails({ organization: o, onChange, onDeleted }: { organization: Organization; onChange: () => Promise<void>; onDeleted: () => Promise<void> }) {
  const [form, setForm] = useState({
    name: o.name, status: o.status as string, contactName: o.contactName, contactEmail: o.contactEmail, contactPhone: o.contactPhone,
    address: o.address, notes: o.notes, seats: o.seats === null ? "" : String(o.seats), startsOn: o.startsOn ?? "", endsOn: o.endsOn ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const field = (key: keyof typeof form) => ({
    className: "lexora-admin-input", value: form[key],
    onChange: (e: { target: { value: string } }) => { setForm({ ...form, [key]: e.target.value }); setSaved(false); },
  });

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const save = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => { await adminRequest("org-update", { organizationId: o.id, ...form }); await onChange(); setSaved(true); });
  };
  const remove = () => {
    if (!window.confirm(`Supprimer « ${o.name} » ? La liste des élèves rattachés sera perdue ; leurs comptes et leurs progrès sont conservés.`)) return;
    void act(async () => { await adminRequest("org-delete", { organizationId: o.id }); await onDeleted(); });
  };

  return <>
    {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
    <form className="lexora-card adm-stack" onSubmit={save}>
      <div className="adm-fields">
        <label>Nom de l'organisation<input {...field("name")} required minLength={2} maxLength={120} /></label>
        <label>Statut<select {...field("status")}>{Object.entries(STATUS_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
        <label>Début du contrat<input type="date" {...field("startsOn")} /></label>
        <label>Fin du contrat<input type="date" min={form.startsOn || undefined} {...field("endsOn")} /></label>
        <label>Nombre de places achetées<input type="number" min={1} max={100000} step={1} placeholder="Illimité" {...field("seats")} /></label>
        <label>Nom du contact<input maxLength={120} {...field("contactName")} /></label>
        <label>E-mail du contact<input type="email" maxLength={255} {...field("contactEmail")} /></label>
        <label>Téléphone du contact<input type="tel" maxLength={40} {...field("contactPhone")} /></label>
      </div>
      <label>Adresse de facturation<textarea rows={2} maxLength={400} {...field("address")} /></label>
      <label>Notes internes<textarea rows={4} maxLength={4000} placeholder="Visibles uniquement par les administrateurs" {...field("notes")} /></label>
      <p className="lexora-subtle adm-flush">Les statuts « En pause » et « Terminée » coupent l'accès de l'école et des élèves qu'elle a inscrits. L'école ne peut pas dépasser le nombre de places ; vous, si.</p>
      <div className="adm-actions">
        {saved && <span role="status" className="adm-tag" data-tone="ok">Enregistré</span>}
        <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
      </div>
    </form>
    <section className="lexora-card adm-row-main">
      <h2>Supprimer l'organisation</h2>
      <p className="lexora-muted adm-flush">{o.payments > 0 ? "Impossible tant que des paiements sont enregistrés. Passez plutôt l'organisation au statut « Terminée » pour garder l'historique." : "Les comptes et les progrès des élèves sont conservés."}</p>
      <div><button type="button" className="adm-btn adm-btn--danger" disabled={busy || o.payments > 0} onClick={remove}>Supprimer l'organisation</button></div>
    </section>
  </>;
}
