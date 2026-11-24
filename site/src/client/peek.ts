/**
 * A long table on a level or region page shows only its top, fading out,
 * with a button under it to show the rest (and to fold it again). The
 * server marks the wrapper `data-peek` with the two button labels; without
 * JavaScript the whole table shows.
 */

/** Taller than this (in px) and a table is folded to it. */
const PEEK_HEIGHT = 420;

function enhance(box: HTMLElement): void {
  if (box.scrollHeight <= PEEK_HEIGHT + 120) return;
  const more = box.dataset.more ?? '';
  const less = box.dataset.less ?? '';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'peek-toggle';
  button.setAttribute('aria-expanded', 'false');
  button.textContent = more;
  box.classList.add('is-folded');
  box.after(button);
  button.addEventListener('click', () => {
    const folded = box.classList.toggle('is-folded');
    button.setAttribute('aria-expanded', String(!folded));
    button.textContent = folded ? more : less;
    if (folded) box.scrollIntoView({ block: 'nearest' });
  });
}

document.querySelectorAll<HTMLElement>('[data-peek]').forEach(enhance);
export {};
