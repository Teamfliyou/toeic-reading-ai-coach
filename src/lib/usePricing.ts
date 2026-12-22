// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";
import { getPricing, type Pricing } from "./school";

// Partagé entre l'en-tête et la page : une seule demande au serveur par minute.
let last: { at: number; value: Promise<Pricing> } | null = null;
function shared() {
  if (!last || Date.now() - last.at > 60_000) {
    const value = getPricing();
    last = { at: Date.now(), value };
    value.catch(() => { last = null; });
  }
  return last.value;
}

/** Tarifs réglés dans l'administration ; jamais de prix inventé si le serveur ne répond pas. */
export function usePricing() {
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    shared().then(setPricing, () => setFailed(true));
  }, []);
  useEffect(load, [load]);
  return { pricing, failed, retry: load };
}
