/**
 * The header's language menu (a <details>, so it opens without JavaScript):
 * Escape or a click outside closes it.
 */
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
