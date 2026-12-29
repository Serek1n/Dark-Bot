require('dotenv').config();
const path = require('path');
const express = require('express');
require('express-async-errors'); // patches Express 4 so rejected promises in route handlers reach the error middleware instead of crashing the process
const session = require('express-session');
const { SequelizeStore } = require('./sessionStore');
const passport = require('./passport');
const { init } = require('../db');
const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const legalRoutes = require('./routes/legal');
const logger = require('../bot/utils/logger');
const { csrfGuard } = require('./middleware/csrf');
const { rateLimit } = require('./middleware/rateLimit');
const { panelAudit } = require('./middleware/panelAudit');
const { requireSessionSecret } = require('./security');
const { systemInfo, buildLine } = require('./utils/systemInfo'); // read on every page: required once, not per request

const app = express();
app.set('trust proxy', 1); // needed behind nginx so secure cookies and req.protocol work correctly

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');

// Cache-busting for CSS: the stylesheet URL carries the file's modification time, so a browser
// that cached an old version (static files are cached for a week) fetches the new one right
// after an update instead of showing a half-styled page.
const fs = require('fs');
function assetVersion() {
  let newest = 0;
  try { newest = require('./styles').stylesheet().mtimeMs; } catch (_) { /* no parts: ignore */ }
  for (const f of ['css/fonts.css', 'js/theme.js', 'js/ui-select.js', 'js/ui-nav.js', 'js/ui-modal.js', 'js/ui-forms.js', 'js/ui-tables.js', 'js/panel.js', 'js/messages.js', 'js/public-top.js', 'js/home.js', 'js/mascot.js', 'js/mascot-motion.js', 'mascot/wave.png', 'mascot/guide.png']) {
    try {
      newest = Math.max(newest, fs.statSync(path.join(__dirname, 'public', f)).mtimeMs);
    } catch (_) { /* missing file: ignore */ }
  }
  return Math.floor(newest).toString(36);
}
app.locals.assetV = assetVersion();
app.locals.errorTexts = require('../bot/utils/discordErrors').ERROR_TEXT; // texts for error codes carried in links
app.locals.termText = require('../bot/utils/duration').formatTerm; // "10 д" in the shop form
app.locals.tplRef = require('../bot/utils/replacers').REFERENCE; // the names offered under template fields
app.locals.M = require('./modules'); // the modules: the top menu and the module headers read it

const panelI18n = require('./i18n');
app.use(panelI18n.englishScripts); // /js/*.js?v=…-en: the same scripts with English texts
// gzip for pages, styles and scripts (about 5 times smaller on the wire); fonts are already packed
app.use(require('compression')({ threshold: 1024 }));
// the stylesheet is assembled from web/styles/NN-*.css (see web/styles/index.js)
app.get('/css/style.css', (req, res) => {
  const css = require('./styles').stylesheet();
  res.set({ 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=604800', ETag: css.etag });
  if (req.headers['if-none-match'] === css.etag) return res.status(304).end();
  res.send(css.min); // the source parts keep their comments; the browser gets them packed (web/styles/index.js)
});
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '7d',
  setHeaders: (res, file) => { if (file.endsWith('.woff2')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } // fonts never change under the same name
}));
// the bot's own line icons (its application emojis, bot/modules/appEmojis.js) for the previews of «Оформление»
app.use('/app-emoji', express.static(path.join(__dirname, '..', 'bot', 'assets', 'emoji'), { maxAge: '7d' }));
// a settings file loaded in «Базовые настройки» may be larger than any form; everything else keeps the small limit
const settingsImportPath = /^\/dashboard\/\d+\/settings\/import\/?$/;
// Form encoding can use three bytes per input byte. The decoded file has its own 2 MiB limit.
app.use(settingsImportPath, express.urlencoded({ extended: true, limit: '7mb' }));
// the forms with the card constructor's layouts (one JSON field, up to four cards of 60 elements) are larger
app.use(/^\/(designs\/(new|draft\/\w+\.png|layout\/\w+\.png)|dashboard\/\d+\/appearance-cards(\/\w+\.png)?)$/, express.urlencoded({ extended: true, limit: '600kb' }));
const formBody = express.urlencoded({ extended: true, limit: '100kb' });
app.use((req, res, next) => (req.path.startsWith('/hooks/in/') || req.path.startsWith('/api/v1/ext/') ? next() : formBody(req, res, next))); // incoming webhooks read the raw body

// Basic hardening headers. The panel loads only its own assets plus Discord's CDN for avatars.
const httpsSite = (process.env.WEB_BASE_URL || '').startsWith('https://');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' https://cdn.discordapp.com https://media.discordapp.net https://i.imgur.com https://i.ytimg.com https://i.scdn.co https://i1.sndcdn.com https://is1-ssl.mzstatic.com data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  });
  if (httpsSite) res.set('Strict-Transport-Security', 'max-age=31536000'); // the browser stays on https for a year
  // Pages of the panel hold private data (webhook links, member lists): never kept in a shared or browser cache, never shown by "Back" after logout.
  if (/^\/(dashboard|auth|appeals|platform|me|wallet)(\/|$)/i.test(req.path)) res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  next();
});

app.use((req, res, next) => {
  res.locals.reqPath = req.originalUrl;
  next();
});
app.use(panelI18n.panelLanguage); // English pages for English viewers
app.use(require('./middleware/shield')); // a flood of requests must not take the bot down with the panel (limits, shedding, micro-cache)
// For an outside monitor (UptimeRobot and the like): 200 while the panel answers, the database opens and the bot is on Discord.
app.get('/metrics', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const token = process.env.METRICS_TOKEN;
  if (!token || token.length < 24 || !require('./security').matchesSecret(req.headers.authorization, 'Bearer ' + token)) return res.sendStatus(404);
  const sample = await require('../bot/utils/records').get('0', 'runtime');
  if (!sample) return res.sendStatus(503);
  res.type('text/plain').send(Object.entries(sample).map(([k, v]) => 'dark_' + k + ' ' + Number(v)).join('\n') + '\n');
});
app.get('/healthz', async (req, res) => {
  const botOk = require('./botBridge').clientReady();
  let dbOk = true;
  try { await require('../db').sequelize.query('SELECT 1'); } catch { dbOk = false; }
  res.set('Cache-Control', 'no-store').status(dbOk && botOk !== false ? 200 : 503).json({ ok: dbOk && botOk !== false, db: dbOk, bot: botOk });
});
app.get('/lang/:lang', panelI18n.switchLanguage);
// Platega calls back here about a payment (bot/modules/rubShop.js): before the CSRF guard — it is a server, not a browser;
// it proves itself with the shop's X-MerchantId and X-Secret.
app.post('/pay/platega/callback', express.json({ limit: '32kb' }), async (req, res) => {
  try {
    const r = await require('../bot/modules/rubShop').handleCallback(req.headers, req.body || {});
    res.status(r.code).json({ ok: r.code === 200, result: r.result });
  } catch (err) {
    require('../bot/utils/logger').error('Platega callback failed:', err);
    res.status(500).json({ ok: false }); // Platega retries
  }
});
// Incoming webhooks of servers (bot/modules/inboundHooks.js): an outside service, not a browser — before the CSRF guard,
// no session; it proves itself with the secret address (and, when set, an HMAC signature of the raw body).
app.post('/hooks/in/:slug/:token', express.raw({ type: () => true, limit: '64kb' }), async (req, res) => {
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]));
  const r = await require('../bot/modules/inboundHooks').receive({ slug: req.params.slug, token: req.params.token, headers, raw: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), client: require('./botBridge').getClient() });
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});
// The outside API of servers (web/routes/extApi.js): a site or a game server with an API key, not a browser — before the
// CSRF guard and the session; it reads only «Authorization: Bearer <key>».
app.use('/api/v1/ext', require('./routes/extApi'));
app.use(require('./middleware/fetchProtocol').fetchProtocol); // a form sent in the background gets JSON: { ok, error, fieldErrors }
app.use(csrfGuard);

const isHttps = httpsSite;

app.use(
  session({
    store: new SequelizeStore(),
    secret: process.env.SESSION_SECRET || 'not-configured', // main() refuses to start without a real one
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 3 * 24 * 60 * 60 * 1000, secure: isHttps, httpOnly: true, sameSite: 'lax' }
  })
);
app.use(passport.initialize());
app.use(passport.session());
app.use('/activity', require('./routes/activity'));
app.use(require('./middleware/visitSource').visitSource); // the first source of the visit and an invitation link (cookies)
app.use(panelAudit); // after the session: it knows who changed what (and keeps the key settings before and after)

app.use((req, res, next) => {
  res.locals.user = req.user || null;
  res.locals.baseUrl = process.env.WEB_BASE_URL || '';
  // Versions of the bot and the panel, shown at the bottom of the side menu and on the overview page.
  res.locals.sys = systemInfo();
  res.locals.sysLine = buildLine(res.locals.sys);
  next();
});
// the person's own theme of the panel from the design gallery (bot/modules/designs.js): checked colours, fonts, pictures and
// the theme's own checked CSS. That CSS is left out where a theme is chosen and turned off (/designs, /me) and with
// ?theme=off on any page — a theme that hides something can always be removed.
app.use(async (req, res, next) => {
  res.locals.panelCss = '';
  if (req.user?.id && req.method === 'GET' && req.path.startsWith('/dashboard')) {
    const saved = await require('../bot/utils/records').get('0', 'pulse_layout', req.user.id).catch(() => null);
    res.locals.syncedLayout = saved?.layout || '';
  }
  const custom = !/^\/(designs|me)(\/|$)/.test(req.path) && req.query.theme !== 'off';
  if (req.user && (req.method === 'GET' || req.method === 'HEAD')) res.locals.panelCss = await require('../bot/modules/designs').panelCssOf(req.user.id, { custom }).catch(() => '');
  // settings as tiles in the theme: «Изменить плитки» on the settings pages, with the person's own order (js/tiles.js)
  res.locals.tiles = null;
  if (custom && /\.set-section\{display:grid/.test(res.locals.panelCss)) {
    const T = require('../bot/modules/tileLayout'); const page = T.pageKey(req.path);
    if (page) res.locals.tiles = { layout: await T.get(req.user.id, page).catch(() => null) };
  }
  next();
});
app.use('/designs', require('./routes/designs')); // the design gallery: looks of the bot and themes of the panel
app.get('/platform/view-as', (req, res) => res.set('Allow', 'POST').sendStatus(405));
app.post('/platform/view-as', require('./middleware/viewAs').setViewAs);
app.use(require('./middleware/viewAs').viewAs); // … and the pages shown that way (GET only)
app.use(require('./middleware/platformQueue')); // «Платформа DARK» with the moderation queue for its owners

// The home page: Dark and its features, and below the first screen what is paid and for how much (the promotion kinds,
// the DARK Coins tariffs in rubles) — the payment provider asks that it is visible before signing in.
app.get('/', async (req, res) => {
  const cm = require('../bot/modules/communities'); const rub = require('../bot/modules/rubShop');
  const [plat, tariffs, sp] = await Promise.all([cm.platform().catch(() => null), rub.packages().catch(() => ({})), require('../bot/modules/supportPack').settings().catch(() => null)]);
  // Real numbers only, straight from the running bot: nothing is shown while it is offline or still small.
  const bot = require('./botBridge').getClient?.(); let trust = null;
  try { if (bot) { const guilds = [...bot.guilds.cache.values()]; const members = guilds.reduce((n, g) => n + (Number(g.memberCount) || 0), 0); if (guilds.length >= 5) trust = { servers: guilds.length, members }; } } catch { trust = null; }
  // the rest of the page is real data too: the bot's own invite link, the number of modules, the catalog's categories
  const invite = process.env.DISCORD_CLIENT_ID ? require('../bot/utils/invite').inviteUrl(process.env.DISCORD_CLIENT_ID) : null;
  const modules = require('./modules').moduleState(null).total;
  const cats = cm.CATEGORIES.filter(([k]) => k !== 'other').map(([key, label]) => ({ key, label, hue: cm.hue(key), icon: cm.icon(key, 18) }));
  res.render('login', { trust, invite, modules, cats, contacts: require('./utils/support').contacts(),
    offer: plat ? { C: cm, plat, tariffs: Object.values(tariffs).filter((t) => t.on), sp, R: rub, contact: process.env.CONTACT_INFO || '' } : null });
});
// For search engines: what may be crawled, the public pages, and the logo of the site (Google's «site name» card)
const PUBLIC_PAGES = ['/', '/communities', '/communities/promote', '/designs', '/terms', '/privacy', '/terms/bot', '/privacy/bot', '/support', '/support-pack'];
const siteBase = (req) => (process.env.WEB_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').set('Cache-Control', 'public, max-age=86400')
    .send(['User-agent: *', 'Disallow: /dashboard', 'Disallow: /auth', 'Disallow: /api', 'Disallow: /wallet', 'Disallow: /me', 'Disallow: /platform', 'Disallow: /appeals', 'Allow: /', '', `Sitemap: ${siteBase(req)}/sitemap.xml`, ''].join('\n'));
});
app.get('/sitemap.xml', (req, res) => {
  const base = siteBase(req);
  res.type('application/xml').set('Cache-Control', 'public, max-age=86400')
    .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PUBLIC_PAGES.map((p) => `  <url><loc>${base}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
});
app.use('/', legalRoutes); // public pages: /terms and /privacy (required by Discord for the app profile)
// Rate limits: sign-in attempts per address, and any change made in the panel per user.
const loginLimit = rateLimit({ windowMs: 10 * 60_000, max: 30, key: (req) => req.ip, message: 'Слишком много попыток входа. Подождите несколько минут.' });
const changeLimit = rateLimit({ windowMs: 60_000, max: 120 });
app.use('/auth/login', loginLimit);
app.use('/auth/demo', loginLimit);
app.use('/auth/callback', loginLimit);
app.use('/dashboard', (req, res, next) => (req.method === 'GET' || req.method === 'HEAD' ? next() : changeLimit(req, res, next)));
app.use('/auth', authRoutes);
app.use('/dashboard', dashboardRoutes);
app.use('/communities', require('./routes/communities')); // the public catalog of servers
app.use('/platform', require('./routes/platform'));
app.use('/wallet', require('./routes/wallet')); // DARK Coins of the signed-in person, buying for Telegram Stars // DARK Coins and catalog moderation: platform owners only
app.use('/support-pack', require('./routes/support')); // Support Pack: status, paying in rubles or DARK Coins
app.use('/me', require('./routes/me')); // «Мои данные»: the file with them, deleting them, no optional DMs
app.use('/appeals', require('./routes/appeals')); // appeals: any signed-in person, about his own punishments only
app.use('/top', require('./routes/publicTop')); // public leaderboards (only where the admins switched them on)

app.use((req, res, next) => res.status(404).render('error', { message: 'Страница не найдена.' }));
app.use((err, req, res, next) => {
  // Form problems (too large, unreadable) are the visitor's, not the server's: say what happened with the right status.
  if (err.type === 'entity.too.large' && settingsImportPath.test(req.path)) return res.status(413).render('error', { message: 'Файл больше 2 МБ.' });
  if (err.type === 'entity.too.large') return res.status(413).render('error', { message: 'Слишком много данных в форме. Сократите текст или список и попробуйте снова.' });
  if (err.status >= 400 && err.status < 500 && err.expose) return res.status(err.status).render('error', { message: 'Не удалось прочитать отправленную форму. Обновите страницу и повторите.' });
  logger.error('Web error:', err.isAxiosError ? `${err.message} (${err.response?.status || 'нет ответа'})` : err); // an axios error holds request URLs, which can contain webhook tokens
  const isDiscordApiError = err.isAxiosError || err.response?.status;
  const message = isDiscordApiError
    ? 'Не удалось получить данные от Discord (сервис временно недоступен или истёк токен бота). Попробуйте обновить страницу через минуту.'
    : 'Внутренняя ошибка сервера.';
  res.status(500).render('error', { message });
});

/**
 * Starts the panel. `client` is the bot's Discord client when the panel runs inside the bot's process (the normal way);
 * without it the panel works alone and asks Discord over REST. Returns the http server, or null if it could not start.
 */
async function start({ client = null, standalone = false } = {}) {
  try { requireSessionSecret(); } catch (err) {
    logger.error(err.message);
    if (standalone) process.exit(1);
    logger.error('Веб-панель не запущена (бот работает без неё).');
    return null;
  }
  // The database and session files hold tokens: keep them readable for this user only (best effort).
  {
    const dbFile = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/dark.sqlite');
    const dataDir = path.join(__dirname, '..', 'data');
    const files = [dbFile, dbFile + '-wal', dbFile + '-shm', path.join(dataDir, 'sessions.sqlite')];
    try { fs.chmodSync(dataDir, 0o700); } catch (_) { /* not there or not allowed */ }
    for (const f of files) { try { fs.chmodSync(f, 0o600); } catch (_) { /* not there or not allowed */ } }
  }
  require('./botBridge').setClient(client);
  if (!client) await init(); // inside the bot the database is already prepared
  const port = process.env.WEB_PORT || 3000;
  return new Promise((resolve) => {
    // Only this machine by default: the panel is reached through nginx (HTTPS). Open to the network, it could be called
    // past nginx with a forged X-Forwarded-For (rate limits) and over plain HTTP. WEB_HOST=0.0.0.0 for Docker.
    const host = process.env.WEB_HOST || '127.0.0.1';
    const server = app.listen(port, host, () => {
      logger.info(`Веб-панель запущена: http://localhost:${port}${client ? ' (в одном процессе с ботом)' : ''}`);
      resolve(server);
    });
    // A slow client (or an attack that opens connections and sends nothing) must not hold the panel's sockets for minutes.
    server.headersTimeout = 20000; // the request's headers: 20 s
    server.requestTimeout = 120000; // the whole request (an upload of a picture over a slow line fits)
    server.keepAliveTimeout = 10000;
    server.maxConnections = Number(process.env.WEB_MAX_CONNECTIONS) || 1000;
    server.on('error', (err) => {
      logger.error(`Веб-панель не запустилась на порту ${port}: ${err.message}`);
      if (standalone) process.exit(1);
      resolve(null); // the bot keeps working
    });
  });
}

if (require.main === module) start({ standalone: true });

module.exports = { app, start };
