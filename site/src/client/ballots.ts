/**
 * A vote's named ballots (src/render/vote.ts): a party's row opens and closes
 * its members' rows, and the button above the table swaps between the
 * parties and every member in one list. Without JavaScript both show, with
 * the parties open.
 */

for (const box of document.querySelectorAll<HTMLElement>('[data-ballots]')) {
  const mode = box.querySelector<HTMLButtonElement>('.ballots-mode');
  if (mode) {
    mode.hidden = false;
    mode.addEventListener('click', () => {
      const all = mode.getAttribute('aria-pressed') !== 'true';
      mode.setAttribute('aria-pressed', String(all));
      mode.textContent = (all ? mode.dataset.grouped : mode.dataset.all) ?? '';
      box.classList.toggle('show-members', all);
    });
  }

  const table = box.querySelector<HTMLTableElement>('table.grouped');
  if (!table) continue;
  for (const b of table.querySelectorAll<HTMLButtonElement>('.group-toggle')) b.hidden = false;
  // The whole party row opens it, apart from the link to the party's page.
  table.addEventListener('click', (e) => {
    const target = e.target as Element;
    const head = target.closest<HTMLTableRowElement>('tr.group-head');
    if (!head || (target.closest('a') && !target.closest('.group-toggle'))) return;
    const open = !head.classList.contains('is-open');
    head.classList.toggle('is-open', open);
    head.querySelector('.group-toggle')?.setAttribute('aria-expanded', String(open));
    for (const row of table.querySelectorAll<HTMLTableRowElement>(`tr.group-member[data-group="${head.dataset.group}"]`)) {
      row.classList.toggle('is-shown', open);
    }
  });
}
export {};
