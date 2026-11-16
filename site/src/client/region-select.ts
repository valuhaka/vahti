/**
 * Region drop-down: each option's value is that region's page, so choosing
 * one opens it. Without JavaScript the page lists the same choices as links
 * in a <noscript> block instead.
 */

const select = document.querySelector<HTMLSelectElement>('select[data-region-select]');

if (select) {
  const start = select.value;
  select.addEventListener('change', () => {
    if (select.value && select.value !== start) window.location.assign(select.value);
  });
}
