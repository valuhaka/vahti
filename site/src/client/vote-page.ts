/**
 * A vote's own page (src/render/vote-page.ts): the citation's access date
 * in the reader's own day, a button to copy the citation and one to share
 * the page (the phone's share sheet, else the link copied). The buttons
 * stay hidden without JavaScript, where the citation can still be selected.
 *
 * Glossary words (dfn.term) show their tip on hover and focus in CSS; a tap
 * gives them focus, so they work on a phone too.
 */

function flash(button: HTMLButtonElement): void {
  const label = button.textContent;
  button.textContent = button.dataset.done ?? label;
  setTimeout(() => {
    button.textContent = label;
  }, 2000);
}

async function copy(text: string, button: HTMLButtonElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    flash(button);
  } catch {
    // No clipboard (an old browser or an insecure page): the text stays selectable.
  }
}

const today = document.querySelector<HTMLElement>('[data-today]');
if (today) {
  const lang = document.documentElement.lang || 'fi';
  const tag = lang === 'en' ? 'en-GB' : lang === 'sv' ? 'sv-FI' : 'fi-FI';
  today.textContent = new Intl.DateTimeFormat(tag, { dateStyle: 'medium' }).format(new Date());
}

const citeButton = document.querySelector<HTMLButtonElement>('[data-copy-cite]');
const citeText = document.querySelector<HTMLElement>('.cite-text');
if (citeButton && citeText && 'clipboard' in navigator) {
  citeButton.hidden = false;
  citeButton.addEventListener('click', () => void copy(citeText.textContent?.trim() ?? '', citeButton));
}

const shareButton = document.querySelector<HTMLButtonElement>('[data-share]');
if (shareButton && ('share' in navigator || 'clipboard' in navigator)) {
  shareButton.hidden = false;
  shareButton.addEventListener('click', () => {
    const url = shareButton.dataset.share ?? location.href;
    if ('share' in navigator) {
      navigator.share({ title: shareButton.dataset.title, url }).catch(() => undefined);
    } else {
      void copy(url, shareButton);
    }
  });
}

/*
 * Each party's squares as a block, the blocks side by side under their
 * side: the fewest rows that let them fit the width this screen gives
 * (src/render/vote-page.ts blockRows, which picks them for a wide screen).
 */
function blockRows(sizes: readonly number[], width: number, square: number, gap: number, blockGap: number): number {
  const tallest = Math.max(1, ...sizes);
  for (let rows = 1; rows < tallest; rows++) {
    const used = sizes.reduce((sum, n) => sum + Math.ceil(n / rows) * (square + gap) - gap, 0) + blockGap * (sizes.length - 1);
    if (used <= width) return rows;
  }
  return tallest;
}

function layoutBlocks(): void {
  for (const box of document.querySelectorAll<HTMLElement>('.seat-squares')) {
    const blocks = [...box.querySelectorAll<HTMLElement>('.seat-block')];
    const first = blocks[0]?.querySelector('i');
    if (!first) continue;
    const square = first.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(blocks[0]!).columnGap) || 0;
    const blockGap = parseFloat(getComputedStyle(box).columnGap) || 0;
    const sizes = blocks.map((b) => b.childElementCount);
    const rows = blockRows(sizes, box.clientWidth, square, gap, blockGap);
    blocks.forEach((b, i) => b.style.setProperty('--cols', String(Math.ceil(sizes[i]! / rows))));
  }
}

layoutBlocks();
let pending = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(pending);
  pending = requestAnimationFrame(layoutBlocks);
});
