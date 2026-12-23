// The panel in English: a viewer's choice (cookie "lang", or the browser's language the first time) decides which copy of a
// page is rendered. The English copies of the templates are made once, at start, from the Russian ones and the dictionary:
// sentences are replaced as a whole, values printed with <%= %> pass through __t (names stay, known texts are translated),
// dates are written the English way. Scripts in /js are served translated too.
const fs = require('fs');
const ejs = require('ejs');
const path = require('path');
const i18n = require('../i18n');
const { apply, jsLiterals } = require('../i18n/templateUnits');
const { fmtDate, fmtNum } = require('../shared/time');

const VIEWS = path.join(__dirname, 'views');
const PUBLIC_JS = path.join(__dirname, 'public', 'js');
const LANG_COOKIE = 'lang';
const YEAR = 365 * 24 * 3600 * 1000;

/** Language of this visitor: their choice, else the browser's (Russian or Ukrainian → Russian, anything else → English). */
function langOfRequest(req) {
  const c = String(req.headers.cookie || '').match(/(?:^|;\s*)lang=(ru|en)(?:;|$)/);
  if (c) return c[1];
  const al = String(req.headers['accept-language'] || '').toLowerCase();
  if (!al) return 'ru';
  return /^(ru|uk|be|kk)/.test(al) ? 'ru' : 'en';
}

const tokensOk = (key, en) => { const tk = (s) => (s.match(/⟦\d+⟧/g) || []).sort().join(); return tk(key) === tk(en); };

/** One template in English. */
function translateTemplate(src) {
  let out = apply(src, (key, unit) => {
    let en = i18n.exact.get(key);
    if (en === undefined && unit.type !== 'js') en = i18n.exact.get(key.trim());
    if (en === undefined) {
      const t = i18n.toEnglish(key, false); // a key with ⟦n⟧ tokens may still match a pattern
      if (t !== key) en = t;
    }
    if (en === undefined || en === null) return null;
    // inside JS code every quote is escaped, not only the one that seems to open the string: a text can sit in an HTML
    // attribute inside a JS string (' data-drawer="…"'), and «member's» would close the outer string. In JS \' \" \` inside
    // any string are the same characters, so this is always safe.
    if (unit.type === 'js') en = en.replace(/\\/g, '\\\\').replace(/['"`]/g, (q) => `\\${q}`);
    if (!tokensOk(key, en)) return null;
    return en;
  });
  // printed values go through __t; includes and raw output stay as they are
  out = out.replace(/<%=([\s\S]*?)%>/g, (m, expr) => `<%= __t(${expr.trim()}) %>`);
  out = out.replace(/'ru-RU'/g, "'en-US'").replace(/<html lang="ru">/g, '<html lang="en">');
  out = out.replace(/(\.js\?v=)<%= __t\(([\s\S]*?)\) %>/g, '$1<%= $2 %>-en'); // English scripts for English pages
  return out;
}

// Keep translated sources in memory. EJS resolves includes relative to the original file.
const sources = new Map();
function source(file) {
  if (!file || !path.resolve(file).startsWith(VIEWS + path.sep)) throw new Error('Unknown template');
  if (!sources.has(file)) sources.set(file, translateTemplate(fs.readFileSync(file, 'utf8')));
  return sources.get(file);
}
function engine(file, data, done) {
  if (data.lang !== 'en') return ejs.renderFile(file, data, done);
  let html;
  try {
    html = ejs.render(source(file), data, {
      filename: file,
      includer: (_, filename) => ({ filename, template: source(filename) })
    });
  } catch (err) { return done(err); }
  done(null, html);
}
const installed = new WeakSet();

const t = (v) => (typeof v === 'string' ? i18n.toEnglish(v, false) : v);
const same = (v) => v;
let enErrorTexts = null;

/** Middleware: req.lang, and res.render picks the English copy for English viewers. */
function panelLanguage(req, res, next) {
  if (req.app?.engine && !installed.has(req.app)) {
    req.app.engine('ejs', engine);
    installed.add(req.app);
  }
  req.lang = langOfRequest(req);
  res.locals.lang = req.lang;
  res.locals.__t = same;
  // dates and numbers in the viewer's language; a page of a server passes its settings for its time zone
  const lang = req.lang === 'en' ? 'en' : 'ru';
  res.locals.fmtDate = (when, style, where) => fmtDate(when, style, typeof where === 'string' ? { zone: where, lang } : { ...(where ? { timezone: where.timezone, zone: where.zone } : {}), lang: where?.lang || lang });
  res.locals.fmtNum = (n) => fmtNum(n, lang);
  res.locals.countOf = (n, unit) => require('../shared/plural').count(n, unit, lang);
  if (req.lang === 'en') {
    res.locals.__t = t;
    const { formatTerm } = require('../bot/utils/duration');
    res.locals.termText = (ms) => i18n.runWith({ lang: 'en' }, () => formatTerm(ms)); // "10 d", not "10 д"
    enErrorTexts = enErrorTexts || Object.fromEntries(Object.entries(req.app.locals.errorTexts || {}).map(([k, v]) => [k, t(v)]));
    res.locals.errorTexts = enErrorTexts;
  }
  next();
}

// ---------- scripts ----------
const jsCache = new Map();
function translateJs(src) {
  let out = ''; let pos = 0;
  for (const l of jsLiterals(src)) {
    let en = i18n.exact.get(l.text);
    if (en == null || /<%|%>/.test(l.text)) continue;
    en = en.replace(/\\/g, '\\\\').replace(l.quote === "'" ? /'/g : l.quote === '"' ? /"/g : /`/g, (q) => `\\${q}`);
    out += src.slice(pos, l.start) + en; pos = l.end;
  }
  return out + src.slice(pos);
}
/** /js/*.js?v=…-en → the script with English texts. */
function englishScripts(req, res, next) {
  if (!/^\/js\/[\w.-]+\.js$/.test(req.path) || !String(req.query.v || '').endsWith('-en')) return next();
  const file = path.join(PUBLIC_JS, path.basename(req.path));
  if (!file.startsWith(PUBLIC_JS) || !fs.existsSync(file)) return next();
  let body = jsCache.get(file);
  if (!body) { body = translateJs(fs.readFileSync(file, 'utf8')); jsCache.set(file, body); }
  res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=604800' });
  res.send(body);
}

/** /lang/en?next=/dashboard/… — remembers the choice and goes back. */
function switchLanguage(req, res) {
  const lang = req.params.lang === 'en' ? 'en' : 'ru';
  res.cookie(LANG_COOKIE, lang, { maxAge: YEAR, sameSite: 'lax', httpOnly: false, secure: (process.env.WEB_BASE_URL || '').startsWith('https://') });
  const next = String(req.query.next || '/');
  res.redirect(/^\/(?!\/)[\w\-/?=&.%]*$/.test(next) ? next : '/'); // only a path on this site
}

module.exports = { panelLanguage, englishScripts, switchLanguage, translateTemplate, engine, langOfRequest, translateJs };
