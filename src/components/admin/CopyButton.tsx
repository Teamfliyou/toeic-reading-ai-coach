// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { useState } from "react";

export default function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState("Copier le lien");
  return <button type="button" className="adm-btn" onClick={() => navigator.clipboard.writeText(text).then(() => setState("Copié"), () => setState("Copie impossible"))}>{state}</button>;
}
