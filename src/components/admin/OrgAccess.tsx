// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";
import { adminRequest } from "@/lib/bank/api";
import type { Organization } from "@/lib/organizations";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
interface Manager { id: string; email: string; name: string }

/** Couper ou rouvrir l'accès d'une école, et voir qui la gère. */
export default function OrgAccess({ organization: o, onChange }: { organization: Organization; onChange: () => Promise<void> }) {
  const [managers, setManagers] = useState<Manager[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = o.status === "active" || o.status === "trial";
  const load = useCallback(async () => {
    try { setManagers((await adminRequest<{ managers: Manager[] }>("org-managers", { organizationId: o.id })).managers); } catch (e) { setError(message(e)); }
  }, [o.id]);
  useEffect(() => { void load(); }, [load]);

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try { await run(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const toggle = () => {
    if (open && !window.confirm(`Couper l'accès de « ${o.name} » ? L'espace de l'école sera fermé à son responsable, et les élèves qu'elle a inscrits ne pourront plus utiliser Lernoviq. Rien n'est supprimé.`)) return;
    void act(async () => { await adminRequest("org-access", { organizationId: o.id, open: !open }); await onChange(); });
  };
  const remove = (m: Manager) => {
    if (window.confirm(`Retirer ${m.email} des responsables de « ${o.name} » ? Son compte est conservé, mais il ne verra plus cette école.`)) void act(async () => { await adminRequest("org-manager-remove", { organizationId: o.id, managerId: m.id }); await load(); });
  };
  return (
    <section className="lexora-card" aria-label="Accès de l'école">
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      <div className="adm-orghead">
        <div className="adm-row-main"><strong>{open ? "L'accès est ouvert" : "L'accès est coupé"}</strong><span className="lexora-subtle">{open ? "Le responsable et les élèves peuvent se connecter." : "L'espace de l'école est fermé et les élèves qu'elle a inscrits sont bloqués. Leurs progrès sont conservés."}</span></div>
        <button type="button" className={open ? "adm-btn adm-btn--danger" : "lexora-primary"} disabled={busy} onClick={toggle}>{open ? "Couper l'accès" : "Rouvrir l'accès"}</button>
      </div>
      {managers.map((m) => (
        <div key={m.id} className="adm-row" style={{ marginTop: 14, paddingBottom: 0 }}>
          <div className="adm-row-main"><strong className="adm-break">{m.name || m.email}</strong><span className="lexora-subtle adm-break">Responsable · {m.email}</span></div>
          <button type="button" className="adm-btn" disabled={busy} onClick={() => remove(m)}>Retirer</button>
        </div>
      ))}
    </section>
  );
}
