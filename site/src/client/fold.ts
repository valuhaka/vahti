/**
 * Text folded for matching: lowercase ASCII words, so "hakkinen" finds
 * "Häkkinen" and "soadegilli" finds "Soađegilli". Accents are dropped by
 * Unicode decomposition (å ä ö é ž ǧ ǩ ...); the letters that do not
 * decompose, used in the Sami languages, Nordic names and the like, are
 * spelt out in LETTERS. Shared by the server (foldName in
 * src/render/person.ts, the search index) and every search box in the
 * browser, and the same as pipeline/people.py `fold` on Finnish and Swedish
 * names.
 */
const LETTERS: Readonly<Record<string, string>> = {
  đ: 'd',
  ŧ: 't',
  ŋ: 'n',
  ʒ: 'z',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ł: 'l',
  ı: 'i',
  þ: 'th',
  ð: 'd',
};

export function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đŧŋʒøæœßłıþð]/g, (c) => LETTERS[c] ?? c)
    // Skolt Sami's softening mark (ʹ) and the modifier apostrophe belong inside a word.
    .replace(/[\u02b9\u02bc]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Whether every word of the query begins a word of the text, or sits inside one; both folded. */
export function matches(text: string, query: string): boolean {
  const words = fold(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const hay = ` ${fold(text)}`;
  return words.every((w) => hay.includes(w));
}
