// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";

type Limits = { daily: number | null; perMinute: number | null; course: number | null };
type Price = { input: number; cacheHit?: number; output: number };
interface ProviderInfo {
  id: string;
  label: string;
  configured: boolean;
  envKey: string;
  defaultModel: string;
  models: { id: string; label: string; price: Price }[];
}
interface AiState {
  current: {
    provider: string; model: string; source: string; price: Price; updatedBy?: string | null; updatedAt?: string;
    limits: Limits; effectiveLimits: Limits & { tier: string }; autoLimits: Limits & { tier: string };
  };
  providers: ProviderInfo[];
  persistence: boolean;
}
interface TestResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
  sample?: string;
  costUsd?: number;
}

/** Choix de l'IA du site : un seul fournisseur et un seul modèle pour tous les élèves. */
export default function AiTab({ request }: { request: (action: string, body: unknown) => Promise<unknown> }) {
  const [state, setState] = useState<AiState | null>(null);
  const [provider, setProvider] = useState("deepseek");
  const [model, setModel] = useState("");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [limDaily, setLimDaily] = useState("");
  const [limMinute, setLimMinute] = useState("");
  const [limCourse, setLimCourse] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [test, setTest] = useState<TestResult | null>(null);

  const apply = useCallback((data: AiState) => {
    setState(data);
    setProvider(data.current.provider);
    setModel(data.current.model);
    const catalog = data.providers.find((p) => p.id === data.current.provider)?.models.find((m) => m.id === data.current.model)?.price;
    const custom = !catalog || catalog.input !== data.current.price.input || catalog.output !== data.current.price.output;
    setLimDaily(data.current.limits.daily ? String(data.current.limits.daily) : "");
    setLimMinute(data.current.limits.perMinute ? String(data.current.limits.perMinute) : "");
    setLimCourse(data.current.limits.course ? String(data.current.limits.course) : "");
    setPriceIn(custom ? String(data.current.price.input) : "");
    setPriceOut(custom ? String(data.current.price.output) : "");
  }, []);

  useEffect(() => {
    request("ai-settings", {})
      .then((d) => apply(d as AiState))
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  }, [request, apply]);

  if (!state) return <section className="lexora-card">{error || "Chargement du réglage de l'IA…"}</section>;
  const info = state.providers.find((p) => p.id === provider);
  const body = () => ({
    provider,
    model: model.trim(),
    price:
      priceIn !== "" || priceOut !== ""
        ? { input: priceIn === "" ? null : Number(priceIn), output: priceOut === "" ? null : Number(priceOut) }
        : null,
    limits: {
      daily: limDaily === "" ? null : Number(limDaily),
      perMinute: limMinute === "" ? null : Number(limMinute),
      course: limCourse === "" ? null : Number(limCourse),
    },
  });

  async function run(action: "ai-settings-save" | "ai-test") {
    setBusy(true);
    setError("");
    setMessage("");
    setTest(null);
    try {
      const data = await request(action, body());
      if (action === "ai-test") setTest(data as TestResult);
      else {
        apply(data as AiState);
        setMessage("Choix enregistré : tous les élèves utilisent désormais cette IA.");
      }
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  const currentLabel = state.providers.find((p) => p.id === state.current.provider)?.label;

  return (
    <section className="lexora-card" style={{ display: "grid", gap: 18 }}>
      <div>
        <h2 style={{ marginBottom: 6 }}>Modèle utilisé</h2>
        <p className="lexora-muted" style={{ margin: 0 }}>
          L'IA choisie ici répond à tous les élèves : explications, questions de relance et cours dédiés. Les élèves n'ont aucune clé à saisir ;
          la consommation est facturée au compte de ce fournisseur et plafonnée par le budget mensuel.
        </p>
      </div>
      <div className="lexora-admin-grid">
        <label>
          Fournisseur
          <select
            className="lexora-admin-input"
            value={provider}
            onChange={(e) => {
              const next = state.providers.find((p) => p.id === e.target.value)!;
              setProvider(next.id);
              setModel(next.defaultModel);
              setPriceIn("");
              setPriceOut("");
              setTest(null);
            }}
          >
            {state.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
                {p.configured ? "" : " — clé manquante"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Modèle
          <input className="lexora-admin-input" list="ai-models" value={model} onChange={(e) => setModel(e.target.value)} maxLength={80} spellCheck={false} />
          <datalist id="ai-models">
            {info?.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </datalist>
        </label>
        <label>
          Prix entrée ($ / million de tokens)
          <input className="lexora-admin-input" type="number" min={0} step="0.01" value={priceIn} onChange={(e) => setPriceIn(e.target.value)} placeholder="auto" />
        </label>
        <label>
          Prix sortie ($ / million de tokens)
          <input className="lexora-admin-input" type="number" min={0} step="0.01" value={priceOut} onChange={(e) => setPriceOut(e.target.value)} placeholder="auto" />
        </label>
      </div>
      <div>
        <h3 style={{ margin: "0 0 4px" }}>Limites par élève</h3>
        <p className="lexora-subtle" style={{ margin: "0 0 10px" }}>
          Calculées automatiquement selon le prix du modèle (palier « {state.current.autoLimits.tier} » : {state.current.autoLimits.daily} demandes/jour,{" "}
          {state.current.autoLimits.perMinute}/min, {state.current.autoLimits.course} mini-cours/jour). Laissez vide pour garder l'automatique, ou saisissez vos valeurs.
          Au-delà, l'élève voit « quota atteint » et peut continuer les exercices sans IA.
        </p>
        <div className="lexora-admin-grid">
          <label>
            Demandes IA par jour
            <input className="lexora-admin-input" type="number" min={1} max={500} value={limDaily} onChange={(e) => setLimDaily(e.target.value)} placeholder={`auto (${state.current.autoLimits.daily})`} />
          </label>
          <label>
            Demandes par minute
            <input className="lexora-admin-input" type="number" min={1} max={500} value={limMinute} onChange={(e) => setLimMinute(e.target.value)} placeholder={`auto (${state.current.autoLimits.perMinute})`} />
          </label>
          <label>
            Mini-cours par jour
            <input className="lexora-admin-input" type="number" min={1} max={500} value={limCourse} onChange={(e) => setLimCourse(e.target.value)} placeholder={`auto (${state.current.autoLimits.course})`} />
          </label>
        </div>
      </div>
      {info && !info.configured && (
        <p className="lexora-notice" role="status" style={{ margin: 0 }}>
          La clé API de {info.label} n'est pas définie sur le serveur : ajoutez la variable <code>{info.envKey}</code> (Vercel, Coolify ou fichier .env), puis redéployez.
          Tant qu'elle manque, le coach IA est désactivé pour les élèves.
        </p>
      )}
      {provider === "openrouter" && (
        <p className="lexora-subtle" style={{ margin: 0 }}>
          OpenRouter : saisissez n'importe quel identifiant du catalogue (openrouter.ai/models), par exemple <code>vendeur/modele:free</code> pour un modèle gratuit (coût 0 $).
          Les modèles gratuits ont un débit limité pour tout le site ; pour un modèle payant, renseignez ses prix ci-dessous.
        </p>
      )}
      <p className="lexora-subtle" style={{ margin: 0 }}>
        Les prix servent au calcul du budget. DeepSeek utilise le tarif officiel ; pour les autres fournisseurs, vérifiez les tarifs publiés et corrigez les champs si besoin.
        Réglage actuel : {currentLabel} · {state.current.model}
        {state.current.source === "env" ? " (par défaut, aucun choix enregistré)" : state.current.updatedBy ? ` · choisi par ${state.current.updatedBy}` : ""}.
      </p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button type="button" className="lexora-secondary" disabled={busy || !model.trim()} onClick={() => run("ai-test")}>
          Tester cette IA
        </button>
        <button type="button" className="lexora-primary" disabled={busy || !model.trim() || !state.persistence} onClick={() => run("ai-settings-save")}>
          Enregistrer pour tous les élèves
        </button>
      </div>
      {!state.persistence && (
        <p className="lexora-notice" role="status" style={{ margin: 0 }}>
          Supabase (clé service_role) est requis pour enregistrer le choix.
        </p>
      )}
      {test && (
        <p role="status" className={test.ok ? "lexora-subtle" : "lexora-notice"} style={{ margin: 0 }}>
          {test.ok ? `✓ ${test.message} Réponse « ${test.sample} » en ${test.latencyMs} ms (≈ $${(test.costUsd ?? 0).toFixed(6)}).` : `✗ ${test.message}`}
        </p>
      )}
      {message && (
        <p role="status" className="lexora-subtle" style={{ margin: 0, color: "#1B6B3A" }}>
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="lexora-notice" style={{ margin: 0 }}>
          {error}
        </p>
      )}
    </section>
  );
}
