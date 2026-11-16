/**
 * A tiny HTML templating helper: `html` is a tagged template that escapes
 * every interpolated value unless it is already `SafeHtml` (the result of
 * another `html` call). Arrays are joined, and null, undefined and false
 * render as nothing, so `${cond && html`...`}` and `${items.map(...)}` work.
 */

export interface SafeHtml {
  readonly __html: string;
}

type Value = SafeHtml | string | number | null | undefined | false | readonly Value[];

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

function isSafe(value: unknown): value is SafeHtml {
  return typeof value === 'object' && value !== null && '__html' in value;
}

function render(value: Value): string {
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(render).join('');
  if (isSafe(value)) return value.__html;
  return escapeHtml(String(value));
}

export function html(strings: TemplateStringsArray, ...values: Value[]): SafeHtml {
  let out = strings[0] ?? '';
  values.forEach((value, i) => {
    out += render(value) + (strings[i + 1] ?? '');
  });
  return { __html: out };
}

/** Mark a trusted string as HTML without escaping. Use only for constants. */
export function raw(text: string): SafeHtml {
  return { __html: text };
}
