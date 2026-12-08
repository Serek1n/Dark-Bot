// Dates and numbers in one place, in the reader's language and the server's time zone (shared/zones.js).
// The bot: the language of the server it is answering (i18n context); the panel: res.locals.fmtDate / fmtNum (web/index.js).
//   fmtDate(when, style, where)  where: a server's settings, a zone name or { zone, lang }
//   fmtNum(n, lang)
// Formatters are made once per language, zone and style (Intl.DateTimeFormat is slow to build).
const { ZONES, DEFAULT_ZONE } = require('./zones');

const LOCALES = { ru: 'ru-RU', en: 'en-GB' };
const STYLES = {
  num: { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }, // 07.12, 14:05
  numYear: { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }, // 07.12.2026, 14:05
  short: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, // 7 дек., 14:05
  dateTime: { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' },
  dayTime: { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' },
  date: { day: 'numeric', month: 'long', year: 'numeric' }, // 7 декабря 2026 г.
  dayMonth: { day: 'numeric', month: 'long' },
  dateNum: { day: '2-digit', month: '2-digit', year: 'numeric' }, // 07.12.2026
  time: { hour: '2-digit', minute: '2-digit' }
};

/** A known IANA zone, or null. */
function validZone(z) {
  if (!z) return null;
  if (ZONES.includes(z) || z === 'UTC') return z;
  try { new Intl.DateTimeFormat('en', { timeZone: z }); return z; } catch { return null; }
}
/** The zone for a server's settings (or a zone name): its own, else the bot's TZ, else Moscow. */
function zoneFor(where) {
  const own = typeof where === 'string' ? where : where?.timezone || where?.zone;
  return validZone(own) || validZone(process.env.TZ) || DEFAULT_ZONE;
}
/** The language now: given, else the bot's i18n context, else Russian. */
function langNow(lang) {
  if (lang === 'en' || lang === 'ru') return lang;
  try { return require('../i18n').currentLang() === 'en' ? 'en' : 'ru'; } catch { return 'ru'; }
}

const cache = new Map();
function formatter(lang, zone, style) {
  const key = `${lang}|${zone}|${style}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(LOCALES[lang], { ...(STYLES[style] || STYLES.num), timeZone: zone });
    if (cache.size > 2000) cache.clear();
    cache.set(key, f);
  }
  return f;
}

/** A date as text; '' for no date or an invalid one. */
function fmtDate(when, style = 'num', where = null) {
  if (when == null || when === '') return '';
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(d.getTime())) return '';
  return formatter(langNow(where?.lang), zoneFor(where), style).format(d);
}

const numCache = new Map();
/** A number with the language's thousands separator (1 234 / 1,234). */
function fmtNum(n, lang) {
  const l = langNow(lang);
  let f = numCache.get(l);
  if (!f) { f = new Intl.NumberFormat(LOCALES[l]); numCache.set(l, f); }
  const v = Number(n);
  return Number.isFinite(v) ? f.format(v) : String(n ?? '');
}

// The panel's templates call fmtDate / fmtNum. res.locals gives them the viewer's language (web/i18n.js); a template
// rendered without it (a test app, an error page) finds these: Russian, the bot's zone.
if (typeof globalThis.fmtDate !== 'function') globalThis.fmtDate = fmtDate;
if (typeof globalThis.fmtNum !== 'function') globalThis.fmtNum = fmtNum;

module.exports = { fmtDate, fmtNum, zoneFor, validZone, STYLES, LOCALES };
