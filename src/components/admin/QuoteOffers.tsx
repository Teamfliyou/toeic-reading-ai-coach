// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros } from "@/lib/organizations";
import { capacity, centsText, parseCents, roundDown, type LimitsInfo, type Offer, type QuoteSettings } from "@/lib/quotes";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
interface Form { index: number | null; name: string; limit: string; fee: string; daily: string }
interface Props {
  settings: QuoteSettings; limits: LimitsInfo;
  /** Budget venu du simulateur : ouvre directement l'ajout d'une offre. */
  addCents?: number;
  onSaved: (settings: QuoteSettings) => void; onChoose: (offer: Offer) => void;
}

/** Offres toutes prêtes : on en choisit une pour faire un devis, on en ajoute ou on les modifie. */
export default function QuoteOffers({ settings, limits, addCents, onSaved, onChoose }: Props) {
  const blank = (cents: number | undefined): Form => ({ index: null, name: "", limit: cents === undefined ? "" : centsText(cents), fee: centsText(settings.feeCents), daily: String(limits.daily) });
  const [form, setForm] = useState<Form | null>(addCents === undefined ? null : blank(addCents));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { offers } = settings;
  const explanations = (cents: number, daily: number) => capacity(cents, limits.costs.explain, daily);

  async function store(next: Offer[]) {
    setBusy(true);
    setError("");
    try {
      const out = await adminRequest<{ settings: QuoteSettings }>("quote-settings-save", { ...settings, offers: next });
      setForm(null);
      onSaved(out.settings);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const limitCents = parseCents(form.limit), feeCents = parseCents(form.fee);
    if (limitCents === null || feeCents === null) return setError("Montant invalide : écrivez par exemple 2 ou 2,50.");
    const offer = { name: form.name, limitCents, feeCents, daily: Number(form.daily) };
    void store(form.index === null ? [...offers, offer] : offers.map((o, i) => (i === form.index ? offer : o)));
  }
  const remove = (index: number) => { if (window.confirm(`Supprimer l'offre « ${offers[index].name} » ? Les devis déjà faits ne changent pas.`)) void store(offers.filter((_, i) => i !== index)); };
  const set = (key: "name" | "limit" | "fee" | "daily") => ({ className: "lexora-admin-input", value: form![key], onChange: (e: { target: { value: string } }) => setForm({ ...form!, [key]: e.target.value }) });

  const cents = form && parseCents(form.limit);
  const preview = form && cents !== null ? explanations(cents, Number(form.daily) || 0) : null;
  return (
    <section className="lexora-card adm-stack" aria-label="Offres">
      <div className="adm-orghead">
        <div className="adm-row-main"><h2 className="adm-flush">Choisir une offre</h2><span className="lexora-subtle">Le devis se remplit tout seul, vous pourrez encore tout modifier.</span></div>
        {!form && <button type="button" className="adm-btn" disabled={offers.length >= 12} onClick={() => { setError(""); setForm(blank(undefined)); }}>Ajouter une offre</button>}
      </div>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {form && (
        <form className="adm-offerform adm-stack" onSubmit={save}>
          <h3 className="adm-flush">{form.index === null ? "Nouvelle offre" : "Modifier l'offre"}</h3>
          <div className="adm-fields">
            <label>Nom de l'offre<input {...set("name")} autoFocus required maxLength={60} placeholder="Ex : Standard" /></label>
            <label>Budget IA par élève et par mois (€)<input {...set("limit")} required inputMode="decimal" /></label>
            <label>Frais de service par élève et par mois (€)<input {...set("fee")} required inputMode="decimal" /></label>
            <label>Explications et questions par jour<input {...set("daily")} type="number" required min={1} max={500} /></label>
          </div>
          {preview && <p className="lexora-subtle adm-flush" role="status">Environ {roundDown(preview.count).toLocaleString("fr-FR")} explications par élève et par mois.{preview.cappedByDay && " La limite par jour bloque avant le budget : augmentez-la pour en offrir plus."}</p>}
          <div className="adm-actions">
            <button type="button" className="lexora-secondary" onClick={() => { setForm(null); setError(""); }}>Annuler</button>
            <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer l'offre"}</button>
          </div>
        </form>
      )}
      {offers.length === 0 ? <p className="lexora-muted adm-flush">Aucune offre enregistrée.</p> : (
        <div className="adm-offers">
          {offers.map((o, i) => (
            <article key={i} className="adm-stat adm-stat--money adm-offer" aria-label={`Offre ${o.name}`}>
              <h3 className="adm-flush adm-break">{o.name}</h3>
              <div><strong>{euros(o.limitCents + o.feeCents)}</strong><span>HT par élève et par mois</span></div>
              <p className="lexora-subtle adm-flush">{o.limitCents === 0 ? "Sans coach IA" : `Environ ${roundDown(explanations(o.limitCents, o.daily).count).toLocaleString("fr-FR")} explications par mois`}. Budget IA {euros(o.limitCents)}, frais de service {euros(o.feeCents)}.</p>
              <button type="button" className="lexora-primary" aria-label={`Choisir l'offre ${o.name}`} onClick={() => onChoose(o)}>Choisir</button>
              <div className="adm-offeractions">
                <button type="button" className="adm-btn" disabled={busy} aria-label={`Modifier l'offre ${o.name}`} onClick={() => { setError(""); setForm({ index: i, name: o.name, limit: centsText(o.limitCents), fee: centsText(o.feeCents), daily: String(o.daily) }); }}>Modifier</button>
                <button type="button" className="adm-btn adm-btn--danger" disabled={busy} aria-label={`Supprimer l'offre ${o.name}`} onClick={() => remove(i)}>Supprimer</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
