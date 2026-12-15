// One way to read text for the automod word rules, so the usual tricks do not slip past them:
//   - styled letters (ｆｕｃｋ, 𝐟𝐮𝐜𝐤, ⓕⓤⓒⓚ) — Unicode NFKC turns them into plain ones;
//   - invisible characters and piled-up diacritics between letters;
//   - letters of another alphabet that look the same (Cyrillic «ѕ», «о» in an English word, Latin «y» in a Russian one);
//   - symbols for letters (@ for «а», 0 for «о», $ for «s»);
//   - a letter typed many times («хууууй», «пиииздец»).
// Spaces or dots between single letters («х у й») are not joined: that would catch ordinary words.

// eslint-disable-next-line no-misleading-character-class -- a list of separate invisible characters on purpose
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;
const MARK_CLASS = ['\\u0300-\\u036f\\u0483-\\u0489\\u0591-\\u05bd', '\\u1ab0-\\u1aff\\u1dc0-\\u1dff\\u20d0-\\u20ff\\ufe20-\\ufe2f'].join('');

// eslint-disable-next-line no-misleading-character-class -- marks alone, to be removed
const KEEP_OR_MARK = new RegExp(['([иИ]\\u0306|[еЕ]\\u0308)|[', MARK_CLASS, ']'].join(''), 'g');

// Latin letters that look like Cyrillic ones, and back
const TO_CYR = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у', k: 'к', m: 'м', t: 'т', h: 'н', b: 'в', '@': 'а', 0: 'о', $: 'с' };
const TO_LAT = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', к: 'k', м: 'm', т: 't', н: 'h', в: 'b', ѕ: 's', і: 'i', ј: 'j', ԁ: 'd', ɡ: 'g', ո: 'n', ս: 'u', '@': 'a', 0: 'o', $: 's' };
// Greek letters that look like Latin ones
const GREEK = { α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ϲ: 'c' };

/** NFKC, lower case, no invisible characters or diacritics, Greek look-alikes as Latin, «ё» as «е». */
function base(text) {
  return String(text || '').normalize('NFKC').replace(INVISIBLE, '').normalize('NFD')
    .replace(KEEP_OR_MARK, (m, keep) => keep || '').normalize('NFC') // «й» and «ё» are letters of their own, not marks
    .toLowerCase().replace(/[αεικνορτυχϲ]/g, (ch) => GREEK[ch]).replace(/ё/g, 'е');
}

const swap = (s, map) => s.replace(/[\s\S]/g, (ch) => map[ch] || ch);
/** A run of one letter becomes one letter: «хууууй» → «хуй». */
const squeeze = (s) => s.replace(/(\p{L})\1+/gu, '$1');

/** The forms of the text to check a word against (the first one is the text as written, only cleaned). */
// the rules of one message ask for the same text one after another: the last answer is kept
let last = { text: null, forms: [] };
function variants(text) {
  const src = String(text || '');
  if (last.text === src) return last.forms;
  const forms = compute(src);
  last = { text: src, forms };
  return forms;
}
function compute(text) {
  const b = base(text);
  if (!b) return [];
  const out = new Set([b, swap(b, TO_CYR), swap(b, TO_LAT)]);
  for (const v of [...out]) out.add(squeeze(v));
  return [...out];
}

module.exports = { base, variants, squeeze };
