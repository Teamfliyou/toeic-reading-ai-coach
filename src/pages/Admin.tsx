// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import "./lexora.css";
import "@/components/admin/bank.css";
import "@/components/admin/admin.css";
import StudioTab from "@/components/admin/StudioTab";
import TeamTab from "@/components/admin/TeamTab";
import OverviewTab from "@/components/admin/OverviewTab";
import PaymentsTab, { type PaymentFilter } from "@/components/admin/PaymentsTab";
import OrganizationsTab from "@/components/admin/OrganizationsTab";
import ReportsTab from "@/components/admin/ReportsTab";
import AuditTab from "@/components/admin/AuditTab";
import LibraryTab from "@/components/admin/LibraryTab";
import GenerationJobs from "@/components/admin/GenerationJobs";
import LimitsTab from "@/components/admin/LimitsTab";
import QuotesTab, { type QuoteStart } from "@/components/admin/QuotesTab";
import AiTab from "@/components/admin/AiTab";
import { adminRequest } from "@/lib/bank/api";
import type { Filters } from "@/lib/bank/types";
import type { AdminOverview, OrgSection } from "@/lib/overview";

type Tab = "overview" | "payments" | "generate" | "bulk" | "library" | "reports" | "organizations" | "quotes" | "limits" | "ai" | "users" | "audit";
type User = { username: string; role: string };
interface TabInfo { id: Tab; label: string; title: string; intro: string; icon: string; admin?: boolean }

const GROUPS: { label: string; tabs: TabInfo[] }[] = [
  { label: "Clients", tabs: [
    { id: "overview", label: "Vue d'ensemble", title: "Vue d'ensemble", intro: "Ce qui vous attend, l'argent reçu et la consommation de chaque organisation.", icon: "M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6", admin: true },
    { id: "organizations", label: "Organisations", title: "Organisations", intro: "Chaque école ou entreprise : ses élèves, ses paiements, ses limites et ses accès.", icon: "M4 21V5l8-3 8 3v16M2 21h20M9 9h.01M15 9h.01M9 13h.01M15 13h.01M10 21v-4h4v4", admin: true },
    { id: "quotes", label: "Devis", title: "Devis", intro: "Recevez les demandes, préparez les devis et suivez les réponses.", icon: "M6 2h9l5 5v15H6zM14 2v6h6M9.5 13h7M9.5 17h7", admin: true },
    { id: "payments", label: "Paiements", title: "Paiements", intro: "Confirmez les paiements reçus et relancez les retards.", icon: "M3 6h18v12H3zM3 10h18M7 15h4", admin: true },
  ] },
  { label: "Questions", tabs: [
    { id: "library", label: "Bibliothèque", title: "Bibliothèque", intro: "Toutes les questions du site : recherche, modification, publication et import.", icon: "M4 4h5v16H4zM9 4h5v16H9zM15.5 5l4-1 3 15-4 1z" },
    { id: "generate", label: "Studio", title: "Studio de questions", intro: "Générez un petit lot avec l'IA, relisez-le, puis publiez-le.", icon: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 17v4M17 19h4" },
    { id: "bulk", label: "Génération massive", title: "Génération massive", intro: "Créez des centaines de questions en brouillon, par lots.", icon: "M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5" },
    { id: "reports", label: "Signalements", title: "Signalements", intro: "Erreurs signalées par les élèves dans les questions.", icon: "M5 21V4M5 4h13l-3 4.5L18 13H5" },
  ] },
  { label: "Réglages", tabs: [
    { id: "ai", label: "IA du site", title: "IA du site", intro: "Le modèle qui répond aux élèves et ses limites d'utilisation.", icon: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4", admin: true },
    { id: "limits", label: "Limites et coûts", title: "Limites et coûts", intro: "Le budget IA de chaque élève, et ce qu'il permet de faire.", icon: "M4 18a8 8 0 1116 0M12 18l4-6M4 18h16", admin: true },
    { id: "users", label: "Équipe", title: "Équipe", intro: "Les personnes qui ont accès à cette administration.", icon: "M9 11a4 4 0 100-8 4 4 0 000 8zM2 21v-1a6 6 0 016-6h2a6 6 0 016 6v1M16 3.5a4 4 0 010 7M19 14.5a6 6 0 013 5.5v1", admin: true },
    { id: "audit", label: "Journal", title: "Journal", intro: "L'historique des actions sensibles.", icon: "M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z", admin: true },
  ] },
];
const TABS = GROUPS.flatMap((g) => g.tabs);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const request = (action: string, body: unknown) => adminRequest<Record<string, never>>(action, body);

export default function Admin() {
  const [status, setStatus] = useState<"loading" | "locked" | "ready" | "unconfigured" | "setup">("loading");
  const [user, setUser] = useState<User | null>(null);
  const [publicationConfigured, setPublicationConfigured] = useState(false);
  const [tab, setTab] = useState<Tab>("library");
  const [filters, setFilters] = useState<Filters | undefined>(undefined);
  const [quoteStart, setQuoteStart] = useState<QuoteStart | undefined>(undefined);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [overviewError, setOverviewError] = useState("");
  const [paymentStart, setPaymentStart] = useState<PaymentFilter | undefined>(undefined);
  const [orgStart, setOrgStart] = useState<{ id: string; section: OrgSection } | undefined>(undefined);
  const [visit, setVisit] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [error, setError] = useState("");
  const main = useRef<HTMLElement>(null);
  const isAdmin = user?.role === "admin";

  const enter = (next: User) => {
    setUser(next);
    setTab(next.role === "admin" ? "overview" : "library");
    setStatus("ready");
  };
  useEffect(() => {
    fetch("/api/admin?action=session", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((data) => {
        setPublicationConfigured(Boolean(data.publicationConfigured));
        if (data.configured && data.authenticated && data.user) enter(data.user);
        else setStatus(!data.configured ? "unconfigured" : data.needsSetup ? "setup" : "locked");
      })
      .catch(() => { setStatus("unconfigured"); setError("Service administrateur indisponible sur cet hébergement."); });
  }, []);

  const loadOverview = useCallback(async () => {
    setOverviewError("");
    try { setOverview(await adminRequest<AdminOverview>("overview")); } catch (e) { setOverviewError(message(e)); }
  }, []);
  // Les compteurs du menu suivent ce qui vient d'être traité dans l'onglet quitté.
  useEffect(() => { if (status === "ready" && isAdmin) void loadOverview(); }, [status, isAdmin, tab, loadOverview]);

  const select = (next: Tab, start?: QuoteStart, more: { payments?: PaymentFilter; organization?: { id: string; section: OrgSection } } = {}) => {
    setQuoteStart(start);
    setPaymentStart(more.payments);
    setOrgStart(more.organization);
    setVisit((v) => v + 1);
    setTab(next);
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  };
  const openLibrary = (f: Filters) => { setFilters(f); setNonce((n) => n + 1); select("library"); };
  async function logout() {
    try { await adminRequest("logout"); } catch { /* La session expire d'elle-même. */ } finally { setUser(null); setOverview(null); setStatus("locked"); }
  }

  if (status !== "ready" || !user) return (
    <div className="lexora-page">
      <main className="adm-gate">
        <a className="lexora-brand" href="#/"><span className="lexora-mark">L</span> Lernoviq</a>
        {status === "loading" ? <p className="lexora-muted" role="status">Chargement de l'espace privé…</p>
          : status === "unconfigured" ? <section className="lexora-card"><h1>Configuration requise</h1><p className="lexora-muted adm-flush">Définissez SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY et ADMIN_SESSION_SECRET (32 caractères minimum) sur le serveur, puis vérifiez la table lexora_admin_users dans Supabase.</p></section>
          : status === "setup" ? <SetupForm onDone={() => setStatus("locked")} />
          : <LoginForm onDone={enter} />}
        {error && <p className="lexora-notice adm-flush" role="alert">{error}</p>}
        <a href="#/" className="lexora-smalllink">← Retour au site</a>
      </main>
    </div>
  );

  const info = TABS.find((t) => t.id === tab)!;
  const openOrg = (id: string, section: OrgSection) => select("organizations", undefined, { organization: { id, section } });
  const count: Partial<Record<Tab, number>> = overview ? { quotes: overview.requests, payments: overview.payments.filter((p) => p.state === "declared" || p.state === "late").length } : {};
  const needsOverview = tab === "overview" || tab === "payments";
  return (
    <div className="lexora-page adm">
      <aside className="adm-side">
        <a className="lexora-brand" href="#/admin"><span className="lexora-mark">L</span> Lernoviq</a>
        <nav className="adm-nav" aria-label="Administration">
          {GROUPS.map((group) => {
            const tabs = group.tabs.filter((t) => isAdmin || !t.admin);
            return tabs.length > 0 && (
              <div key={group.label} className="adm-navgroup" role="group" aria-label={group.label}>
                <p aria-hidden="true">{group.label}</p>
                {tabs.map((t) => (
                  <button key={t.id} type="button" className="adm-navitem" aria-current={tab === t.id ? "page" : undefined} onClick={() => select(t.id)}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={t.icon} /></svg>
                    {t.label}{Boolean(count[t.id]) && <span className="adm-count" aria-label={`${count[t.id]} à traiter`}>{count[t.id]}</span>}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="adm-me">
          <span className="adm-avatar" aria-hidden="true">{user.username[0].toUpperCase()}</span>
          <div><strong>{user.username}</strong><small>{isAdmin ? "Administrateur" : "Éditeur"}</small></div>
          <a href="#/">Voir le site</a>
          <button type="button" onClick={logout}>Quitter</button>
        </div>
      </aside>
      <main className="adm-main" ref={main} tabIndex={-1}>
        <header><h1>{info.title}</h1><p className="lexora-muted">{info.intro}</p></header>
        {needsOverview && overviewError && <div role="alert" className="lexora-notice adm-orghead" style={{ marginBottom: 20 }}><span className="adm-row-main">{overviewError}</span><button type="button" className="adm-btn" onClick={() => void loadOverview()}>Réessayer</button></div>}
        {needsOverview ? (!overview ? !overviewError && <p className="lexora-muted" role="status">Chargement…</p>
            : tab === "overview" ? <OverviewTab data={overview} onOpen={openOrg} onQuotes={() => select("quotes")} onBank={() => select("quotes", { mode: "settings" })} onPayments={(payments) => select("payments", undefined, { payments })} />
            : <PaymentsTab key={visit} data={overview} start={paymentStart} onReload={loadOverview} onOpen={openOrg} />)
          : tab === "organizations" ? <OrganizationsTab key={visit} start={orgStart} onChange={loadOverview} />
          : tab === "quotes" ? <QuotesTab key={visit} start={quoteStart} onChange={loadOverview} />
          : tab === "limits" ? <LimitsTab onStart={(start) => select("quotes", start)} />
          : tab === "library" ? <LibraryTab isAdmin={isAdmin} initialFilters={filters} nonce={nonce} />
          : tab === "bulk" ? <GenerationJobs isAdmin={isAdmin} onOpenLibrary={openLibrary} />
          : tab === "reports" ? <ReportsTab request={request} />
          : tab === "audit" ? <AuditTab request={request} />
          : tab === "ai" ? <AiTab request={request} />
          : tab === "users" ? <TeamTab currentUser={user.username} />
          : <StudioTab publicationConfigured={publicationConfigured} />}
      </main>
    </div>
  );
}

function LoginForm({ onDone }: { onDone: (user: User) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onDone((await adminRequest<{ user: User }>("login", { username, password })).user);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return (
    <form className="lexora-card" onSubmit={submit}>
      <div><h1>Administration</h1><p className="lexora-muted adm-flush">Connectez-vous avec votre compte d'équipe.</p></div>
      <label>Identifiant<input className="lexora-admin-input" required autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
      <label>Mot de passe<input className="lexora-admin-input" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {error && <p className="lexora-notice adm-flush" role="alert">{error}</p>}
      <button className="lexora-primary" disabled={busy}>{busy ? "Connexion…" : "Se connecter"}</button>
    </form>
  );
}

function SetupForm({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({ setupCode: "", username: "", password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const field = (key: keyof typeof form) => ({ className: "lexora-admin-input", required: true, value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (form.password !== form.confirm) return setError("Les mots de passe ne correspondent pas.");
    setBusy(true);
    setError("");
    try {
      await adminRequest("setup", { setupCode: form.setupCode, username: form.username, password: form.password });
      onDone();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return (
    <form className="lexora-card" onSubmit={submit}>
      <div><h1>Créer le compte administrateur</h1><p className="lexora-muted adm-flush">Étape unique, possible seulement tant qu'aucun compte n'existe. Le code de configuration est la valeur ADMIN_INITIAL_PASSWORD définie sur le serveur.</p></div>
      <label>Code de configuration<input type="password" autoComplete="off" {...field("setupCode")} /></label>
      <label>Identifiant<input autoComplete="username" minLength={3} maxLength={32} pattern="[A-Za-z][A-Za-z0-9_.\-]{2,31}" {...field("username")} /></label>
      <label>Mot de passe (12 caractères minimum)<input type="password" minLength={12} maxLength={256} autoComplete="new-password" {...field("password")} /></label>
      <label>Confirmer le mot de passe<input type="password" minLength={12} autoComplete="new-password" {...field("confirm")} /></label>
      {error && <p className="lexora-notice adm-flush" role="alert">{error}</p>}
      <button className="lexora-primary" disabled={busy}>{busy ? "Création…" : "Créer mon compte"}</button>
    </form>
  );
}
