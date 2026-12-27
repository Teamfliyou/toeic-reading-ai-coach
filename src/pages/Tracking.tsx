// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import CopyButton from "@/components/admin/CopyButton";
import { PrintQuote } from "@/components/admin/QuotePaper";
import "@/components/admin/admin.css";
import SitePage from "@/components/SiteHeader";
import { useAuth } from "@/lib/AuthContext";
import { currentTrackingToken, trackingUrl } from "@/lib/activation";
import { euros, frDate } from "@/lib/organizations";
import { installments, isServiceFee, SCHEDULE_LABELS } from "@/lib/quotes";
import { acceptQuote, declineQuote, priceSummary, trackRequest, useSchool, type PublicQuote, type Tracking as Info } from "@/lib/school";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Page personnelle d'une demande de devis : réponse, validation et ouverture de l'espace école. */
export default function Tracking() {
  const [token] = useState(currentTrackingToken);
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!token) return;
    setError("");
    try { setInfo(await trackRequest(token)); } catch (e) { setError(message(e)); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const changed = info?.quote && (info.quote.students !== info.students || info.quote.months !== info.months || info.quote.unitCents !== info.priceCents || info.quote.discountPct !== info.discountPct || info.quote.extras.some((e) => !isServiceFee(e, info.quote!.months)));
  const title = !info ? "Suivre ma demande" : {
    pending: "Votre demande est bien arrivée", proposal: changed ? "Nous vous proposons ce devis" : "Votre demande est acceptée",
    expired: "Ce devis a expiré", declined: "Vous avez refusé ce devis", refused: "Votre demande n'a pas été retenue", open: "Votre espace est ouvert",
  }[info.state];

  return (
    <SitePage>
      <main className="lexora-shell site-section track">
        <h1 className="site-title">{title}</h1>
        {error && <p role="alert" className="lexora-notice">{error}</p>}
        {!token ? <><p className="site-lead">Ouvrez le lien de suivi que vous avez gardé après votre demande. Vous n'en avez pas encore ?</p><div><a className="lexora-primary" href="#/devis">Simuler un devis</a></div></>
          : !info ? (error ? <div><button type="button" className="lexora-secondary" onClick={() => void load()}>Réessayer</button></div> : <p className="lexora-muted" role="status">Chargement de votre demande…</p>) : <>
          {info.state === "pending" && <>
            <p className="site-lead">Nous étudions la demande de {info.client}. La réponse s'affichera sur cette page : gardez son lien pour y revenir.</p>
            <div className="lexora-card track-link"><span><strong>Votre lien de suivi</strong><br /><span className="lexora-subtle">Il donne accès à votre devis : ne le partagez qu'avec votre établissement.</span></span><CopyButton text={trackingUrl(window.location.origin, token)} className="lexora-secondary" /></div>
            <div><button type="button" className="lexora-secondary" onClick={() => void load()}>Actualiser</button></div>
          </>}
          {info.state === "refused" && <p className="site-lead track-lines">{info.reply || "Nous ne pouvons pas y donner suite pour le moment."}</p>}
          {info.state === "declined" && <p className="site-lead">Vous pouvez refaire une simulation avec un autre budget ou une autre durée.</p>}
          {info.state === "expired" && <p className="site-lead">Il était valable jusqu'au {frDate(info.quote!.validUntil)}. Refaites une simulation pour en recevoir un nouveau.</p>}
          {["refused", "declined", "expired"].includes(info.state) && <div><a className="lexora-primary" href="#/devis">Refaire une simulation</a></div>}
          {info.state === "open" && <><p className="site-lead">Connectez-vous pour inscrire vos élèves et suivre leur activité.</p><div><a className="lexora-primary" href="#/ecole">Ouvrir mon espace</a></div></>}
          {info.quote && ["proposal", "open"].includes(info.state) && <QuoteSummary quote={info.quote} asked={changed && info.state === "proposal" ? info : null} />}
          {info.state === "proposal" && <Validate token={token} info={info} onChange={load} />}
          {info.state === "pending" && info.students && info.months && info.priceCents !== null && (
            <section className="lexora-card"><h2>Votre simulation</h2><dl>
              <div><dt>Établissement</dt><dd>{info.client}</dd></div>
              <div><dt>Élèves</dt><dd>{info.students.toLocaleString("fr-FR")}</dd></div>
              <div><dt>Prix par élève et par mois</dt><dd>{euros(info.priceCents)}</dd></div>
              <div><dt>Engagement</dt><dd>{info.months} mois</dd></div>
              <div><dt>Paiement</dt><dd>{SCHEDULE_LABELS[info.schedule]}</dd></div>
            </dl></section>
          )}
        </>}
      </main>
    </SitePage>
  );
}

/** Devis en clair ; `asked` montre ce qui a changé par rapport à la demande. */
export function QuoteSummary({ quote: q, asked = null }: { quote: PublicQuote; asked?: Info | null }) {
  const sum = priceSummary(q);
  const plan = installments(sum.total, q.months, q.schedule);
  const taxed = q.vatPct > 0;
  const was = (before: number | null | undefined, now: number, show: (n: number) => string) => asked && before !== null && before !== undefined && before !== now && <del>{show(before)}</del>;
  return (
    <section className="lexora-card">
      <h2>Devis {q.number}</h2>
      <p className="lexora-muted track-lines">{q.description}</p>
      <dl>
        <div><dt>Élèves</dt><dd>{was(asked?.students, q.students, String)}{q.students.toLocaleString("fr-FR")}</dd></div>
        <div><dt>Prix par élève et par mois{taxed && " HT"}</dt><dd>{was(asked?.priceCents, q.unitCents, euros)}{euros(q.unitCents)}</dd></div>
        <div><dt>Engagement</dt><dd>{was(asked?.months, q.months, (n) => `${n} mois`)}{q.months} mois</dd></div>
        {q.extras.map((e, i) => <div key={i}><dt>{e.label}{e.quantity > 1 && ` × ${e.quantity}`}</dt><dd>{euros(e.quantity * e.unitCents)}</dd></div>)}
        {sum.discount > 0 && <div><dt>Remise {q.discountPct.toLocaleString("fr-FR")} %</dt><dd>−{euros(sum.discount)}</dd></div>}
        <div><dt>Soit par mois{q.extras.some((e) => !isServiceFee(e, q.months)) && ", hors lignes ajoutées"}</dt><dd>{euros(sum.monthlyNet)}{taxed && " HT"}</dd></div>
        {taxed && <div><dt>Total HT</dt><dd>{euros(sum.net)}</dd></div>}
        <div><dt>Total sur {q.months} mois{taxed && ", TVA comprise"}</dt><dd>{euros(sum.total)}</dd></div>
        <div><dt>Paiement</dt><dd>{SCHEDULE_LABELS[q.schedule ?? "once"]}{plan.count > 1 && ` : ${plan.count} × ${euros(plan.cents)}`}</dd></div>
      </dl>
      {!taxed && q.vatNote && <p className="lexora-subtle">{q.vatNote}</p>}
      {q.terms && <p className="lexora-subtle track-lines" style={{ margin: "12px 0 0" }}>{q.terms}</p>}
      <div style={{ marginTop: 18 }}><PrintQuote quote={q} /></div>
    </section>
  );
}

function Validate({ token, info, onChange }: { token: string; info: Info; onChange: () => Promise<void> }) {
  const { session, signIn, signOut } = useAuth();
  const { reload } = useSchool();
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const q = info.quote!;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!session && info.hasAccount) await signIn(info.email, password, false);
      const known = Boolean(session) || info.hasAccount;
      await acceptQuote(token, known ? undefined : password);
      // Si la connexion automatique échoue, la page de l'école demandera le mot de passe.
      if (!known) await signIn(info.email, password, false).catch(() => {});
      await reload();
      window.location.hash = "#/ecole";
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  async function decline() {
    if (!window.confirm("Refuser ce devis ? Vous pourrez refaire une simulation ensuite.")) return;
    setBusy(true);
    setError("");
    try { await declineQuote(token); await onChange(); } catch (e) { setError(message(e)); }
    setBusy(false);
  }

  return (
    <form className="lexora-card" onSubmit={submit}>
      <div><h2>Ouvrir l'espace de {q.client.name}</h2>
        <p className="lexora-muted" style={{ margin: 0 }}>{session ? <>Vous êtes connecté avec <strong>{session.user.email}</strong>. Ce compte deviendra responsable de l'établissement.</>
          : info.hasAccount ? <>Un compte Lernoviq existe déjà avec <strong>{info.email}</strong>. Saisissez son mot de passe.</>
          : <>Choisissez un mot de passe. Vous vous connecterez avec <strong>{info.email}</strong>.</>}</p></div>
      {session ? <div><button type="button" className="lexora-secondary" disabled={busy} onClick={() => void signOut()}>Utiliser un autre compte</button></div>
        : <>
          <input type="email" value={info.email} readOnly hidden autoComplete="username" />
          <label>Mot de passe<input className="lexora-admin-input" type="password" required minLength={8} maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={info.hasAccount ? "current-password" : "new-password"} placeholder={info.hasAccount ? "" : "8 caractères minimum"} /></label>
        </>}
      <label className="track-agree"><input type="checkbox" required checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span>J'accepte le devis {q.number} de {euros(priceSummary(q).total)}{q.vatPct > 0 && " TTC"} pour {q.months} mois, au nom de mon établissement.</span></label>
      {error && <p role="alert" className="lexora-notice">{error}</p>}
      <div className="site-actions" style={{ marginTop: 0 }}>
        <button className="lexora-primary" disabled={busy}>{busy ? "Ouverture…" : "Accepter et ouvrir mon espace"}</button>
        <button type="button" className="lexora-secondary" disabled={busy} onClick={() => void decline()}>Refuser</button>
      </div>
      <p className="lexora-subtle" style={{ margin: 0 }}>Devis valable jusqu'au {frDate(q.validUntil)}. Aucun paiement n'est prélevé sur cette page.</p>
    </form>
  );
}
