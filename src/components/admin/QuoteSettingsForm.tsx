// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { centsText, emptyCompany, isBlankCompany, parseCents, type Company, type QuoteSettings } from "@/lib/quotes";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Entreprises émettrices et valeurs proposées dans chaque nouveau devis. `start` : émetteur à compléter s'il n'y en a aucun. */
export default function QuoteSettingsForm({ settings, start, onSaved }: { settings: QuoteSettings; start?: Company; onSaved: (settings: QuoteSettings) => void }) {
  const [companies, setCompanies] = useState<Company[]>(settings.companies.length ? settings.companies : [start ?? emptyCompany()]);
  const [form, setForm] = useState({ prefix: settings.prefix, fee: centsText(settings.feeCents), vatPct: String(settings.vatPct), vatNote: settings.vatNote, validityDays: String(settings.validityDays), terms: settings.terms });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof form) => ({ className: "lexora-admin-input", value: form[key], onChange: (e: { target: { value: string } }) => { setForm({ ...form, [key]: e.target.value }); setSaved(false); } });
  const field = (i: number, key: keyof Company) => ({ className: "lexora-admin-input", value: companies[i][key], onChange: (e: { target: { value: string } }) => { setCompanies(companies.map((c, j) => (j === i ? { ...c, [key]: e.target.value } : c))); setSaved(false); } });

  async function save(e: FormEvent) {
    e.preventDefault();
    const feeCents = parseCents(form.fee);
    if (feeCents === null) return setError("Frais de service invalides : écrivez par exemple 0 ou 2,50.");
    setBusy(true);
    setError("");
    // Une fiche laissée vide n'est pas une entreprise : elle ne doit pas bloquer l'enregistrement.
    const filled = companies.filter((c) => !isBlankCompany(c));
    try {
      const out = await adminRequest<{ settings: QuoteSettings }>("quote-settings-save", { companies: filled, offers: settings.offers, ...form, feeCents });
      setCompanies(out.settings.companies.length ? out.settings.companies : [emptyCompany()]);
      onSaved(out.settings);
      setSaved(true);
    } catch (err) { setError(message(err)); } finally { setBusy(false); }
  }

  return (
    <form className="adm-stack" onSubmit={save}>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {companies.map((c, i) => (
        <fieldset key={i} className="lexora-card adm-stack adm-fieldset" aria-label={c.name || "Nouvelle entreprise"}>
          <h2 className="adm-flush">{c.name || "Nouvelle entreprise"}</h2>
          <div className="adm-fields">
            <label>Nom de l'entreprise<input {...field(i, "name")} required={!isBlankCompany(c)} minLength={2} maxLength={120} /></label>
            <label>Forme juridique et capital<input {...field(i, "legal")} maxLength={160} placeholder="Ex : SASU au capital de 1 000 €" /></label>
            <label>SIRET<input {...field(i, "siret")} maxLength={40} /></label>
            <label>Numéro de TVA<input {...field(i, "vatNumber")} maxLength={40} placeholder="Facultatif" /></label>
            <label>E-mail<input type="email" {...field(i, "email")} maxLength={255} /></label>
            <label>Téléphone<input type="tel" {...field(i, "phone")} maxLength={40} /></label>
            <label>Site web<input {...field(i, "website")} maxLength={120} /></label>
          </div>
          <label>Adresse<textarea rows={2} {...field(i, "address")} maxLength={400} /></label>
          <label>Coordonnées bancaires, montrées aux écoles pour leurs virements<textarea rows={2} {...field(i, "bank")} maxLength={300} placeholder="Titulaire du compte, IBAN et BIC" /></label>
          {companies.length > 1 && <div><button type="button" className="adm-btn adm-btn--danger" onClick={() => { setCompanies(companies.filter((_, j) => j !== i)); setSaved(false); }}>Retirer cette entreprise</button></div>}
        </fieldset>
      ))}
      <div><button type="button" className="adm-btn" disabled={companies.length >= 10 || companies.some(isBlankCompany)} onClick={() => setCompanies([...companies, emptyCompany()])}>Ajouter une autre entreprise</button></div>
      <section className="lexora-card adm-stack">
        <h2 className="adm-flush">Valeurs proposées dans un nouveau devis</h2>
        <div className="adm-fields">
          <label>Frais de service par élève et par mois (€ HT)<input {...set("fee")} required inputMode="decimal" /></label>
          <label>TVA (%)<input {...set("vatPct")} type="number" required min={0} max={100} step="0.1" /></label>
          <label>Validité du devis (jours)<input {...set("validityDays")} type="number" required min={1} max={365} /></label>
          <label>Préfixe des numéros<input {...set("prefix")} required maxLength={8} pattern="[A-Za-z0-9]+" /></label>
        </div>
        <label>Mention affichée quand la TVA est à 0 %<input {...set("vatNote")} maxLength={200} /></label>
        <label>Conditions<textarea rows={3} {...set("terms")} maxLength={2000} /></label>
        <p className="lexora-subtle adm-flush">Le prix par élève est le budget IA de l'école plus vos frais de service. Avec 0 € de frais, vous revendez l'IA sans marge.</p>
      </section>
      <div className="adm-actions">
        {saved && <span role="status" className="adm-tag" data-tone="ok">Enregistré</span>}
        <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer les paramètres"}</button>
      </div>
    </form>
  );
}
