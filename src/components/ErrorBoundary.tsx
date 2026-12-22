// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { Component, type ReactNode } from "react";
import "@/pages/lexora.css";

/**
 * Écran de secours : sans lui, une erreur d'affichage (ou un fichier introuvable juste après
 * une mise en ligne) laisserait une page entièrement blanche. Changer de page le referme.
 */
export default class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: { resetKey: string }) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="lexora-page">
        <main className="lexora-shell lexora-content" style={{ maxWidth: 640 }}>
          <section className="lexora-card" role="alert" style={{ marginTop: 40 }}>
            <h1 className="lexora-heading">Cette page n'a pas pu s'afficher</h1>
            <p className="lexora-muted">Vos réponses déjà validées sont conservées. Rechargez la page pour continuer.</p>
            <div className="lexora-actions" style={{ marginTop: 20 }}>
              <a className="lexora-secondary" href="#/">Retour à l'accueil</a>
              <button type="button" className="lexora-primary" onClick={() => window.location.reload()}>Recharger la page</button>
            </div>
          </section>
        </main>
      </div>
    );
  }
}
