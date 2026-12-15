// Neo-nazi codes and slogans in text: «1488», «14/88», «зиг хайль», «хайль Гитлер», «white power», 卐.
// Written to be hard to slip past (latin look-alikes, spaces and dots between letters, «з1г ха1ль»), and careful with
// numbers: 1488 only on its own, not inside 214880 or a phone number. «88» alone is not a code here (far too common).

// latin and look-alike letters → one cyrillic letter, so «sieg heil», «зиг хайль» and «z1g ha1l» meet the same patterns
const FOLD = {
  a: 'а', b: 'в', c: 'с', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'и', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п',
  r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'х', y: 'и', z: 'з', '0': 'о', '3': 'з', '1': 'и', '@': 'а', $: 'с',
  ё: 'е', й: 'и', і: 'и', ї: 'и', ы: 'и', э: 'е', ж: 'з', ц: 'с', р: 'п', у: 'и'
};
function fold(text) {
  return String(text || '').toLowerCase().replace(/[a-z031@$ёйіїыэжцру]/g, (ch) => FOLD[ch] || ch).replace(/(\p{L})\1+/gu, '$1');
}
// letters with anything that is not a letter between them: «з и г», «з.и.г», «з_и_г»
const spaced = (word) => [...word].map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}]{0,2}');
const PHRASES = [
  'зиг хайль', 'sieg heil', 'зиг хайл', 'zieg heil', 'зиг хеил', 'sieg hail', 'zig hail',
  'хайль гитлер', 'heil hitler', 'хайль хитлер', 'хайл гитлер',
  'white power', 'вайт пауэр', 'уайт пауэр', 'вайт пауер'
];
const WORDS = [...new Set(PHRASES.map(fold))].map((ph) => {
  const [a, b] = ph.split(' ');
  return new RegExp(`(?:^|[^\\p{L}])${spaced(a)}[^\\p{L}]{0,3}${spaced(b)}(?:$|[^\\p{L}])`, 'u');
});
// 1488 / 14 88 / 14/88 / 14-88 / 14.88 — the number alone, not a piece of a longer number or word («214880», «1488px»)
const CODE = /(?:^|[^\d\p{L}])14\s?[/\\|.,:_-]?\s?88(?:$|[^\d\p{L}])/u;
const GLYPH = /卐|࿕|࿗/; // the right-facing swastika (卍 is also the Buddhist sign and a map symbol in Japan)

/** Does the text carry a neo-nazi code or slogan? */
function containsExtremist(text) {
  const raw = require('./textFold').base(text); // styled digits and letters (１４８８), invisible characters, marks
  if (!raw) return false;
  if (CODE.test(raw) || GLYPH.test(raw)) return true;
  const f = fold(raw);
  return WORDS.some((re) => re.test(f));
}

module.exports = { containsExtremist, _test: { fold } };
