/**
 * The Hyvinvointialueet page: hovering or focusing a county's button picks
 * out the county on the map, and hovering a county on the map picks out its
 * button. Both are links to the county's page, so without JavaScript only
 * the picking out is missing.
 */

const links = [...document.querySelectorAll<HTMLElement | SVGElement>('[data-region]')];

function mark(slug: string | null): void {
  for (const el of links) el.classList.toggle('hover', slug !== null && el.dataset.region === slug);
}

for (const el of links) {
  const slug = el.dataset.region ?? null;
  el.addEventListener('mouseenter', () => mark(slug));
  el.addEventListener('mouseleave', () => mark(null));
  el.addEventListener('focus', () => mark(slug));
  el.addEventListener('blur', () => mark(null));
}
