// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { keepTrackingToken } from "@/lib/activation";
import { euros } from "@/lib/organizations";
import { installments, SCHEDULE_LABELS, serviceFee, type Schedule } from "@/lib/quotes";
import { KIND_LABELS, priceSummary, sendQuoteRequest, type Pricing } from "@/lib/school";

const BLANK = { firstName: "", lastName: "", client: "", kind: "school", email: "", phone: "", students: "30", message: "", website: "" };
const plural = (n: number, word: string) => `${n.toLocaleString("fr-FR")} ${word}${n > 1 ? "s" : ""}`;
/** 1 000 centimes → « 10 € » ; les centimes ne sont montrés que s'il y en a. */
export const shortEuros = (cents: number) => (cents % 100 ? euros(cents) : `${(cents / 100).toLocaleString("fr-FR")} €`);

const SIZES = [30, 100, 250, 500];
/** École déjà cliente : ses coordonnées sont connues, la demande part de son espace. */
export interface KnownSchool { name: string; students: number; instant: boolean; onSend: (request: object) => Promise<void> }

/** Quelques prix repères, pour choisir sans manipuler le curseur. */
function landmarks({ levels, defaultCents }: Pricing) {
  const last = levels.length - 1;
  const at = [levels.findIndex((l) => l.priceCents === defaultCents), ...[0.25, 0.5, 1].map((f) => Math.round((last + 1) * f) - 1)];
  return [...new Set(at.filter((i) => i >= 0))].sort((a, b) => a - b).map((i) => levels[i]);
}

/** Simulation de devis : le prix se met à jour à chaque réponse, puis la demande part en un clic. */
export default function QuoteSimulator({ pricing, school }: { pricing: Pricing; school?: KnownSchool }) {
  const [form, setForm] = useState({ ...BLANK, students: String(school?.students || BLANK.students) });
  const [schedule, setSchedule] = useState<Schedule>("once");
  const [price, setPrice] = useState(pricing.defaultCents);
  const [months, setMonths] = useState((pricing.commitments.find((c) => c.months === 10) ?? pricing.commitments[0]).months);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof BLANK) => ({ className: "lexora-admin-input", value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });

  const { levels, commitments } = pricing;
  const level = levels.find((l) => l.priceCents === price) ?? levels[0];
  const commitment = commitments.find((c) => c.months === months)!;
  const students = Math.min(100_000, Math.max(0, Math.floor(Number(form.students)) || 0));
  const sum = priceSummary({ unitCents: level.priceCents, students, months, discountPct: commitment.pct, vatPct: pricing.vatPct, extras: serviceFee(pricing.orgCents, months) });
  const taxed = pricing.vatPct > 0;
  const plan = installments(sum.total, months, schedule);
  const instant = (school ? school.instant : pricing.instant) && !form.message.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (school) return await school.onSend({ students, months, priceCents: level.priceCents, schedule, message: form.message });
      const { firstName, lastName, ...rest } = form;
      const { token } = await sendQuoteRequest({ ...rest, contact: `${firstName.trim()} ${lastName.trim()}`.trim(), months, priceCents: level.priceCents, schedule });
      if (token) keepTrackingToken(token);
      window.location.hash = "#/suivi";
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <form className="sim" onSubmit={submit}>
      <div className="sim-fields">
        <fieldset>
          <legend>Votre besoin</legend>
          <div className="sim-block">
            <label>Nombre d'élèves<input type="number" inputMode="numeric" {...set("students")} required min={1} max={100000} /></label>
            <div className="sim-quick" role="group" aria-label="Nombres d'élèves courants">{SIZES.map((n) => <button key={n} type="button" aria-pressed={students === n} onClick={() => setForm((f) => ({ ...f, students: String(n) }))}>{n}</button>)}</div>
          </div>
          <div className="sim-price">
            <label htmlFor="sim-price">Votre prix par élève et par mois <output htmlFor="sim-price">{shortEuros(level.priceCents)}{taxed && " HT"}</output></label>
            <input id="sim-price" type="range" min={0} max={levels.length - 1} step={1} value={levels.indexOf(level)} disabled={levels.length < 2}
              aria-valuetext={`${shortEuros(level.priceCents)} par élève et par mois`} onChange={(e) => setPrice(levels[Number(e.target.value)].priceCents)} />
            {levels.length > 3 && <div className="sim-levels" role="group" aria-label="Prix repères">{landmarks(pricing).map((l) => (
              <button key={l.priceCents} type="button" aria-pressed={l === level} onClick={() => setPrice(l.priceCents)}>
                <strong>{shortEuros(l.priceCents)}</strong><span>{l.explanations > 0 ? `${l.explanations.toLocaleString("fr-FR")} explications par mois` : "Sans coach IA"}</span>
                {l.priceCents === pricing.defaultCents && <small>Conseillé</small>}
              </button>
            ))}</div>}
            <div className="sim-range" aria-hidden="true"><span>{shortEuros(levels[0].priceCents)}</span><span>{shortEuros(levels[levels.length - 1].priceCents)}</span></div>
          </div>
          <div role="radiogroup" aria-label="Durée d'engagement" className="sim-months">
            <span className="sim-label">Durée d'engagement</span>
            <div>{commitments.map((c) => (
              <label key={c.months}><input type="radio" name="sim-months" checked={c.months === months} onChange={() => setMonths(c.months)} /><span>{c.months} mois{c.pct > 0 && <small>−{c.pct.toLocaleString("fr-FR")} %</small>}</span></label>
            ))}</div>
          </div>
          <div role="radiogroup" aria-label="Paiement" className="sim-months">
            <span className="sim-label">Paiement</span>
            <div>{(Object.keys(SCHEDULE_LABELS) as Schedule[]).map((s) => (
              <label key={s}><input type="radio" name="sim-schedule" checked={s === schedule} onChange={() => setSchedule(s)} /><span>{SCHEDULE_LABELS[s]}</span></label>
            ))}</div>
          </div>
        </fieldset>
        <fieldset>
          <legend>{school ? "Une précision ?" : "Vos coordonnées"}</legend>
          {!school && <div className="sim-grid">
            <label>Prénom<input {...set("firstName")} required maxLength={58} autoComplete="given-name" /></label>
            <label>Nom<input {...set("lastName")} required maxLength={58} autoComplete="family-name" /></label>
            <label>Établissement<input {...set("client")} required minLength={2} maxLength={120} autoComplete="organization" placeholder="Nom de l'école" /></label>
            <label>Vous êtes<select {...set("kind")}>{Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Adresse e-mail<input type="email" {...set("email")} required maxLength={255} autoComplete="email" /></label>
            <label>Téléphone (facultatif)<input type="tel" {...set("phone")} maxLength={40} autoComplete="tel" /></label>
          </div>}
          <label>Un besoin particulier ? (facultatif)<textarea rows={3} {...set("message")} maxLength={2000} placeholder="Formation des professeurs, plusieurs sites, date de rentrée…" /></label>
          {/* Piège à robots : invisible et hors du parcours clavier. */}
          <div aria-hidden="true" className="sim-trap"><label>Ne pas remplir<input {...set("website")} tabIndex={-1} autoComplete="off" /></label></div>
        </fieldset>
      </div>
      <aside className="sim-result" aria-label="Votre simulation">
        <div aria-live="polite">
          <p className="sim-for">{(school?.name ?? form.client.trim()) ? `Simulation pour ${school?.name ?? form.client.trim()}` : "Votre simulation"}</p>
          <p className="sim-total"><strong>{euros(sum.monthlyNet)}</strong><span>{taxed && "HT "}par mois</span></p>
          <dl>
            <div><dt>Par élève et par mois</dt><dd>{euros(level.priceCents)}</dd></div>
            {pricing.orgCents > 0 && <div><dt>Frais de service par mois</dt><dd>{euros(pricing.orgCents)}</dd></div>}
            {sum.discount > 0 && <div><dt>Remise de {commitment.pct.toLocaleString("fr-FR")} % sur {months} mois</dt><dd>−{euros(sum.discount)}</dd></div>}
            <div><dt>Total pour {plural(students, "élève")} pendant {months} mois</dt><dd>{euros(sum.net)}{taxed && " HT"}</dd></div>
            {taxed && <div><dt>Total avec TVA {pricing.vatPct.toLocaleString("fr-FR")} %</dt><dd>{euros(sum.total)} TTC</dd></div>}
            <div><dt>{SCHEDULE_LABELS[schedule]}</dt><dd>{plan.count > 1 ? `${plan.count} × ${euros(plan.cents)}` : euros(plan.cents)}{taxed && " TTC"}</dd></div>
          </dl>
          {!taxed && pricing.vatNote && <p className="sim-small">{pricing.vatNote}</p>}
          <p className="sim-label">Chaque élève aura, tous les mois :</p>
          <ul>
            <li>{level.explanations > 0 ? <>environ <b>{level.explanations.toLocaleString("fr-FR")} explications</b> du coach IA, {level.daily} par jour au maximum</> : "les corrections, sans coach IA"}</li>
            <li>les exercices et les examens blancs, sans limite</li>
            <li>ses révisions, son vocabulaire et ses statistiques</li>
          </ul>
          <p className="sim-small">Premier paiement {pricing.dueDays > 0 ? `${pricing.dueDays} jours après le début du contrat` : "au début du contrat"}, par virement.</p>
          {!school && <p className="sim-small">Et vous, un espace pour inscrire vos élèves et suivre leur activité.</p>}
        </div>
        {error && <p role="alert" className="lexora-notice">{error}</p>}
        <button className="lexora-primary" type="submit" disabled={busy}>{busy ? "Envoi…" : instant ? "Recevoir mon devis" : "Envoyer ma demande"}</button>
        <p className="sim-small">Sans engagement à cette étape : {instant ? "votre devis s'affiche aussitôt, et vous décidez ensuite." : "vous validerez le devis après notre réponse."}{!school && " Vos coordonnées servent uniquement à traiter cette demande."}</p>
      </aside>
    </form>
  );
}
