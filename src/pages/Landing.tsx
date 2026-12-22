// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useEffect, useState } from "react";
import SitePage from "@/components/SiteHeader";
import { shortEuros } from "@/components/QuoteSimulator";
import { usePricing } from "@/lib/usePricing";
import { SimulatorLoader } from "./QuoteRequest";

const OPTIONS = [
  { key: "A", text: "was", why: "« was » s'accorde avec « the manager ». Mais avec « neither… nor », c'est le sujet le plus proche du verbe qui compte." },
  { key: "B", text: "were", why: "Avec « neither… nor », le verbe s'accorde avec le sujet le plus proche : « his assistants », au pluriel." },
  { key: "C", text: "is", why: "« is » est au singulier, alors que le sujet le plus proche du verbe, « his assistants », est au pluriel." },
  { key: "D", text: "has been", why: "« has been » est au singulier. Le sujet le plus proche du verbe, « his assistants », demande un pluriel." },
];
const RIGHT = "B";

/** Une vraie question de l'application, à essayer sans compte. */
function TryQuestion() {
  const [picked, setPicked] = useState<string | null>(null);
  const answer = OPTIONS.find((o) => o.key === picked);
  return (
    <section className="try" aria-label="Essayer une question">
      <p className="try-label">Essayez : partie 5, phrase à compléter</p>
      <p className="try-question" lang="en">Neither the manager nor his assistants <span aria-label="mot manquant">______</span> able to attend the meeting.</p>
      <div className="try-options">
        {OPTIONS.map((o) => (
          <button key={o.key} type="button" lang="en" aria-pressed={picked === o.key} data-result={picked && (o.key === RIGHT ? "right" : o.key === picked ? "wrong" : undefined)} onClick={() => setPicked(o.key)}>
            <span>{o.key}</span>{o.text}
          </button>
        ))}
      </div>
      <div className="try-answer" role="status">
        {answer ? <><strong>{answer.key === RIGHT ? "Exact." : "C'est le piège. La bonne réponse est « were »."}</strong> {answer.why}</> : "Choisissez une réponse pour voir l'explication."}
      </div>
    </section>
  );
}

const STEPS = [
  { title: "Vous répondez", text: "Des questions au format des parties 5, 6 et 7 du TOEIC, et de la partie 2 à l'écoute. Un diagnostic vous aide à démarrer." },
  { title: "Le coach explique", text: "Pour chaque erreur, il dit en français pourquoi votre réponse ne va pas, et quelle règle retenir. Vous pouvez lui poser une question." },
  { title: "Vous retravaillez", text: "Les questions ratées reviennent quelques jours plus tard, jusqu'à ce que vous les réussissiez." },
];
const TOOLS = [
  ["Examen blanc", "Les parties 5, 6 et 7 à la suite, en 75 minutes, avec une estimation de votre score Reading sur 495."],
  ["Entraînement adaptatif", "La séance se concentre sur les pièges qui vous font perdre des points."],
  ["Mini-cours", "Quand une erreur se répète, le coach prépare une leçon et des exercices sur ce point."],
  ["Mes mots", "Le vocabulaire rencontré dans les exercices, à réviser quand vous voulez."],
];
const FAQ = [
  ["Comment l'école reçoit-elle son accès ?", "Après l'envoi de la simulation, vous obtenez une page de suivi. Quand nous acceptons, vous y validez le devis, choisissez un mot de passe et votre espace s'ouvre."],
  ["Comment les élèves se connectent-ils ?", "Vous importez une liste Excel ou CSV. Chaque élève reçoit de votre part un lien personnel, avec lequel il choisit son mot de passe."],
  ["Et si notre demande sort du cadre ?", "Décrivez-la dans « Un besoin particulier ». Nous vous proposons alors un devis ajusté, que vous pouvez accepter ou refuser."],
  ["Le score affiché est-il officiel ?", "Non. C'est une estimation pour suivre vos progrès. Seul l'examen passé auprès d'ETS donne un score officiel."],
];

/** Site vitrine : essai d'une question, fonctionnement, écoles, tarifs et simulation de devis. */
export default function Landing({ hash }: { hash: string }) {
  const state = usePricing();
  const ready = Boolean(state.pricing);
  useEffect(() => {
    const target = document.getElementById(hash.replace("#/", "section-"));
    // Après le retour en haut de page fait à chaque changement d'adresse.
    const timer = setTimeout(() => target?.scrollIntoView(), 0);
    return () => clearTimeout(timer);
  }, [hash, ready]);

  return (
    <SitePage>
      <main>
        <section className="lexora-shell site-hero">
          <div>
            <h1>Au TOEIC, comprenez chaque erreur.</h1>
            <p className="site-lead">Lernoviq vous entraîne, repère le piège où vous êtes tombé et vous l'explique en français. Puis il vous le repose jusqu'à ce que ce soit acquis.</p>
            <div className="site-actions">{state.pricing?.soloOpen
              ? <><a className="lexora-primary" href="#/inscription">Créer mon compte</a><a className="lexora-secondary" href="#/ecoles">Je suis une école</a></>
              : <><a className="lexora-primary" href="#/devis">Simuler le devis de mon école</a><a className="lexora-secondary" href="#/tarifs">Voir les tarifs</a></>}</div>
          </div>
          <TryQuestion />
        </section>

        <section id="section-fonctionnement" className="lexora-shell site-section">
          <h2 className="site-title">Comment ça marche</h2>
          <ol className="site-steps">{STEPS.map((s) => <li key={s.title}><h3>{s.title}</h3><p>{s.text}</p></li>)}</ol>
          <dl className="site-tools">{TOOLS.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
        </section>

        <section id="section-ecoles" className="site-dark">
          <div className="lexora-shell site-section">
            <div>
              <h2 className="site-title">Pour les écoles et les administrations</h2>
              <p className="site-lead">Vous gérez vos élèves vous-même, depuis un espace réservé à votre établissement.</p>
              <a className="lexora-primary" href="#/devis">Simuler mon devis</a>
            </div>
            <ul>
              <li><strong>Inscrivez une classe d'un coup</strong>Importez votre liste Excel : les comptes et les liens personnels sont créés.</li>
              <li><strong>Voyez qui travaille</strong>Nombre de réponses, taux de réussite et dernière activité de chaque élève.</li>
              <li><strong>Gardez un budget fixe</strong>Vous choisissez le prix par élève. Le nombre de places et la durée sont écrits sur le devis.</li>
            </ul>
          </div>
        </section>

        <section id="section-tarifs" className="lexora-shell site-section">
          <h2 className="site-title">Tarifs</h2>
          {state.pricing && (
            <div className="site-solo">
              <div><h3>Pour vous</h3><p>Tous les exercices, les examens blancs, les révisions et le coach IA.</p></div>
              <p className="site-price"><strong>{shortEuros(state.pricing.soloCents)}</strong> par mois</p>
              {state.pricing.soloOpen
                ? <div><a className="lexora-primary" href="#/inscription">Créer mon compte</a>{state.pricing.soloNote && <p className="lexora-subtle">{state.pricing.soloNote}</p>}</div>
                : <div><strong>Pas possible pour l'instant</strong><p className="lexora-subtle">Les inscriptions des particuliers ne sont pas encore ouvertes.</p></div>}
            </div>
          )}
          <h3 className="site-subtitle">Pour votre établissement</h3>
          <p className="site-lead">{state.pricing && state.pricing.orgCents > 0 && <>{shortEuros(state.pricing.orgCents)} de frais de service par mois, plus le prix par élève que vous choisissez, à partir de {shortEuros(state.pricing.levels[0].priceCents)}. </>}Le total s'affiche tout de suite.</p>
          <SimulatorLoader {...state} />
        </section>

        <section className="lexora-shell site-section site-faq">
          <h2 className="site-title">Questions fréquentes</h2>
          <div>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </section>
      </main>
    </SitePage>
  );
}
