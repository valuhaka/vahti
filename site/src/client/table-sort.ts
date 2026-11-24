/**
 * Click a column header of a `table.sortable` to sort its rows; click again
 * to reverse. Cells sort by their `data-sort` value when present, otherwise
 * by text. Without JavaScript the table simply stays in its built order.
 *
 * A header marked `data-link` (its value: the sort button's label) holds a link (e.g. to its explanation on the
 * About page): the link stays as it is and a small arrow button after it
 * sorts. A header built with `aria-sort` says the order the rows come in.
 */

type Direction = 'ascending' | 'descending';

function sortKey(row: HTMLTableRowElement, column: number): string {
  const cell = row.cells[column];
  return cell?.dataset.sort ?? cell?.textContent?.trim() ?? '';
}

function sortTable(table: HTMLTableElement, column: number, numeric: boolean, direction: Direction): void {
  const body = table.tBodies[0];
  if (!body) return;
  const collator = new Intl.Collator(document.documentElement.lang, { numeric: true });
  const sign = direction === 'ascending' ? 1 : -1;
  const rows = Array.from(body.rows).sort((a, b) => {
    const x = sortKey(a, column);
    const y = sortKey(b, column);
    return sign * (numeric ? Number(x) - Number(y) : collator.compare(x, y));
  });
  body.append(...rows);
}

function enhance(table: HTMLTableElement): void {
  const headers = Array.from(table.tHead?.rows[0]?.cells ?? []);
  headers.forEach((th, column) => {
    const button = document.createElement('button');
    button.type = 'button';
    if (th.hasAttribute('data-link')) {
      button.className = 'sort-only';
      button.setAttribute('aria-label', th.dataset.link ?? '');
      th.append(' ', button);
    } else {
      button.append(...Array.from(th.childNodes));
      th.append(button);
    }
    button.addEventListener('click', () => {
      const direction: Direction = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
      headers.forEach((h) => h.removeAttribute('aria-sort'));
      th.setAttribute('aria-sort', direction);
      sortTable(table, column, th.dataset.type === 'number', direction);
    });
  });
}

document.querySelectorAll<HTMLTableElement>('table.sortable').forEach(enhance);
