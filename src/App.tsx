// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import "@/pages/phase2.css";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import type { Part } from "@/lib/types";
import { SettingsProvider } from "@/lib/SettingsContext";
import { AuthProvider, useAuth } from "@/lib/AuthContext";
import AuthGate from "@/components/AuthGate";
import ErrorBoundary from "@/components/ErrorBoundary";
const Coach = lazy(() => import("@/pages/Coach"));
import SettingsModal from "@/components/SettingsModal";
import Dashboard from "@/pages/Dashboard";
import Practice from "@/pages/Practice";
import Diagnostic from "@/pages/Diagnostic";
// L'administration (bibliothèque, import, lecteur XLSX) n'est chargée que pour ceux qui l'ouvrent.
const Admin = lazy(() => import("@/pages/Admin"));
import Lessons from "@/pages/Lessons";
import Exam from "@/pages/Exam";
import Stats from "@/pages/Stats";
import Review from "@/pages/Review";
import Listening from "@/pages/Listening";
import Vocab from "@/pages/Vocab";
import Goals from "@/pages/Goals";
import Adaptive from "@/pages/Adaptive";
import { ACTIVATION_ROUTE, currentActivationToken } from "@/lib/activation";
const Activate = lazy(() => import("@/pages/Activate"));
const QuoteRequest = lazy(() => import("@/pages/QuoteRequest"));
import { initSync } from "@/lib/sync";
import OfflineBanner from "@/components/OfflineBanner";
import MobileTabBar from "@/components/MobileTabBar";
import { migrateLegacyMistakes } from "@/lib/tracker";

let started = false;
function startTracking() {
  if (started) return;
  started = true;
  migrateLegacyMistakes();
  initSync();
}

const TITLES: [RegExp, string][] = [
  [/^#\/practice\//, "Entraînement"],
  [/^#\/review/, "Révision"],
  [/^#\/adaptive/, "Entraînement adaptatif"],
  [/^#\/exam/, "Examen blanc"],
  [/^#\/stats/, "Statistiques"],
  [/^#\/vocab/, "Mes mots"],
  [/^#\/goals/, "Mon objectif"],
  [/^#\/lessons/, "Mes leçons"],
  [/^#\/diagnostic/, "Diagnostic"],
  [/^#\/listening/, "Listening · Partie 2"],
  [/^#\/coach/, "Mon coach"],
  [/^#\/admin/, "Administration"],
  [/^#\/activer/, "Activer mon compte"],
  [/^#\/devis/, "Demander un devis"],
];

/** Titre de page et focus du contenu à chaque changement de page (lecteurs d'écran, clavier). */
function useRouteAnnouncements(hash: string, firstRender: { current: boolean }) {
  useEffect(() => {
    const title = TITLES.find(([pattern]) => pattern.test(hash))?.[1];
    document.title = title ? `${title} — Lernoviq` : "Lernoviq — Coach TOEIC";
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const main = document.querySelector<HTMLElement>("main");
    main?.setAttribute("tabindex", "-1");
    // Le focus ne doit pas faire défiler la page : le menu resterait caché au-dessus.
    main?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [hash, firstRender]);
}

function SkipLink() {
  return (
    <a
      href="#contenu"
      className="lexora-skip"
      onClick={(event) => {
        event.preventDefault();
        const main = document.querySelector<HTMLElement>("main");
        main?.setAttribute("tabindex", "-1");
        main?.focus();
      }}
    >
      Aller au contenu
    </a>
  );
}

function useHashRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

/** Contenu de l'application, réservé aux comptes connectés (l'administration a sa propre connexion). */
function Shell({ hash }: { hash: string }) {
  const { enabled, session, recovering } = useAuth();
  const firstRender = useRef(true);
  useRouteAnnouncements(hash, firstRender);
  const isAdminRoute = hash === "#/admin";
  const isActivation = hash.startsWith(ACTIVATION_ROUTE);
  const isQuoteRequest = hash === "#/devis";
  const locked = enabled && (recovering || (!session && !isAdminRoute));
  useEffect(() => {
    if (!locked && !isActivation && !isQuoteRequest) startTracking();
  }, [locked, isActivation, isQuoteRequest]);
  if (isActivation) return <Suspense fallback={<div className="lexora-page"><main className="lexora-shell lexora-content" role="status">Chargement…</main></div>}><Activate key={currentActivationToken()} /></Suspense>;
  if (isQuoteRequest) return <Suspense fallback={<div className="lexora-page"><main className="lexora-shell lexora-content" role="status">Chargement…</main></div>}><QuoteRequest /></Suspense>;
  if (locked) return <AuthGate />;

  const match = hash.match(/^#\/practice\/(part[567])(\?.*)?$/);
  const reviewMatch = hash.match(/^#\/review\/(part[567])$/);
  const content = hash === "#/lessons" ? (
    <Lessons />
  ) : hash === "#/exam" ? (
    <Exam />
  ) : hash === "#/stats" ? (
    <Stats />
  ) : hash === "#/listening/part2" ? (
    <Listening />
  ) : hash === "#/goals" ? (
    <Goals />
  ) : hash === "#/vocab" ? (
    <Vocab />
  ) : hash === "#/review" ? (
    <Review />
  ) : hash === "#/coach" ? (
    <Suspense fallback={<div className="lexora-page"><main className="lexora-shell lexora-content" role="status">Chargement de votre coach…</main></div>}><Coach /></Suspense>
  ) : hash === "#/adaptive" ? (
    <Adaptive />
  ) : isAdminRoute ? (
    <Suspense fallback={<div className="lexora-page"><main className="lexora-shell lexora-content" role="status">Chargement de l'administration…</main></div>}><Admin /></Suspense>
  ) : hash === "#/diagnostic" ? (
    <Diagnostic />
  ) : reviewMatch ? (
    <Practice part={Number(reviewMatch[1].replace("part", "")) as Part} reviewMode />
  ) : match && match[1] ? (
    <Practice part={Number(match[1].replace("part", "")) as Part} search={match[2] ?? ""} />
  ) : (
    <Dashboard />
  );
  return (
    <>
      <SkipLink />
      <ErrorBoundary resetKey={hash}>{content}</ErrorBoundary>
      <MobileTabBar hash={hash} />
      <OfflineBanner />
      <SettingsModal />
    </>
  );
}

export default function App() {
  const hash = useHashRoute();
  return (
    <SettingsProvider>
      <AuthProvider>
        <Shell hash={hash} />
      </AuthProvider>
    </SettingsProvider>
  );
}
