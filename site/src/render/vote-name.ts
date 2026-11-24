/**
 * Short names for votes, for the votes tables on the level and region pages.
 *
 * Eduskunta's agenda titles are the bill's full title ("Hallituksen esitys
 * eduskunnalle laiksi sairausvakuutuslain 2 ja 3 luvun muuttamisesta"), far
 * too long for a table row. `shortVoteName` turns the common shapes into a
 * name a reader recognises ("Sairausvakuutuslain 2 ja 3 luvun muutos") and
 * otherwise keeps the title as it is, cut at a word boundary when it is long.
 * Council titles are short already ("Talousarvio 2027") and pass through.
 */

/** Longest name shown before it is cut with an ellipsis. */
export const SHORT_NAME_MAX = 80;

/** Who brings the proposal; stripped, since every bill has one. */
const PROPOSER =
  /^(?:hallituksen esitys(?: eduskunnalle)?|puhemiesneuvoston ehdotus(?: eduskunnalle)?|lakialoite|toimenpidealoite|talousarvioaloite|lisätalousarvioaloite)\s+/i;

/** "laiksi" / "laeiksi" and what follows. */
const LAW = /^(laiksi|laeiksi)\s+(.+)$/i;

/** The name of a law in the genitive: "sairausvakuutuslain", "X:stä annetun lain". */
const LAW_NAME = /^(.*?\S*lain)(?=[\s,]|$)/i;

/** A second law joined to the first: "kirjanpitolain ja tilintarkastuslain". */
const SECOND_LAW = /^\s+ja\s+(\S+lain)(?=[\s,]|$)/i;

/** What is done to the law: "muuttamisesta", "kumoamisesta", "väliaikaisesta muuttamisesta". */
const ACTION = /(?<=^|\s)(\S+?)(mi)(sesta|sestä)(?=$|[\s,])/gi;

/** The point where a further law or a follow-on clause begins. */
const MORE = /\s(?:sekä|ja\s+(?:siihen|niihin|eräiksi)|ja\s+\S+\s+(?:laiksi|laeiksi))\s/i;

function capitalise(s: string): string {
  return s.charAt(0).toLocaleUpperCase('fi') + s.slice(1);
}

/** Cut at the last space before `max`, with an ellipsis. */
export function clip(text: string, max = SHORT_NAME_MAX): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:–-]+$/, '')}…`;
}

/** "muuttamisesta" → "muutos", "kumoamisesta" → "kumoaminen". */
function actionNoun(stem: string, ending: string): string {
  const word = `${stem}mi${ending}`.toLowerCase();
  if (word === 'muuttamisesta') return 'muutos';
  // -misesta → -minen (kumoamisesta → kumoaminen, täydentämisestä → täydentäminen).
  return `${stem}minen`.toLowerCase();
}

/**
 * "laiksi sairausvakuutuslain 2 ja 3 luvun muuttamisesta" →
 * "Sairausvakuutuslain 2 ja 3 luvun muutos"; null when the shape is not one
 * we can name reliably.
 */
function lawName(rest: string, plural: boolean): string | null {
  const more = MORE.exec(rest);
  const first = more ? rest.slice(0, more.index) : rest;
  const law = LAW_NAME.exec(first);
  if (!law || !law[1] || law[1].length > 75) return null;
  let name = law[1];
  // "vuoden 2025 tuloveroasteikosta ja tuloverolain" is two laws, not one name.
  if (/(?:sta|stä)(?:,|\s+ja)\s+\S*lain$/i.test(name)) return null;
  let after = first.slice(name.length);
  const second = SECOND_LAW.exec(after);
  if (second) {
    name += ` ja ${second[1]}`;
    after = after.slice(second[0].length);
  }
  const action = firstMatch(ACTION, after);
  // What sits between the law and the action: "2 ja 3 luvun", "5 §:n".
  let between = action ? after.slice(0, action.index).trim() : '';
  let temporary = false;
  if (/(?:^|\s)väliaikaisesta$/i.test(between)) {
    temporary = true;
    between = between.replace(/\s*väliaikaisesta$/i, '');
  }
  if (!action || between.length > 45 || /^ja\s/i.test(between) || /(?:sta|stä)(?:\s|$)/i.test(between)) {
    // Several laws or a long list of sections: name the first law and what is
    // done, which in Finnish comes last ("… ja Y:stä annetun lain muuttamisesta").
    const last = lastMatch(ACTION, rest.slice(law[1].length));
    if (!last) return null;
    return `${capitalise(law[1])} ym. ${actionNoun(last[1]!, last[3]!)}`;
  }
  const noun = actionNoun(action[1]!, action[3]!);
  const parts = [name, between, temporary ? `väliaikainen ${noun}` : noun].filter(Boolean);
  const others =
    Boolean(more) ||
    (plural && !second && !/lain\b/i.test(between)) ||
    after.slice(action.index + action[0].length).trim() !== '';
  return capitalise(parts.join(' ')) + (others ? ' ym.' : '');
}

function firstMatch(re: RegExp, text: string): RegExpExecArray | null {
  re.lastIndex = 0;
  const m = re.exec(text);
  re.lastIndex = 0;
  return m;
}

function lastMatch(re: RegExp, text: string): RegExpExecArray | null {
  let last: RegExpExecArray | null = null;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) last = m;
  re.lastIndex = 0;
  return last;
}

/** The first clause of a title, and whether more follows it. */
function firstClause(text: string): { clause: string; more: boolean } {
  const stop = /,\s|\s(?:sekä|ja\s+(?:siihen|niihin|eräiksi)|ja\s+\S+\s+(?:laiksi|laeiksi)|ja\s+\S+lain)\s/i.exec(text);
  return stop ? { clause: text.slice(0, stop.index), more: true } : { clause: text, more: false };
}

/**
 * The full name of a vote: what `voteLabel` shows without the "§ N" in
 * front. Several titles joined with "|" (Eduskunta joins the bills handled
 * together) keep only the first.
 */
export function fullVoteName(title: string): string {
  return title
    .replace(/^\s*§\s*[\d.]+\s*/, '')
    .split(/\s+\|\s+/)[0]!
    .replace(/\s+/g, ' ')
    .trim();
}

/** A short name for a vote, generated from its title. */
export function shortVoteName(title: string): string {
  const full = fullVoteName(title);
  const proposed = PROPOSER.exec(full);
  if (!proposed) return clip(full);
  const rest = full.slice(proposed[0].length);

  const law = LAW.exec(rest);
  if (law) {
    const named = lawName(law[2]!, law[1]!.toLowerCase() === 'laeiksi');
    if (named) return clip(named);
    // "laiksi eräiden investointien verohyvityksestä" → "Laki eräiden investointien verohyvityksestä".
    const { clause, more } = firstClause(law[2]!);
    return clip(`Laki ${clause}${more ? ' ym.' : ''}`);
  }

  // "ammatillisesta koulutuksesta annetun lain muuttamisesta" without "laiksi".
  const bare = lawName(rest, false);
  if (bare) return clip(bare);

  // "päästökauppalaiksi sekä laiksi …" → "Päästökauppalaki ym.".
  const newLaw = /^(\S+la)iksi\b(.*)$/i.exec(rest);
  if (newLaw) return clip(capitalise(`${newLaw[1]}ki${newLaw[2]!.trim() ? ' ym.' : ''}`));

  // "vuoden 2025 lisätalousarvioksi", "valtion talousarvioksi vuodelle 2023".
  const budget = /^(.*?talousarvio)ksi\b(.*)$/i.exec(rest);
  if (budget) {
    const more = MORE.exec(budget[2]!);
    return clip(capitalise(`${budget[1]}${more ? budget[2]!.slice(0, more.index) : budget[2]}`.trim()));
  }

  // "yleistukea koskevaksi lainsäädännöksi" → "Yleistukea koskeva lainsäädäntö".
  const legislation = /^(.+?\s)koskeva(ksi lainsäädännöksi|n lainsäädännön muuttamiseksi)\b/i.exec(rest);
  if (legislation) {
    const what = legislation[2]!.startsWith('ksi') ? 'koskeva lainsäädäntö' : 'koskevan lainsäädännön muutos';
    return clip(capitalise(`${legislation[1]}${what}`));
  }

  // Anything else: the proposal itself, without who brings it.
  return clip(capitalise(rest));
}
