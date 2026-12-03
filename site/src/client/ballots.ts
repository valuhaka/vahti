/**
 * A vote's named ballots (src/render/vote.ts): a party's row opens and closes
 * its members' rows, and the switch in the first column's header swaps
 * between the parties and every member in one list. Without JavaScript both
 * show, with the parties open.
 */

for (const box of document.querySelectorAll<HTMLElement>('[data-ballots]')) {
  for (const s of box.querySelectorAll<HTMLElement>('.view-switch')) s.hidden = false;
  for (const s of box.querySelectorAll<HTMLElement>('.view-plain')) s.hidden = true;
  box.addEventListener('click', (e) => {
    const to = (e.target as Element).closest<HTMLButtonElement>('[data-view-to]');
    if (!to) return;
    const members = to.dataset.viewTo === 'members';
    box.classList.toggle('show-members', members);
    for (const b of box.querySelectorAll<HTMLButtonElement>('[data-view-to]')) {
      b.setAttribute('aria-pressed', String((b.dataset.viewTo === 'members') === members));
    }
    // Keep the switch under the pointer or keyboard: focus the same part in the other table.
    box.querySelector<HTMLButtonElement>(`.ballots-view[data-view="${members ? 'members' : 'parties'}"] [data-view-to="${to.dataset.viewTo}"]`)?.focus();
  });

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
