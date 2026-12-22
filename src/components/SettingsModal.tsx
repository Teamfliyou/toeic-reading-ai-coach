// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useEffect, useState } from "react";
import { useDialog } from "@/lib/useDialog";
import { useSettings } from "@/lib/SettingsContext";
import { useAuth } from "@/lib/AuthContext";

interface Health {
  aiReady?: boolean;
  aiProvider?: string | null;
}

/** Compte et coach IA : l'IA est choisie par l'administrateur, l'élève n'a aucune clé à fournir. */
export default function SettingsModal() {
  const { isOpen, close } = useSettings();
  const { user, signOut } = useAuth();
  const [health, setHealth] = useState<Health | null>(null);
  const dialogRef = useDialog<HTMLDivElement>(isOpen, close);

  useEffect(() => {
    if (!isOpen) return;
    fetch("/api/health")
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setHealth(null));
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-label="Mon compte"
    >
      <div ref={dialogRef} className="glass-strong w-full max-w-md animate-fade-up p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white/95">Mon compte</h2>
          <button type="button" onClick={close} aria-label="Fermer" className="glass-btn px-2.5 py-1.5">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="mb-4 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-sm">
          <span aria-hidden="true">🟢</span>
          <span className="font-medium text-white/90">Connecté{user?.email ? ` : ${user.email}` : ""}</span>
        </div>

        <div className="mb-5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-sm text-white/80">
          <p className="font-medium text-white/90">
            {health?.aiReady
              ? `Coach IA actif${health.aiProvider ? ` · ${health.aiProvider}` : ""}`
              : health
              ? "Coach IA non activé"
              : "Coach IA"}
          </p>
          <p className="mt-1 text-xs text-white/55">
            L'IA est choisie et financée par l'administrateur du site : vous n'avez aucune clé à saisir.
            Les explications sont limitées à quelques dizaines par jour et par compte.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void signOut();
            close();
          }}
          className="w-full rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-200 transition-all duration-200 hover:bg-red-500/20"
        >
          Se déconnecter
        </button>
      </div>
    </div>
  );
}
