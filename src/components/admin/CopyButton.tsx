// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";

export default function CopyButton({ text, className = "adm-btn" }: { text: string; className?: string }) {
  const [state, setState] = useState("Copier le lien");
  return <button type="button" className={className} onClick={() => navigator.clipboard.writeText(text).then(() => setState("Copié"), () => setState("Copie impossible"))}>{state}</button>;
}
