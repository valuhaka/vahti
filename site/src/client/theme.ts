/**
 * Day / night toggle. The class is set before first paint by the inline
 * script in the page head (src/render/layout.ts); this wires the button and
 * remembers the choice. Without JavaScript the button stays hidden and the
 * page follows the system setting.
 */

const KEY = 'vahti-theme';
const root = document.documentElement;
const button = document.getElementById('theme-toggle');

function label(): void {
  if (!button) return;
  const night = root.classList.contains('night-mode');
  const text = (night ? button.dataset.toLight : button.dataset.toDark) ?? '';
  button.setAttribute('aria-label', text);
  button.title = text;
}

if (button) {
  button.hidden = false;
  label();
  button.addEventListener('click', () => {
    const night = root.classList.toggle('night-mode');
    try {
      localStorage.setItem(KEY, night ? 'night' : 'day');
    } catch {
      // Private mode or blocked storage: the toggle still works for this page.
    }
    label();
  });
}
