// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { euros } from "@/lib/organizations";
import { DAYS, capacity, centsText, parseCents, roundDown, type LimitsInfo } from "@/lib/quotes";
import type { QuoteStart } from "./QuotesTab";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const number = (n: number) => n.toLocaleString("fr-FR");
const unit = (eur: number) => (eur === 0 ? "gratuit" : `${(eur * 100).toLocaleString("fr-FR", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} centime`);

/** Limite par défaut, plafond du site et simulateur « que permet 1 € par mois ? ». */
export default function LimitsTab({ onStart }: { onStart: (start: QuoteStart) => void }) {
  const [info, setInfo] = useState<LimitsInfo | null>(null);
  const [perStudent, setPerStudent] = useState("");
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const apply = useCallback((data: LimitsInfo) => {
    setInfo(data);
    setPerStudent(centsText(data.defaultCents));
    setSite(data.siteCents === null ? "" : centsText(data.siteCents));
  }, []);
  useEffect(() => { adminRequest<LimitsInfo>("limits").then(apply).catch((e) => setError(message(e))); }, [apply]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const defaultCents = parseCents(perStudent);
    const siteCents = site.trim() ? parseCents(site) : null;
    if (defaultCents === null || (site.trim() && siteCents === null)) return setError("Montant invalide : écrivez par exemple 1 ou 1,50.");
    setBusy(true);
    setError("");
    try { apply(await adminRequest<LimitsInfo>("limits-save", { defaultCents, siteCents })); setSaved(true); } catch (err) { setError(message(err)); } finally { setBusy(false); }
  }

  if (!info) return error ? <p role="alert" className="lexora-notice adm-flush">{error}</p> : <p className="lexora-muted" role="status">Chargement…</p>;
  const short = info.maxCents > info.siteEffectiveCents;
  return (
    <div className="adm-stack">
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      <div className="adm-stats">
        <div className="adm-stat adm-stat--money" data-tone="lime"><strong>{euros(info.siteSpentCents)}</strong><span>dépensés en IA ce mois-ci</span></div>
        <div className="adm-stat adm-stat--money"><strong>{euros(info.siteEffectiveCents)}</strong><span>plafond de tout le site</span></div>
        <div className="adm-stat adm-stat--money" data-tone={short ? "warn" : undefined}><strong>{euros(info.maxCents)}</strong><span>au maximum si les {number(info.students)} élèves rattachés utilisent tout</span></div>
      </div>
      {short && <p className="lexora-notice adm-flush" role="status">Le plafond du site est plus bas que la somme des limites des élèves : s'il est atteint, le coach IA s'arrête pour tout le monde jusqu'au mois suivant. Montez-le à {euros(info.maxCents)} ou plus pour garantir la limite de chacun.</p>}
      <form className="lexora-card adm-stack" onSubmit={save}>
        <h2 className="adm-flush">Limites du site</h2>
        <div className="adm-fields">
          <label>Budget IA par élève et par mois (€)<input className="lexora-admin-input" required inputMode="decimal" value={perStudent} onChange={(e) => { setPerStudent(e.target.value); setSaved(false); }} /></label>
          <label>Plafond mensuel de tout le site (€)<input className="lexora-admin-input" inputMode="decimal" placeholder={`Réglage du serveur (${centsText(info.siteEffectiveCents)})`} value={site} onChange={(e) => { setSite(e.target.value); setSaved(false); }} /></label>
        </div>
        <p className="lexora-subtle adm-flush">Cette limite vaut pour chaque élève. Pour une école ou un élève précis, ouvrez l'organisation puis « Limites IA ». 0 € désactive le coach IA.</p>
        <div className="adm-actions">
          {saved && <span role="status" className="adm-tag" data-tone="ok">Enregistré</span>}
          <button className="lexora-primary" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
        </div>
      </form>
      <Simulator info={info} onStart={onStart} />
    </div>
  );
}

function Simulator({ info, onStart }: { info: LimitsInfo; onStart: (start: QuoteStart) => void }) {
  const [text, setText] = useState("1");
  const [mix, setMix] = useState({ explain: "100", followUp: "40", course: "8" });
  const { costs } = info;
  const cents = parseCents(text);
  const actions = [
    { key: "explain", label: "explications d'erreurs", detail: "L'IA explique pourquoi la réponse est fausse et donne une mini-leçon.", cost: costs.explain, perDay: info.daily },
    { key: "followUp", label: "questions au coach", detail: "L'élève pose une question après une explication.", cost: costs.followUp, perDay: info.daily },
    { key: "course", label: "mini-cours personnalisés", detail: "Un cours complet avec exercices, à partir de ses propres erreurs.", cost: costs.course, perDay: info.course },
  ] as const;
  const count = (key: keyof typeof mix) => Math.max(0, Math.floor(Number(mix[key]) || 0));
  // Le pire cas : toutes les demandes du jour en explications (les plus chères), plus tous les mini-cours.
  const everything = DAYS * (info.daily * Math.max(costs.explain, costs.followUp) + info.course * costs.course);
  const total = actions.reduce((sum, a) => sum + count(a.key) * a.cost, 0);
  const share = cents ? (total * 10_000) / cents : total > 0 ? Infinity : 0;
  return (
    <section className="lexora-card adm-stack" aria-label="Simulateur">
      <div>
        <h2>Que peut faire un élève avec ce budget ?</h2>
        <div className="adm-inline"><label className="adm-label">Budget par mois (€)<input className="lexora-admin-input" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} /></label></div>
        <div className="adm-choices" role="group" aria-label="Budgets courants">{[100, 200, 300, 500].map((c) => <button key={c} type="button" className="adm-btn" aria-pressed={cents === c} onClick={() => setText(centsText(c))}>{euros(c)}</button>)}</div>
      </div>
      {cents === null ? <p className="lexora-muted adm-flush">Écrivez un montant, par exemple 1 ou 2,50.</p> : <>
        <div className="adm-choices">
          <button type="button" className="lexora-primary" onClick={() => onStart({ mode: "quote", cents })}>Faire un devis à {euros(cents)}</button>
          <button type="button" className="lexora-secondary" onClick={() => onStart({ mode: "offer", cents })}>Ajouter aux offres</button>
        </div>
        <p className="lexora-muted adm-flush">Avec {euros(cents)} par mois, un élève peut demander <strong>l'un ou l'autre</strong> :</p>
        <div className="adm-stats">
          {actions.map((a) => {
            const c = capacity(cents, a.cost, a.perDay);
            return (
              <div key={a.key} className="adm-stat">
                <strong>{number(roundDown(c.count))}</strong><span>{a.label} par mois</span>
                <p className="lexora-subtle adm-capnote">{a.detail} Environ {unit(a.cost)} l'unité.{" "}
                  {c.cappedByDay && (c.byBudget === Infinity ? `Bloqué par la limite de ${a.perDay} par jour.` : `Le budget en permettrait ${number(roundDown(c.byBudget))}, mais la limite de ${a.perDay} par jour bloque avant.`)}</p>
              </div>
            );
          })}
        </div>
        <p className="lexora-subtle adm-flush">Explications et questions partagent la même limite de {info.daily} par jour ; les mini-cours ont la leur ({info.course} par jour). Ces limites se règlent dans « IA du site », ou pour une seule école dans sa fiche. Un élève qui les atteint toutes, tous les jours, coûterait {everything.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })} par mois.</p>
        <div className="adm-success"><strong>Toujours gratuit et illimité :</strong> exercices, examens blancs, écoute, révisions, vocabulaire, objectifs et statistiques. Une explication déjà donnée à un autre élève pour la même erreur ne coûte rien non plus.</div>
        <h3 className="adm-flush">Tester une utilisation mixte sur un mois</h3>
        <div className="adm-fields">
          {actions.map((a) => <label key={a.key} className="adm-label">{a.label[0].toUpperCase() + a.label.slice(1)}<input className="lexora-admin-input" type="number" min={0} max={a.perDay * DAYS} value={mix[a.key]} onChange={(e) => setMix({ ...mix, [a.key]: e.target.value })} /></label>)}
        </div>
        <div role="status">
          <div className="adm-meter" data-tone={share > 100 ? "warn" : undefined}><span style={{ width: `${Math.min(100, share)}%` }} /></div>
          <p className="adm-flush adm-meterlabel"><strong>{total.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 })}</strong> pour cet élève, {share > 100 ? `au-dessus de sa limite de ${euros(cents)}` : `soit ${Math.round(share)} % de sa limite`}. Pour une classe de 30 : {(total * 30).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })} par mois.</p>
        </div>
      </>}
      <p className="lexora-subtle adm-flush">Estimation pour le modèle {info.model}, à 1 $ = {info.eurPerUsd.toLocaleString("fr-FR")} €{costs.peak && ", calculée au tarif des heures pleines de DeepSeek (le double du tarif normal), donc prudente"}. {costs.measured ? "Les explications utilisent la moyenne réelle mesurée sur le site." : "Les tailles de réponse sont estimées ; la moyenne réelle les remplacera après 20 explications."}</p>
    </section>
  );
}
