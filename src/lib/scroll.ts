// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.

/** Ramène le haut d'un élément à l'écran s'il est passé au-dessus de la zone visible. */
export function revealTop(element: HTMLElement | null) {
  if (element && element.getBoundingClientRect().top < 0) element.scrollIntoView({ block: "start" });
}
