// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";
import { adminRequest } from "@/lib/bank/api";
import type { Organization } from "@/lib/organizations";

/** Couper ou rouvrir l'accès d'une école. */
export default function OrgAccess({ organization: o, onChange }: { organization: Organization; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = o.status === "active" || o.status === "trial";
  async function toggle() {
    if (open && !window.confirm(`Couper l'accès de « ${o.name} » ? L'espace de l'école sera fermé à son responsable, et les élèves qu'elle a inscrits ne pourront plus utiliser Lernoviq. Rien n'est supprimé.`)) return;
    setBusy(true);
    setError("");
    try { await adminRequest("org-access", { organizationId: o.id, open: !open }); await onChange(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <section className="lexora-card" aria-label="Accès de l'école">
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      <div className="adm-orghead">
        <div className="adm-row-main"><h2 className="adm-flush">{open ? "L'accès est ouvert" : "L'accès est coupé"}</h2><span className="lexora-subtle">{open ? "Les responsables et les élèves peuvent se connecter." : "L'espace de l'école est fermé et les élèves qu'elle a inscrits sont bloqués. Leurs progrès sont conservés."}</span></div>
        <button type="button" className={open ? "adm-btn adm-btn--danger" : "lexora-primary"} disabled={busy} onClick={() => void toggle()}>{open ? "Couper l'accès" : "Rouvrir l'accès"}</button>
      </div>
    </section>
  );
}
