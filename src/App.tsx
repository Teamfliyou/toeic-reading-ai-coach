// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import "@/pages/phase2.css";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
const Landing = lazy(() => import("@/pages/Landing"));
const Tracking = lazy(() => import("@/pages/Tracking"));
const SchoolPage = lazy(() => import("@/pages/School"));
import { SchoolContext, schoolRequest, type SchoolAccess } from "@/lib/school";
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
  [/^#\/devis/, "Simuler un devis"],
  [/^#\/suivi/, "Suivre ma demande"],
  [/^#\/ecole$/, "Mon école"],
  [/^#\/ecoles/, "Écoles et administrations"],
  [/^#\/tarifs/, "Tarifs"],
  [/^#\/fonctionnement/, "Comment ça marche"],
  [/^#\/(connexion|inscription)/, "Connexion"],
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

const Waiting = () => <div className="lexora-page"><main className="lexora-shell lexora-content" role="status">Chargement…</main></div>;
const HOME = ["", "#", "#/"];
const LANDING = ["#/presentation", "#/fonctionnement", "#/ecoles", "#/tarifs"];

/** Écoles gérées par le compte connecté. Une panne ne bloque personne : l'application reste utilisable hors ligne. */
function useSchoolAccess(userId: string | undefined, hash: string) {
  const [access, setAccess] = useState<SchoolAccess | null>(null);
  const reload = useCallback(async () => {
    setAccess(userId ? await schoolRequest<SchoolAccess>("context").catch(() => null) : null);
  }, [userId]);
  useEffect(() => { setAccess(null); void reload(); }, [reload]);
  // Un responsable arrive sur son école en se connectant, puis circule librement.
  const welcomed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!userId || !access || welcomed.current === userId) return;
    welcomed.current = userId;
    if (access.schools.length && HOME.includes(hash)) window.location.hash = "#/ecole";
  }, [access, userId, hash]);
  return useMemo(() => ({ access, reload }), [access, reload]);
}

function Suspended() {
  const { signOut } = useAuth();
  return (
    <div className="lexora-page">
      <main className="lexora-shell lexora-content" style={{ maxWidth: 560, minHeight: "100vh", display: "grid", alignContent: "center" }}>
        <h1 className="lexora-heading">Accès suspendu</h1>
        <p className="lexora-muted">L'accès de votre établissement à Lernoviq est suspendu pour le moment. Vos progrès sont conservés. Contactez votre établissement pour en savoir plus.</p>
        <div style={{ marginTop: 20 }}><button type="button" className="lexora-secondary" onClick={() => void signOut()}>Se déconnecter</button></div>
      </main>
    </div>
  );
}

/** Contenu de l'application, réservé aux comptes connectés (l'administration a sa propre connexion). */
function Shell({ hash }: { hash: string }) {
  const { enabled, session, recovering, linkError } = useAuth();
  const school = useSchoolAccess(session?.user.id, hash);
  const firstRender = useRef(true);
  useRouteAnnouncements(hash, firstRender);
  const isAdminRoute = hash === "#/admin";
  const isActivation = hash.startsWith(ACTIVATION_ROUTE);
  const isLogin = hash === "#/connexion" || hash === "#/inscription";
  const isLanding = LANDING.includes(hash) || (enabled && !session && !recovering && !linkError && HOME.includes(hash));
  const isPublic = isActivation || isLanding || hash === "#/devis" || hash === "#/suivi";
  // Une fois connecté, l'écran de connexion laisse la place à l'accueil.
  useEffect(() => { if (isLogin && session && !recovering) window.location.replace("#/"); }, [isLogin, session, recovering]);
  const locked = enabled && (recovering || (!session && !isAdminRoute));
  useEffect(() => {
    if (!locked && !isPublic) startTracking();
  }, [locked, isPublic]);
  if (isPublic && !isActivation) return (
    <SchoolContext.Provider value={school}><SkipLink /><Suspense fallback={<Waiting />}>{hash === "#/devis" ? <QuoteRequest /> : hash === "#/suivi" ? <Tracking /> : <Landing hash={hash} />}</Suspense></SchoolContext.Provider>
  );
  if (isActivation) return <Suspense fallback={<Waiting />}><Activate key={currentActivationToken()} /></Suspense>;
  if (locked) return <AuthGate key={hash === "#/inscription" ? "signup" : "signin"} signup={hash === "#/inscription"} />;
  if (school.access?.suspended && !school.access.schools.length && !isAdminRoute) return <Suspended />;
  if (hash === "#/ecole") return <SchoolContext.Provider value={school}><SkipLink /><Suspense fallback={<Waiting />}><SchoolPage /></Suspense></SchoolContext.Provider>;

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
    <SchoolContext.Provider value={school}>
      <SkipLink />
      <ErrorBoundary resetKey={hash}>{content}</ErrorBoundary>
      <MobileTabBar hash={hash} />
      <OfflineBanner />
      <SettingsModal />
    </SchoolContext.Provider>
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
