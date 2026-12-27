// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros, today, type Organization } from "@/lib/organizations";
import { addDays, centsText, contractMonths, defaultCompany, offerText, parseCents, quoteTotals, SCHEDULE_LABELS, SERVICE_FEE, serviceFee, type LimitsInfo, type Offer, type QuoteData, type QuoteRequest, type QuoteSettings } from "@/lib/quotes";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
interface Props {
  initial: QuoteData | null; offer: Offer | null; quoteId: string | null; organizationId: string | null;
  settings: QuoteSettings; organizations: Organization[]; limits: LimitsInfo;
  /** Demande à l'origine du devis : ses informations sont reprises. */
  request?: QuoteRequest | null;
  /** Délai de paiement des tarifs du site. */
  dueDays?: number;
  /** Frais de service mensuels de l'établissement, ajoutés aux devis issus d'une demande. */
  orgCents?: number;
  onCancel: () => void;
  /** `token` : lien à transmettre, si le devis vient d'être proposé à l'école. */
  onSaved: (id: string, warning: string, token?: string) => Promise<void>;
}

/** Création ou modification d'un devis ; choisir une école reprend ses élèves, son contrat et sa limite IA. */
export default function QuoteEditor({ initial, offer, quoteId, organizationId, settings, organizations, limits, request = null, orgCents = 0, dueDays = 30, onCancel, onSaved }: Props) {
  // Une copie repart à la date du jour ; l'entreprise du devis d'origine reste proposée si elle a changé depuis.
  // Sans entreprise enregistrée, le devis part au nom de Lernoviq : rien ne bloque l'enregistrement.
  const saved = settings.companies.length ? settings.companies : [defaultCompany()];
  const companies = initial && !saved.some((c) => c.name === initial.company.name) ? [initial.company, ...saved] : saved;
  const keepDates = initial && quoteId;
  const firstLimit = initial?.limitCents ?? offer?.limitCents ?? limits.defaultCents;
  const [orgId, setOrgId] = useState(organizationId ?? "");
  const [company, setCompany] = useState(Math.max(0, companies.findIndex((c) => c.name === initial?.company.name)));
  const [client, setClient] = useState(initial?.client ?? { name: request?.client ?? "", contact: request?.contact ?? "", email: request?.email ?? "", address: "" });
  const [form, setForm] = useState({
    issuedOn: keepDates ? initial.issuedOn : today(), validUntil: keepDates ? initial.validUntil : addDays(today(), settings.validityDays),
    students: String(initial?.students ?? request?.students ?? ""), months: String(initial?.months ?? request?.months ?? 12),
    limit: centsText(firstLimit), fee: centsText(initial?.feeCents ?? offer?.feeCents ?? settings.feeCents),
    discountPct: String(initial?.discountPct ?? request?.discountPct ?? 0), vatPct: String(initial?.vatPct ?? settings.vatPct),
    vatNote: initial?.vatNote ?? settings.vatNote, terms: initial?.terms ?? settings.terms,
    schedule: initial?.schedule ?? request?.schedule ?? "once", dueDays: String(initial?.dueDays ?? dueDays),
  });
  const [daily, setDaily] = useState(String(initial?.daily ?? offer?.daily ?? limits.daily));
  // Une offre choisie est gardée quand on choisit l'école ; sinon, la limite de l'école est reprise.
  const [chosen, setChosen] = useState(Boolean(offer));
  // `null` : le texte suit automatiquement la limite tant qu'il n'a pas été modifié à la main.
  const [custom, setCustom] = useState<string | null>(initial?.description ?? null);
  const [extras, setExtras] = useState((initial?.extras ?? serviceFee(orgCents, request?.months ?? 12)).map((e) => ({ label: e.label, quantity: String(e.quantity), unit: centsText(e.unitCents) })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const limitCents = parseCents(form.limit);
  const feeCents = parseCents(form.fee);
  const description = custom ?? offerText(limitCents ?? 0, { costs: limits.costs, daily: Number(daily) || 0 }, Boolean(request));
  const lines = extras.map((e) => ({ label: e.label, quantity: Number(e.quantity), unitCents: parseCents(e.unit) }));
  const valid = limitCents !== null && feeCents !== null && lines.every((l) => l.unitCents !== null);
  const numbers = {
    students: Number(form.students) || 0, months: Number(form.months) || 0, limitCents: limitCents ?? 0, feeCents: feeCents ?? 0,
    extras: lines.map((l) => ({ ...l, unitCents: l.unitCents ?? 0 })), discountPct: Number(form.discountPct) || 0, vatPct: Number(form.vatPct) || 0,
  };
  const totals = quoteTotals(numbers);
  const set = (key: keyof typeof form) => ({ className: "lexora-admin-input", value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });
  const setC = (key: keyof typeof client) => ({ className: "lexora-admin-input", value: client[key], onChange: (e: { target: { value: string } }) => setClient((c) => ({ ...c, [key]: e.target.value })) });

  /** Les frais de service mensuels suivent la durée du devis. */
  const feeMonths = (months: string) => setExtras((list) => list.map((x) => (x.label === SERVICE_FEE ? { ...x, quantity: months } : x)));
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
      const months = String(contractMonths(o.startsOn, o.endsOn) ?? form.months);
      feeMonths(months);
      setForm((f) => ({
        ...f, limit: chosen ? f.limit : centsText(own.limitCents ?? limits.defaultCents),
        students: String(Math.max(o.seats ?? 0, o.students) || ""), months,
      }));
    } catch (e) { setError(message(e)); }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    const propose = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "propose";
    if (!valid) return setError("Un montant est invalide : écrivez par exemple 1 ou 2,50.");
    setBusy(true);
    setError("");
    try {
      const { id, warning, token } = await adminRequest<{ id: string; warning: string; token?: string }>("quote-save", {
        propose,
        quoteId, requestId: request?.id ?? null, organizationId: orgId || null,
        quote: { ...numbers, company: companies[company], client, daily, issuedOn: form.issuedOn, validUntil: form.validUntil, description, vatNote: form.vatNote, terms: form.terms, schedule: form.schedule, dueDays: form.dueDays },
      });
      await onSaved(id, warning, token);
    } catch (err) { setError(message(err)); setBusy(false); }
  }

  return (
    <form className="adm-stack" onSubmit={save}>
      <div><button type="button" className="adm-back" onClick={onCancel}>← Tous les devis</button></div>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {request?.message && <section className="adm-callout adm-flush" aria-label="Message du client"><span><strong>Sa demande</strong><br /><span className="quote-lines adm-break">{request.message}</span></span></section>}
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
          <label>Nombre de mois<input type="number" {...set("months")} onChange={(e) => { set("months").onChange(e); feeMonths(e.target.value); }} required min={1} max={60} /></label>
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
        <div className="adm-fields">
          <label>Votre entreprise<select className="lexora-admin-input" value={company} onChange={(e) => setCompany(Number(e.target.value))}>{companies.map((c, i) => <option key={i} value={i}>{c.name}</option>)}</select></label>
          <label>Date du devis<input type="date" {...set("issuedOn")} required /></label>
          <label>Valable jusqu'au<input type="date" {...set("validUntil")} required min={form.issuedOn} /></label>
          <label>Paiement<select {...set("schedule")}>{Object.entries(SCHEDULE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
          <label>Délai de paiement (jours)<input type="number" {...set("dueDays")} required min={0} max={120} /></label>
          <label>Remise (%)<input type="number" {...set("discountPct")} min={0} max={100} step="0.1" /></label>
          <label>TVA (%)<input type="number" {...set("vatPct")} min={0} max={100} step="0.1" /></label>
          {numbers.vatPct === 0 && <label>Mention sans TVA<input {...set("vatNote")} maxLength={200} /></label>}
        </div>
        <label>Conditions<textarea rows={3} {...set("terms")} maxLength={2000} /></label>
      </section>
      <section className="lexora-card adm-orghead adm-total" aria-label="Prix du devis" role="status">
        <div className="adm-row-main">{totals.quantity === 0
          ? <><h2 className="adm-flush">{euros(totals.unitCents)}</h2><span className="lexora-subtle">HT par élève et par mois. Indiquez le nombre d'élèves pour voir le total.</span></>
          : <><h2 className="adm-flush">{euros(totals.total)}{totals.vat > 0 && " TTC"}</h2><span className="lexora-subtle">{numbers.students} élève{numbers.students > 1 ? "s" : ""} × {numbers.months} mois × {euros(totals.unitCents)} · {euros(totals.net)} HT{totals.discount > 0 && ` après remise de ${euros(totals.discount)}`}{totals.vat > 0 && ` · TVA ${euros(totals.vat)}`}</span></>}</div>
        <button type="button" className="lexora-secondary" onClick={onCancel}>Annuler</button>
        <button className={request?.email ? "lexora-secondary" : "lexora-primary"} disabled={busy}>{busy ? "Enregistrement…" : request?.email ? "Garder en brouillon" : "Enregistrer le devis"}</button>
        {request?.email && <button className="lexora-primary" value="propose" disabled={busy}>Proposer à l'école</button>}
      </section>
    </form>
  );
}
