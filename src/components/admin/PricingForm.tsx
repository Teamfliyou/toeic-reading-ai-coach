// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros } from "@/lib/organizations";
import { capacity, centsText, offerFor, parseCents, roundDown, type LimitsInfo, type SitePricing } from "@/lib/quotes";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Tarifs affichés sur le site : prix particulier, et bornes de la simulation des écoles. */
export default function PricingForm({ pricing, limits, onSaved }: { pricing: SitePricing; limits: LimitsInfo; onSaved: (pricing: SitePricing) => void }) {
  const [form, setForm] = useState({ solo: centsText(pricing.soloCents), soloNote: pricing.soloNote, org: centsText(pricing.orgCents), min: centsText(pricing.minCents), max: centsText(pricing.maxCents), advised: centsText(pricing.defaultCents), aiPct: String(pricing.aiPct), dueDays: String(pricing.dueDays) });
  const [autoAccept, setAutoAccept] = useState(pricing.autoAccept);
  const [list, setList] = useState(pricing.commitments.map((c) => ({ months: String(c.months), pct: String(c.pct) })));
  const [soloOpen, setSoloOpen] = useState(pricing.soloOpen);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof form) => ({ className: "lexora-admin-input", value: form[key], onChange: (e: { target: { value: string } }) => { setForm({ ...form, [key]: e.target.value }); setSaved(false); } });
  const change = (i: number, key: "months" | "pct") => ({ className: "lexora-admin-input", value: list[i][key], onChange: (e: { target: { value: string } }) => { setList(list.map((c, j) => (j === i ? { ...c, [key]: e.target.value } : c))); setSaved(false); } });
  const advised = parseCents(form.advised) ?? 0;
  const { limitCents: ai, daily } = offerFor(advised, Number(form.aiPct) || 0, limits.costs.explain);

  async function save(e: FormEvent) {
    e.preventDefault();
    const [soloCents, orgCents, minCents, maxCents, defaultCents] = [form.solo, form.org, form.min, form.max, form.advised].map(parseCents);
    if ([soloCents, orgCents, minCents, maxCents, defaultCents].includes(null)) return setError("Un montant est invalide : écrivez par exemple 10.");
    setBusy(true);
    setError("");
    try {
      const out = await adminRequest<{ pricing: SitePricing }>("pricing-save", { soloCents, soloOpen, orgCents, minCents, maxCents, defaultCents, soloNote: form.soloNote, aiPct: Number(form.aiPct), dueDays: Number(form.dueDays), autoAccept, commitments: list.map((c) => ({ months: Number(c.months), pct: Number(c.pct) })) });
      onSaved(out.pricing);
      setSaved(true);
    } catch (err) { setError(message(err)); } finally { setBusy(false); }
  }
  return (
    <form className="adm-stack" onSubmit={save}>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      <section className="lexora-card adm-stack">
        <h2 className="adm-flush">Particuliers</h2>
        <div className="adm-fields">
          <label>Prix par mois (€)<input {...set("solo")} required inputMode="decimal" /></label>
          <label>Précision sous le bouton<input {...set("soloNote")} maxLength={200} /></label>
        </div>
        <label style={{ display: "flex", gap: 10, alignItems: "center" }}><input type="checkbox" checked={soloOpen} onChange={(e) => { setSoloOpen(e.target.checked); setSaved(false); }} />Inscriptions ouvertes aux particuliers</label>
        <p className="lexora-subtle adm-flush">{soloOpen ? "Chacun peut créer un compte. Le prix est seulement affiché : le site n'encaisse pas encore de paiement." : "Le site affiche le prix avec la mention « Pas possible pour l'instant »."}</p>
      </section>
      <section className="lexora-card adm-stack">
        <h2 className="adm-flush">Écoles et administrations</h2>
        <div className="adm-fields">
          <label>Frais de service par établissement et par mois (€ HT)<input {...set("org")} required inputMode="decimal" /></label>
          <label>Prix minimum par élève et par mois (€ HT)<input {...set("min")} required inputMode="numeric" /></label>
          <label>Prix conseillé (€ HT)<input {...set("advised")} required inputMode="numeric" /></label>
          <label>Prix maximum (€ HT)<input {...set("max")} required inputMode="numeric" /></label>
          <label>Part du prix réservée à l'IA (%)<input type="number" {...set("aiPct")} required min={0} max={100} /></label>
        </div>
        <p className="lexora-subtle adm-flush">Au prix conseillé, chaque élève a {euros(ai)} de budget IA, soit environ {roundDown(capacity(ai, limits.costs.explain, daily).count).toLocaleString("fr-FR")} explications par mois, et il vous reste {euros(advised - ai)}, en plus des frais de service. Les écoles ne voient pas cette répartition.</p>
        <h3 className="adm-flush">Durées d'engagement</h3>
        {list.map((_, i) => (
          <div key={i} className="adm-inline">
            <label className="adm-narrow">Mois<input type="number" {...change(i, "months")} required min={1} max={60} /></label>
            <label className="adm-narrow">Remise (%)<input type="number" {...change(i, "pct")} required min={0} max={100} step="0.1" /></label>
            <button type="button" className="adm-btn adm-btn--danger" disabled={list.length === 1} onClick={() => { setList(list.filter((_, j) => j !== i)); setSaved(false); }}>Retirer</button>
          </div>
        ))}
        <div><button type="button" className="adm-btn" disabled={list.length >= 8} onClick={() => { setList([...list, { months: "", pct: "0" }]); setSaved(false); }}>Ajouter une durée</button></div>
      </section>
      <section className="lexora-card adm-stack">
        <h2 className="adm-flush">Réponse et paiement</h2>
        <div className="adm-fields">
          <label>Envoyer le devis sans attendre votre accord<select className="lexora-admin-input" value={autoAccept} onChange={(e) => { setAutoAccept(e.target.value as SitePricing["autoAccept"]); setSaved(false); }}><option value="none">Jamais</option><option value="clients">Pour les écoles déjà clientes</option><option value="all">Pour toutes les demandes</option></select></label>
          <label>Délai de paiement (jours)<input type="number" {...set("dueDays")} required min={0} max={120} /></label>
        </div>
        <p className="lexora-subtle adm-flush">{autoAccept === "all" ? "N'importe qui pourra ouvrir un espace école avant d'avoir payé, sans que vous ayez vérifié son identité." : autoAccept === "clients" ? "Une école cliente qui renouvelle ou ajoute des places reçoit son devis aussitôt. Vous répondez vous-même aux nouvelles écoles." : "Vous répondez vous-même à chaque demande."}{autoAccept !== "none" && " Une demande avec un besoin particulier, ou d'une école en retard de paiement, vous attend toujours."}</p>
      </section>
      <div className="adm-actions">
        {saved && <span role="status" className="adm-tag" data-tone="ok">Enregistré, visible sur le site d'ici une minute</span>}
        <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer les tarifs"}</button>
      </div>
    </form>
  );
}
