// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import type { ReactNode } from "react";
import { useAuth } from "@/lib/AuthContext";
import { usePricing } from "@/lib/usePricing";
import "@/pages/lexora.css";
import "@/pages/landing.css";

/** En-tête et pied de page du site public. */
export default function SitePage({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const { pricing } = usePricing();
  return (
    <div className="lexora-page site">
      <header className="site-head">
        <div className="lexora-shell">
          <a className="lexora-brand" href="#/presentation"><span className="lexora-mark">L</span><span>Lernoviq</span></a>
          <nav aria-label="Site">
            <a href="#/fonctionnement">Comment ça marche</a>
            <a href="#/ecoles">Écoles</a>
            <a href="#/tarifs">Tarifs</a>
          </nav>
          <div className="site-account">
            {session ? <a className="lexora-primary" href="#/">Ouvrir mon espace</a> : <>
              <a className="site-login" href="#/connexion">Se connecter</a>
              {pricing?.soloOpen ? <a className="lexora-primary" href="#/inscription">Créer mon compte</a> : <a className="lexora-primary" href="#/devis">Simuler un devis</a>}
            </>}
          </div>
        </div>
      </header>
      {children}
      <footer className="site-foot">
        <div className="lexora-shell">
          <p>© 2026 Zayd Fliyou. Lernoviq est une préparation indépendante. TOEIC est une marque déposée d'ETS, qui n'a ni approuvé ni validé ce site.</p>
          <nav aria-label="Pied de page"><a href="#/devis">Simuler un devis</a><a href="#/suivi">Suivre ma demande</a><a href="#/admin">Administration</a></nav>
        </div>
      </footer>
    </div>
  );
}
