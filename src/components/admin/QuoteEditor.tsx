// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros, today, type Organization } from "@/lib/organizations";
import { addDays, centsText, contractMonths, emptyCompany, offerText, parseCents, quoteTotals, type LimitsInfo, type Offer, type QuoteData, type QuoteSettings } from "@/lib/quotes";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
interface Props {
  initial: QuoteData | null; offer: Offer | null; quoteId: string | null; organizationId: string | null;
  settings: QuoteSettings; organizations: Organization[]; limits: LimitsInfo;
  onCancel: () => void; onSaved: (id: string) => Promise<void>;
}

/** Création ou modification d'un devis ; choisir une école reprend ses élèves, son contrat et sa limite IA. */
export default function QuoteEditor({ initial, offer, quoteId, organizationId, settings, organizations, limits, onCancel, onSaved }: Props) {
  // Une copie repart à la date du jour ; l'entreprise du devis d'origine reste proposée si elle a changé depuis.
  const companies = initial && !settings.companies.some((c) => c.name === initial.company.name) ? [initial.company, ...settings.companies] : settings.companies;
  const keepDates = initial && quoteId;
  const firstLimit = initial?.limitCents ?? offer?.limitCents ?? limits.defaultCents;
  const [orgId, setOrgId] = useState(organizationId ?? "");
  const [company, setCompany] = useState(Math.max(0, companies.findIndex((c) => c.name === initial?.company.name)));
  const [client, setClient] = useState(initial?.client ?? { name: "", contact: "", email: "", address: "" });
  const [form, setForm] = useState({
    issuedOn: keepDates ? initial.issuedOn : today(), validUntil: keepDates ? initial.validUntil : addDays(today(), settings.validityDays),
    students: initial ? String(initial.students) : "", months: String(initial?.months ?? 12),
    limit: centsText(firstLimit), fee: centsText(initial?.feeCents ?? offer?.feeCents ?? settings.feeCents),
    discountPct: String(initial?.discountPct ?? 0), vatPct: String(initial?.vatPct ?? settings.vatPct),
    vatNote: initial?.vatNote ?? settings.vatNote, terms: initial?.terms ?? settings.terms,
  });
  const [daily, setDaily] = useState(String(initial?.daily ?? offer?.daily ?? limits.daily));
  // Une offre choisie est gardée quand on choisit l'école ; sinon, la limite de l'école est reprise.
  const [chosen, setChosen] = useState(Boolean(offer));
  // Première utilisation : l'entreprise se saisit ici et rejoint les paramètres.
  const [firstCompany, setFirstCompany] = useState(emptyCompany());
  const needsCompany = companies.length === 0;
  // `null` : le texte suit automatiquement la limite tant qu'il n'a pas été modifié à la main.
  const [custom, setCustom] = useState<string | null>(initial?.description ?? null);
  const [extras, setExtras] = useState((initial?.extras ?? []).map((e) => ({ label: e.label, quantity: String(e.quantity), unit: centsText(e.unitCents) })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const limitCents = parseCents(form.limit);
  const feeCents = parseCents(form.fee);
  const description = custom ?? offerText(limitCents ?? 0, { costs: limits.costs, daily: Number(daily) || 0 });
  const lines = extras.map((e) => ({ label: e.label, quantity: Number(e.quantity), unitCents: parseCents(e.unit) }));
  const valid = limitCents !== null && feeCents !== null && lines.every((l) => l.unitCents !== null);
  const numbers = {
    students: Number(form.students) || 0, months: Number(form.months) || 0, limitCents: limitCents ?? 0, feeCents: feeCents ?? 0,
    extras: lines.map((l) => ({ ...l, unitCents: l.unitCents ?? 0 })), discountPct: Number(form.discountPct) || 0, vatPct: Number(form.vatPct) || 0,
  };
  const totals = quoteTotals(numbers);
  const set = (key: keyof typeof form) => ({ className: "lexora-admin-input", value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });
  const setC = (key: keyof typeof client) => ({ className: "lexora-admin-input", value: client[key], onChange: (e: { target: { value: string } }) => setClient((c) => ({ ...c, [key]: e.target.value })) });

  const setF = (key: keyof typeof firstCompany) => ({ className: "lexora-admin-input", value: firstCompany[key], onChange: (e: { target: { value: string } }) => setFirstCompany((c) => ({ ...c, [key]: e.target.value })) });

  function choose(o: Offer) {
    setChosen(true);
    setCustom(null);
    setDaily(String(o.daily));
    setForm((f) => ({ ...f, limit: centsText(o.limitCents), fee: centsText(o.feeCents) }));
  }
  async function pick(id: string) {
    setOrgId(id);
    const o = organizations.find((x) => x.id === id);
    if (!o) return;
    setError("");
    setClient({ name: o.name, contact: o.contactName, email: o.contactEmail, address: o.address });
    try {
      const own = await adminRequest<{ limitCents: number | null; daily: number | null }>("org-limits", { organizationId: id });
      if (!chosen) { setDaily(String(own.daily ?? limits.daily)); setCustom(null); }
      setForm((f) => ({
        ...f, limit: chosen ? f.limit : centsText(own.limitCents ?? limits.defaultCents),
        students: String(Math.max(o.seats ?? 0, o.students) || ""), months: String(contractMonths(o.startsOn, o.endsOn) ?? f.months),
      }));
    } catch (e) { setError(message(e)); }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid) return setError("Un montant est invalide : écrivez par exemple 1 ou 2,50.");
    setBusy(true);
    setError("");
    try {
      if (needsCompany) await adminRequest("quote-settings-save", { ...settings, companies: [firstCompany] });
      const { id } = await adminRequest<{ id: string }>("quote-save", {
        quoteId, organizationId: orgId || null,
        quote: { ...numbers, company: needsCompany ? firstCompany : companies[company], client, daily, issuedOn: form.issuedOn, validUntil: form.validUntil, description, vatNote: form.vatNote, terms: form.terms },
      });
      await onSaved(id);
    } catch (err) { setError(message(err)); setBusy(false); }
  }

  return (
    <form className="adm-stack" onSubmit={save}>
      <div><button type="button" className="adm-back" onClick={onCancel}>← Tous les devis</button></div>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      <section className="lexora-card adm-stack">
        <h2 className="adm-flush">Client</h2>
        <div className="adm-fields">
          <label>École ou entreprise suivie<select className="lexora-admin-input" value={orgId} onChange={(e) => void pick(e.target.value)}><option value="">Autre client</option>{organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <label>Nom sur le devis<input {...setC("name")} required minLength={2} maxLength={120} /></label>
          <label>Contact<input {...setC("contact")} maxLength={120} /></label>
          <label>E-mail<input type="email" {...setC("email")} maxLength={255} /></label>
        </div>
        <label>Adresse<textarea rows={2} {...setC("address")} maxLength={400} /></label>
      </section>
      <section className="lexora-card adm-stack">
        <h2 className="adm-flush">Offre</h2>
        {settings.offers.length > 0 && <div className="adm-choices" role="group" aria-label="Offres présélectionnées">
          {settings.offers.map((o, i) => <button key={i} type="button" className="adm-btn" aria-pressed={o.limitCents === limitCents && o.feeCents === feeCents && o.daily === Number(daily)} onClick={() => choose(o)}>{o.name} · {euros(o.limitCents + o.feeCents)}</button>)}
        </div>}
        <div className="adm-fields">
          <label>Nombre d'élèves<input type="number" {...set("students")} required min={1} max={100000} /></label>
          <label>Nombre de mois<input type="number" {...set("months")} required min={1} max={60} /></label>
          <label>Budget IA par élève et par mois (€)<input {...set("limit")} required inputMode="decimal" /></label>
          <label>Frais de service par élève et par mois (€)<input {...set("fee")} required inputMode="decimal" /></label>
          <label>Explications et questions par jour<input type="number" className="lexora-admin-input" required min={1} max={500} value={daily} onChange={(e) => setDaily(e.target.value)} /></label>
        </div>
        <label>Description affichée<textarea rows={3} maxLength={2000} value={description} onChange={(e) => setCustom(e.target.value)} /></label>
        {custom !== null && <div><button type="button" className="adm-btn" onClick={() => setCustom(null)}>Reprendre le texte automatique</button></div>}
        {extras.map((x, i) => {
          const change = (key: keyof typeof x) => ({ className: "lexora-admin-input", value: x[key], onChange: (e: { target: { value: string } }) => setExtras(extras.map((y, j) => (j === i ? { ...y, [key]: e.target.value } : y))) });
          return (
            <div key={i} className="adm-inline">
              <label>Ligne supplémentaire<input {...change("label")} required maxLength={200} placeholder="Ex : Formation des professeurs" /></label>
              <label className="adm-narrow">Quantité<input type="number" {...change("quantity")} required min={1} max={100000} /></label>
              <label className="adm-narrow">Prix unitaire (€)<input {...change("unit")} required inputMode="decimal" /></label>
              <button type="button" className="adm-btn adm-btn--danger" onClick={() => setExtras(extras.filter((_, j) => j !== i))}>Retirer</button>
            </div>
          );
        })}
        <div><button type="button" className="adm-btn" disabled={extras.length >= 20} onClick={() => setExtras([...extras, { label: "", quantity: "1", unit: "" }])}>Ajouter une ligne</button></div>
      </section>
      <section className="lexora-card adm-stack">
        <h2 className="adm-flush">Émetteur et conditions</h2>
        {needsCompany && <>
          <p className="lexora-subtle adm-flush">Votre entreprise sera gardée pour les prochains devis. Vous pourrez la compléter dans les paramètres.</p>
          <div className="adm-fields">
            <label>Nom de votre entreprise<input {...setF("name")} required minLength={2} maxLength={120} /></label>
            <label>SIRET<input {...setF("siret")} maxLength={40} /></label>
            <label>E-mail<input type="email" {...setF("email")} maxLength={255} /></label>
          </div>
          <label>Adresse de votre entreprise<textarea rows={2} {...setF("address")} maxLength={400} /></label>
        </>}
        <div className="adm-fields">
          {!needsCompany && <label>Entreprise émettrice<select className="lexora-admin-input" value={company} onChange={(e) => setCompany(Number(e.target.value))}>{companies.map((c, i) => <option key={i} value={i}>{c.name}</option>)}</select></label>}
          <label>Date du devis<input type="date" {...set("issuedOn")} required /></label>
          <label>Valable jusqu'au<input type="date" {...set("validUntil")} required min={form.issuedOn} /></label>
          <label>Remise (%)<input type="number" {...set("discountPct")} min={0} max={100} step="0.1" /></label>
          <label>TVA (%)<input type="number" {...set("vatPct")} min={0} max={100} step="0.1" /></label>
          {numbers.vatPct === 0 && <label>Mention sans TVA<input {...set("vatNote")} maxLength={200} /></label>}
        </div>
        <label>Conditions<textarea rows={3} {...set("terms")} maxLength={2000} /></label>
      </section>
      <section className="lexora-card adm-orghead" aria-label="Total" role="status">
        <div className="adm-row-main"><h2 className="adm-flush">{euros(totals.total)}{totals.vat > 0 && " TTC"}</h2><span className="lexora-subtle">{euros(totals.unitCents)} par élève et par mois · {euros(totals.net)} HT{totals.vat > 0 && ` · TVA ${euros(totals.vat)}`}</span></div>
        <button type="button" className="lexora-secondary" onClick={onCancel}>Annuler</button>
        <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer le devis"}</button>
      </section>
    </form>
  );
}
