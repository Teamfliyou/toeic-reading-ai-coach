// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";

interface Entry {
  id: string;
  at: string;
  actor_username: string | null;
  action: string;
  target: string | null;
  details: Record<string, unknown>;
  ip_hash: string | null;
}

const LABELS: Record<string, string> = {
  "login.success": "Connexion réussie",
  "setup.first_admin": "Création du premier administrateur",
  "user.create": "Création d'un compte",
  "user.role": "Changement de rôle",
  "user.activate": "Réactivation d'un compte",
  "user.deactivate": "Désactivation d'un compte",
  "user.password_reset": "Réinitialisation de mot de passe",
  "question.publish": "Publication de questions",
  "questions.generate": "Génération de questions",
  "report.status": "Traitement d'un signalement",
  "bank.import": "Import d'exercices",
  "bank.update": "Modification d'une question",
  "bank.status": "Changement de statut de questions",
  "bank.delete": "Suppression de questions",
  "generation.create": "Création d'une génération massive",
  "generation.control": "Pilotage d'une génération massive",
  "ai.settings": "Réglage de l'IA du site",
  "org.create": "Création d'une organisation",
  "org.rename": "Renommage d'une organisation",
  "org.delete": "Suppression d'une organisation",
  "org.import": "Import d'élèves",
  "org.student_password": "Nouveau mot de passe d'un élève",
  "org.student_links": "Liens d'activation créés",
  "org.student_update": "Modification d'un élève",
  "org.student_delete": "Suppression d'un compte élève",
  "org.update": "Modification d'une organisation",
  "org.payment_save": "Enregistrement d'un paiement",
  "org.payment_delete": "Suppression d'un paiement",
  "org.student_remove": "Retrait d'un élève",
  "org.limits": "Limite IA d'une organisation",
  "org.student_limit": "Limite IA d'un élève",
  "limits.settings": "Limites IA du site",
  "quote.settings": "Paramètres des devis",
  "quote.save": "Enregistrement d'un devis",
  "quote.status": "Statut d'un devis",
  "quote.delete": "Suppression d'un devis",
  "quote.request_save": "Ajout d'une demande de devis",
  "quote.request_status": "Statut d'une demande de devis",
  "quote.request_delete": "Suppression d'une demande de devis",
  "quote.request_accept": "Demande de devis acceptée",
  "quote.request_refuse": "Demande de devis refusée",
  "quote.request_link": "Nouveau lien de suivi d'une demande",
  "quote.pricing": "Tarifs affichés sur le site",
  "org.access": "Accès d'une école coupé ou rouvert",
  "org.manager_remove": "Retrait d'un responsable d'école",
  "org.manager_add": "Ajout d'un responsable d'école",
  "org.manager_link": "Nouveau lien d'un responsable d'école",
  "org.students_bulk": "Action sur plusieurs élèves",
  "org.bill": "Création des paiements d'un devis",
  "org.payment_mark": "Paiement reçu ou annulé",
  "school.manager_add": "École : ajout d'un responsable",
  "school.manager_link": "École : nouveau lien d'un responsable",
  "school.manager_remove": "École : retrait d'un responsable",
  "school.students_bulk": "École : action sur plusieurs élèves",
  "school.payment_declare": "École : paiement signalé",
  "school.quote_request": "École : demande de devis",
  "school.quote_accept": "École : devis accepté",
  "school.quote_cancel": "École : demande annulée",
  "school.open": "Ouverture d'un espace école",
  "school.import": "École : import d'élèves",
  "school.student_links": "École : liens d'activation",
  "school.student_update": "École : modification d'un élève",
  "school.student_remove": "École : retrait d'un élève",
  "school.student_delete": "École : suppression d'un compte élève",
};

type Request = (action: string, body: unknown) => Promise<{ entries?: Entry[] }>;

/** Journal d'audit des actions d'administration (réservé aux administrateurs). */
export default function AuditTab({ request }: { request: Request }) {
  const [action, setAction] = useState("");
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setEntries((await request("audit", { action: action || undefined })).entries ?? []);
    } catch (e) {
      setEntries([]);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [request, action]);
  useEffect(() => void load(), [load]);

  return (
    <section className="lexora-card" aria-label="Journal d'audit">
      <p className="lexora-muted">Actions sensibles de l'administration (200 dernières). Aucun mot de passe ni jeton n'y est enregistré.</p>
      <label>Filtrer par action
        <select className="lexora-admin-input" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Toutes</option>
          {Object.entries(LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {error && <p role="alert" className="lexora-notice">{error}</p>}
      {entries === null ? <p className="lexora-muted">Chargement…</p> : entries.length === 0 ? (
        <p className="lexora-muted">Aucune entrée. Si le journal reste vide, vérifiez que supabase/admin_audit.sql a été exécuté.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 12 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid var(--line)" }}>
                <th scope="col" style={{ padding: 8 }}>Date</th><th scope="col">Auteur</th><th scope="col">Action</th><th scope="col">Cible</th><th scope="col">Détails</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} style={{ borderBottom: "1px solid var(--line)", verticalAlign: "top" }}>
                  <td style={{ padding: 8, whiteSpace: "nowrap" }}>{new Date(e.at).toLocaleString("fr-FR")}</td>
                  <td>{e.actor_username ?? "—"}</td>
                  <td>{LABELS[e.action] ?? e.action}</td>
                  <td>{e.target ?? "—"}</td>
                  <td>{Object.entries(e.details ?? {}).map(([k, v]) => `${k} : ${String(v)}`).join(" · ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
