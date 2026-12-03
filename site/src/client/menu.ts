/**
 * The menu button on narrow screens (the "hamburger"). The header's menu is a
 * panel under the header there, closed until the button opens it; on wide
 * screens the button is hidden by CSS and the menu shows only "About".
 * Without JavaScript the button stays hidden and the panel shows
 * open, so every link is still there. Escape or a click outside closes it.
 */

const button = document.getElementById('menu-toggle');
const panel = document.getElementById('site-menu');

if (button && panel) {
  const root = document.documentElement;
  root.classList.add('has-menu');
  button.hidden = false;
  const set = (open: boolean) => {
    button.setAttribute('aria-expanded', String(open));
    root.classList.toggle('menu-open', open);
  };
  button.addEventListener('click', () => set(button.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('menu-open')) {
      set(false);
      button.focus();
    }
  });
  document.addEventListener('click', (e) => {
    const target = e.target as Node;
    if (root.classList.contains('menu-open') && !panel.contains(target) && !button.contains(target)) set(false);
  });
}

/** The language menu (a <details>): Escape or a click outside closes it. */
const languages = document.querySelector<HTMLDetailsElement>('details.lang-menu');
if (languages) {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && languages.open) {
      languages.open = false;
      languages.querySelector('summary')?.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (languages.open && !languages.contains(e.target as Node)) languages.open = false;
  });
}
export {};
