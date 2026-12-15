// Politics in text, for servers that keep it out: politicians' names, the war, slogans and slurs of the sides.
// Words are matched by their beginning (a stem), at the start of a word, so «путину», «путинский» count and «распутин»
// does not; short stems that are also ordinary words («сво» → «свой») must be the whole word.
const STEMS = [
  // people
  'путин', 'зеленск', 'зеленськ', 'навальн', 'лукашенк', 'шойгу', 'песков', 'пригожин', 'кадыров', 'медведев',
  'байден', 'макрон', 'жириновск', 'мишустин', 'володин', 'симоньян', 'соловьев', 'зюганов',
  'putin', 'zelensk', 'navaln', 'lukashenk', 'biden', 'trump', 'prigozhin', 'kadyrov',
  // the war and power
  'спецоперац', 'мобилизац', 'денацификац', 'ватник', 'ватни', 'хохл', 'хохол', 'кацап', 'русня', 'рашист', 'укронацист',
  'бандеров', 'крымнаш', 'единоросс', 'единая россия', 'госдум', 'майдан', 'днр', 'лнр', 'лднр',
  'слава украине', 'героям слава', 'нет войне', 'za победу', 'zа победу', 'своих не бросаем'
];
const WHOLE = ['сво', 'zov', 'зов', 'ссср']; // only as whole words
// words that begin ordinary ones too («натоптал», «лавровый», «трампампам»): only with these endings
const FORMS = {
  трамп: '(?:а|у|ом|е|ист\\p{L}*|овск\\p{L}*)?', нато: '(?:вск\\p{L}*)?', всу: '(?:шник\\p{L}*)?', лавров: '(?:а|у|ым|ом|е)?',
  кремл: '(?:ь|я|ю|ем|е|евск\\p{L}*)'
};

const norm = (t) => require('./textFold').base(t); // lower case, «ё» as «е», styled letters and invisible characters out
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[^\\p{L}\\d]{1,3}');
const STEM_RE = new RegExp(`(?:^|[^\\p{L}\\d])(?:${STEMS.map(esc).join('|')})`, 'u');
const WHOLE_RE = new RegExp(`(?:^|[^\\p{L}\\d])(?:${[...WHOLE.map(esc), ...Object.entries(FORMS).map(([w, end]) => esc(w) + end)].join('|')})(?:$|[^\\p{L}\\d])`, 'u');

/** Is the text about politics? */
function containsPolitics(text) {
  const t = norm(text);
  return Boolean(t) && (STEM_RE.test(t) || WHOLE_RE.test(t));
}

module.exports = { containsPolitics };
