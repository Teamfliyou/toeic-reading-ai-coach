// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/bank/api";
import { downloadFile } from "@/lib/bank/template";
import { BILLING_LABELS, STATUS_LABELS, billingOf, contractAlert, euros, organizationsFile, today, type Billing, type Organization } from "@/lib/organizations";
import OrganizationView from "./OrganizationView";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const plural = (n: number, word: string) => `${n.toLocaleString("fr-FR")} ${word}${n > 1 ? "s" : ""}`;
const sum = (list: Organization[], key: "paidCents" | "pendingCents" | "lateCents") => list.reduce((total, o) => total + o[key], 0);

/** Organisations clientes : vue d'ensemble des paiements, liste, puis fiche d'une organisation. */
export default function OrganizationsTab() {
  const [organizations, setOrganizations] = useState<Organization[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [billing, setBilling] = useState<Billing | "">("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setOrganizations((await adminRequest<{ organizations: Organization[] }>("org-list")).organizations);
    } catch (e) {
      setOrganizations((current) => current ?? []);
      setError(message(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { organization } = await adminRequest<{ organization: { id: string } }>("org-create", { name });
      setName("");
      await load();
      setSelected(organization.id);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const all = useMemo(() => organizations ?? [], [organizations]);
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return all.filter((o) => (!billing || billingOf(o) === billing) && (!status || o.status === status) && `${o.name} ${o.contactName} ${o.contactEmail}`.toLowerCase().includes(query));
  }, [all, search, billing, status]);

  const current = all.find((o) => o.id === selected);
  if (current) return <OrganizationView key={current.id} organization={current} onBack={() => setSelected(null)} onChange={load} />;

  const late = all.filter((o) => o.lateCents > 0).length;
  return (
    <div className="adm-stack">
      {all.length > 0 && (
        <div className="adm-stats">
          <div className="adm-stat adm-stat--money" data-tone="lime"><strong>{euros(sum(all, "paidCents"))}</strong><span>encaissés</span></div>
          <div className="adm-stat adm-stat--money"><strong>{euros(sum(all, "pendingCents"))}</strong><span>à venir</span></div>
          <div className="adm-stat adm-stat--money" data-tone={late ? "warn" : undefined}><strong>{euros(sum(all, "lateCents"))}</strong><span>en retard{late > 0 && ` · ${plural(late, "organisation")}`}</span></div>
        </div>
      )}
      <form className="lexora-card adm-inline" onSubmit={create}>
        <label>Nouvelle organisation
          <input className="lexora-admin-input" required minLength={2} maxLength={120} placeholder="Ex : Lycée Pasteur, IUT de Lille…" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="lexora-primary" disabled={busy}>{busy ? "Création…" : "Créer"}</button>
      </form>
      {error && <p role="alert" className="lexora-notice adm-flush">{error}</p>}
      {organizations === null ? <p className="lexora-muted" role="status">Chargement…</p> : all.length === 0 ? (
        !error && <section className="lexora-card adm-empty"><h2>Aucune organisation</h2><p className="lexora-muted">Créez une école ou une entreprise ci-dessus, puis importez ses élèves et suivez ses paiements.</p></section>
      ) : <>
        <div className="adm-filters adm-flush" role="search">
          <input className="lexora-admin-input" type="search" aria-label="Rechercher une organisation" placeholder="Rechercher une organisation ou un contact…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="lexora-admin-input" aria-label="Filtrer par paiement" value={billing} onChange={(e) => setBilling(e.target.value as Billing | "")}>
            <option value="">Tous les paiements</option>{Object.entries(BILLING_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select className="lexora-admin-input" aria-label="Filtrer par statut" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Tous les statuts</option>{Object.entries(STATUS_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        {visible.length === 0 && <p className="lexora-muted adm-flush">Aucune organisation ne correspond à ces filtres.</p>}
        <div className="adm-orgs">
          {visible.map((o) => {
            const state = billingOf(o);
            const alert = contractAlert(o);
            return (
              <button key={o.id} type="button" className="adm-org" onClick={() => { setError(""); setSelected(o.id); }}>
                <span className="adm-avatar" aria-hidden="true">{o.name[0].toUpperCase()}</span>
                <strong>{o.name}</strong>
                <span className="lexora-subtle">{o.seats ? `${o.students} / ${plural(o.seats, "place")}` : plural(o.students, "élève")}{o.groups > 0 && ` · ${plural(o.groups, "classe")}`}</span>
                <span className="adm-tags">
                  <span className="adm-tag" data-tone={state === "late" ? "warn" : state === "paid" ? "ok" : undefined}>{BILLING_LABELS[state]}{state === "late" ? ` · ${euros(o.lateCents)}` : state === "pending" ? ` · ${euros(o.pendingCents)}` : ""}</span>
                  {o.status !== "active" && <span className="adm-tag">{STATUS_LABELS[o.status]}</span>}
                </span>
                {alert && <span className="adm-alert">{alert}</span>}
              </button>
            );
          })}
        </div>
        <div><button type="button" className="adm-btn" disabled={!visible.length} onClick={() => { const f = organizationsFile(visible); downloadFile(`organisations-${today()}.xlsx`, f.bytes as BlobPart, f.type); }}>Exporter la liste (Excel)</button></div>
      </>}
    </div>
  );
}
