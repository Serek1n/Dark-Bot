// Plural forms, Russian (one / few / many) and English (one / other), in one place.
//   plural(5, ['день', 'дня', 'дней'])        → 'дней'
//   plural(5, ['day', 'days'], 'en')          → 'days'
//   count(5, 'day')                           → '5 дней' (the bot's language now) — the units below
const UNITS = {
  ru: {
    second: ['секунда', 'секунды', 'секунд'], minute: ['минута', 'минуты', 'минут'], hour: ['час', 'часа', 'часов'],
    day: ['день', 'дня', 'дней'], week: ['неделя', 'недели', 'недель'], month: ['месяц', 'месяца', 'месяцев'], year: ['год', 'года', 'лет'],
    member: ['участник', 'участника', 'участников'], message: ['сообщение', 'сообщения', 'сообщений'], time: ['раз', 'раза', 'раз'],
    coin: ['монета', 'монеты', 'монет'], game: ['игра', 'игры', 'игр'], win: ['победа', 'победы', 'побед'], server: ['сервер', 'сервера', 'серверов'],
    point: ['пункт', 'пункта', 'пунктов'], winner: ['победитель', 'победителя', 'победителей'], vote: ['голос', 'голоса', 'голосов']
  },
  en: {
    second: ['second', 'seconds'], minute: ['minute', 'minutes'], hour: ['hour', 'hours'], day: ['day', 'days'], week: ['week', 'weeks'],
    month: ['month', 'months'], year: ['year', 'years'], member: ['member', 'members'], message: ['message', 'messages'], time: ['time', 'times'],
    coin: ['coin', 'coins'], game: ['game', 'games'], win: ['win', 'wins'], server: ['server', 'servers'], point: ['point', 'points'],
    winner: ['winner', 'winners'], vote: ['vote', 'votes']
  }
};

const langNow = (lang) => {
  if (lang === 'en' || lang === 'ru') return lang;
  try { return require('../i18n').currentLang() === 'en' ? 'en' : 'ru'; } catch { return 'ru'; }
};

/** The form of the word for n. forms: [one, few, many] in Russian, [one, other] in English. */
function plural(n, forms, lang = 'ru') {
  const a = Math.abs(Math.trunc(Number(n) || 0));
  if (lang === 'en') return a === 1 ? forms[0] : forms[1] ?? forms[0];
  const d = a % 10; const h = a % 100;
  if (d === 1 && h !== 11) return forms[0];
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return forms[1] ?? forms[0];
  return forms[2] ?? forms[1] ?? forms[0];
}

/** «5 дней» / «5 days»: a number with its unit (a key of UNITS) in the language given or the bot's now. */
function count(n, unit, lang) {
  const l = langNow(lang);
  const forms = UNITS[l][unit] || UNITS.ru[unit];
  if (!forms) throw new Error(`plural: unknown unit ${unit}`);
  return `${require('./time').fmtNum(n, l)} ${plural(n, forms, l)}`;
}

// for the panel's templates (res.locals.countOf gives the viewer's language; this one is the fallback)
if (typeof globalThis.countOf !== 'function') globalThis.countOf = count;

module.exports = { plural, count, UNITS };
