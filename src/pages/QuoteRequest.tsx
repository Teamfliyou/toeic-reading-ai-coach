// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState, type FormEvent } from "react";
import "@/pages/lexora.css";

const BLANK = { client: "", contact: "", email: "", phone: "", students: "", months: "12", message: "", website: "" };

/** Page publique : une école ou une entreprise demande un devis, sans créer de compte. */
export default function QuoteRequest() {
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const set = (key: keyof typeof BLANK) => ({ className: "lexora-admin-input", value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/quote-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Votre demande n'a pas pu être envoyée. Réessayez dans un instant.");
      setDone(true);
      window.scrollTo(0, 0);
    } catch (e) {
      setError(e instanceof TypeError ? "Connexion impossible. Vérifiez votre réseau, puis réessayez." : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const grid = { display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))" } as const;
  return (
    <div className="lexora-page">
      <main className="lexora-shell lexora-content" style={{ maxWidth: 680, minHeight: "100vh", display: "grid", alignContent: "center" }}>
        <a className="lexora-brand" href="#/" style={{ marginBottom: 26 }}><span className="lexora-mark">L</span><span>Lernoviq</span></a>
        <h1 className="lexora-heading" style={{ fontSize: 38 }}>{done ? "Demande envoyée" : "Demander un devis"}</h1>
        {done ? <div role="status">
          <p className="lexora-muted">Merci. Nous préparons votre devis et vous répondrons à l'adresse <strong style={{ overflowWrap: "anywhere" }}>{form.email}</strong>.</p>
          <a className="lexora-secondary" href="#/">Retour au site</a>
        </div> : <>
          <p className="lexora-muted">Pour les écoles et les entreprises qui préparent plusieurs personnes au TOEIC.</p>
          <form className="lexora-card" onSubmit={submit} style={{ display: "grid", gap: 14, marginTop: 18 }}>
            <div style={grid}>
              <label className="lexora-muted">École ou entreprise<input {...set("client")} required minLength={2} maxLength={120} autoComplete="organization" /></label>
              <label className="lexora-muted">Votre nom<input {...set("contact")} required maxLength={120} autoComplete="name" /></label>
              <label className="lexora-muted">Adresse e-mail<input type="email" {...set("email")} required maxLength={255} autoComplete="email" /></label>
              <label className="lexora-muted">Téléphone (facultatif)<input type="tel" {...set("phone")} maxLength={40} autoComplete="tel" /></label>
              <label className="lexora-muted">Nombre d'élèves<input type="number" {...set("students")} required min={1} max={100000} /></label>
              <label className="lexora-muted">Durée en mois<input type="number" {...set("months")} required min={1} max={60} /></label>
            </div>
            <div><label className="lexora-muted">Votre besoin (facultatif)<textarea rows={4} {...set("message")} maxLength={2000} /></label></div>
            {/* Piège à robots : invisible et hors du parcours clavier. */}
            <div aria-hidden="true" style={{ position: "absolute", left: -9999 }}><label>Ne pas remplir<input {...set("website")} tabIndex={-1} autoComplete="off" /></label></div>
            {error && <p role="alert" className="lexora-notice" style={{ margin: 0 }}>{error}</p>}
            <button className="lexora-primary" type="submit" disabled={busy}>{busy ? "Envoi…" : "Envoyer ma demande"}</button>
            <p className="lexora-subtle" style={{ margin: 0 }}>Ces informations servent uniquement à préparer votre devis et à vous répondre.</p>
          </form>
        </>}
      </main>
    </div>
  );
}
