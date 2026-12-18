// Rough stems of Russian words for a search by meaning without a dictionary: the words of 4 letters or more, cut to
// their first 5 letters and without the last one («роль», «роли» → «рол»; «правила», «правилах» → «прави»), without
// question words. The words here are for matching, not shown to anyone (i18n/check.js skips this file).
const stemOf = (w) => w.slice(0, Math.min(5, w.length - 1));
const STOP = new Set(['когда', 'почему', 'который', 'какой', 'какая', 'какие', 'зачем', 'сколько', 'можно', 'нужно', 'этого', 'этот', 'если', 'тоже', 'вообще', 'здесь', 'тебя', 'меня', 'есть', 'подскажите', 'подскажи', 'скажите', 'скажи'].map(stemOf));
/** The set of stems of a text. */
const stems = (text) => new Set((String(text || '').toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]{4,}/gu) || []).map(stemOf).filter((w) => !STOP.has(w)));
// a message that asks something: a «?» or a question word at the start
const ASKS = /\?|^(?:как|где|что|зачем|почему|когда|кто|можно|сколько|какой|какая|какие|куда|подскаж)/iu;

module.exports = { stems, stemOf, ASKS };
