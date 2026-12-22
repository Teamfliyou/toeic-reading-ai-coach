// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useCallback, useEffect, useState } from "react";
import { getPricing, type Pricing } from "./school";

/** Tarifs réglés dans l'administration ; jamais de prix inventé si le serveur ne répond pas. */
export function usePricing() {
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    getPricing().then(setPricing, () => setFailed(true));
  }, []);
  useEffect(load, [load]);
  return { pricing, failed, retry: load };
}
