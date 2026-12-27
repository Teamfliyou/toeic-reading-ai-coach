// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import QuoteSimulator, { type KnownSchool } from "@/components/QuoteSimulator";
import SitePage from "@/components/SiteHeader";
import { usePricing } from "@/lib/usePricing";

/** Simulation affichée quand les tarifs sont connus. */
export function SimulatorLoader({ pricing, failed, retry, school }: ReturnType<typeof usePricing> & { school?: KnownSchool }) {
  if (pricing) return <QuoteSimulator pricing={pricing} school={school} />;
  return failed
    ? <div className="lexora-card" role="alert"><p>Les tarifs ne s'affichent pas pour le moment.</p><button type="button" className="lexora-secondary" onClick={retry}>Réessayer</button></div>
    : <p className="lexora-muted sim-loading" role="status">Chargement des tarifs…</p>;
}

/** Page publique : une école ou une administration simule son devis, sans créer de compte. */
export default function QuoteRequest() {
  const state = usePricing();
  return (
    <SitePage>
      <main className="lexora-shell site-section">
        <h1 className="site-title">Simulez votre devis</h1>
        <p className="site-lead">Choisissez vous-même le prix par élève : le total suit. {state.pricing?.instant ? "Votre devis s'affiche aussitôt, prêt à télécharger ou à accepter." : "Nous vous répondons ensuite sur votre page de suivi."}</p>
        <SimulatorLoader {...state} />
      </main>
    </SitePage>
  );
}
