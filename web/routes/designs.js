// /designs — the design gallery (bot/modules/designs.js): looks of the bot for a server and colour themes of the panel,
// made by people and by Dark. Anyone can look; taking, buying and sharing a design needs signing in. A design is seen by
// others only after the platform's moderation; its owners decide on the design's page.
const express = require('express');
const { signedIn } = require('../middleware/ensureAuth');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
const D = () => require('../../bot/modules/designs');
const coins = () => require('../../bot/modules/darkCoins');
const db = () => require('../../db');
require('../../shared/time'); // fmtDate / fmtNum for the templates
const limit = rateLimit({ windowMs: 60 * 1000, max: 20, message: 'Слишком много запросов. Подождите минуту.' });
const errText = (err) => (err instanceof D().DesignError || err instanceof coins().CoinError ? err.message : 'Не получилось. Попробуйте ещё раз.');
const me = (req) => (req.isAuthenticated?.() ? req.user.id : null);
const q = (obj) => new URLSearchParams(obj).toString();

// The servers where the person may change the look and the bot is: owner, administrator or «Управление сервером». Members
// with a role access of the panel put a design from the «Оформление» page of that server instead.
const ADMIN = 1n << 3n; const MANAGE = 1n << 5n;
const freshList = Symbol('fresh guild list');
async function myServers(req) {
  const list = await (req[freshList] ||= require('../utils/userGuilds').refreshUserGuilds(req, { requireFresh: true }));
  if (!list) return [];
  let bot = null; try { bot = await require('../discordApi').getBotGuildIds(); } catch { bot = null; }
  return list.filter((g) => {
    let p = 0n; try { p = BigInt(g.permissions || 0); } catch { p = 0n; }
    return (g.owner || (p & ADMIN) === ADMIN || (p & MANAGE) === MANAGE) && (!bot || bot.has(g.id));
  }).map((g) => ({ id: g.id, name: g.name })).slice(0, 100);
}

async function names(ids) {
  const list = [...new Set(ids.filter((x) => /^\d{15,25}$/.test(String(x || ''))))];
  if (!list.length) return {};
  try { return await require('../discordApi').getUsers(list); } catch { return {}; }
}

router.get('/', async (req, res) => {
  const kind = D().KINDS[req.query.kind] ? req.query.kind : 'all';
  const price = ['free', 'paid'].includes(req.query.price) ? req.query.price : 'all';
  const sort = req.query.sort === 'new' ? 'new' : 'popular';
  const page = Math.max(0, Math.min(500, Number(req.query.page) || 0));
  const search = String(req.query.q || '').slice(0, 60);
  const { rows, count } = await D().list({ kind, price, sort, q: search, page });
  const userId = me(req);
  const [users, plus, mineIds] = await Promise.all([
    names(rows.map((r) => r.authorId)),
    userId ? require('../../bot/modules/supportPack').isPlus(userId) : false,
    userId ? db().DesignPurchase.findAll({ where: { userId }, attributes: ['designId'], raw: true }).then((r) => new Set(r.map((x) => x.designId))) : new Set()
  ]);
  res.render('designs/index', { title: 'Галерея дизайнов', rows, count, page, perPage: 24, kind, price, sort, search, users, plus, mineIds, userId, D: D(), q });
});

// the cards of a bot design, drawn by the bot's own code with sample data (kept ten minutes: a design does not change)
const previews = new Map();
const drawing = new Map(); // key → the drawing in progress
async function draw(data, kind) {
  const look = D().lookOf(data);
  const colors = require('../../bot/modules/appearance').palette(look, { watermark: 'Ваш сервер' });
  const sample = { username: 'Участник', avatarURL: null };
  if (kind === 'profile') return require('../../bot/modules/rankCard').renderRankCard({ ...sample, level: 12, xpIntoLevel: 340, xpNeeded: 900, balance: 1520, crystals: 7, messageCount: 812, voiceSeconds: 41000, chatXp: 5040, voiceXp: 3010, rank: 3, totalMembers: 120, currencyName: 'монеты', crystalName: 'кристаллы', colors });
  if (kind === 'levelup') return require('../../bot/modules/lookCards').renderLevelUpCard({ ...sample, level: 12, oldLevel: 11, reward: '+3 кристаллы · роль Актив', format: look.targets.levelUp.format, headline: look.targets.levelUp.headline, colors });
  if (kind === 'leave') return require('../../bot/modules/welcomeCard').renderWelcomeCard({ ...sample, serverName: 'Ваш сервер', memberCount: 127, format: look.targets.leave.format, headline: look.targets.leave.headline, leave: true, colors });
  return require('../../bot/modules/welcomeCard').renderWelcomeCard({ ...sample, serverName: 'Ваш сервер', memberCount: 128, format: look.targets.welcome.format, headline: look.targets.welcome.headline, colors });
}
const CARDS = ['profile', 'levelup', 'welcome', 'leave'];
// ---- making a design: every part by hand, with a live preview; a server's look or a design can be the start ----
const draftLimit = rateLimit({ windowMs: 60 * 1000, max: 90, message: 'Слишком много запросов. Подождите минуту.' });
async function startOf(req, kind) {
  const from = String(req.query.from || '');
  const userId = req.user.id;
  if (kind === 'bot') {
    if (/^g\d{15,25}$/.test(from) && (await myServers(req)).some((s) => s.id === from.slice(1))) {
      const settings = await db().GuildSettings.findOne({ where: { guildId: from.slice(1) } });
      if (settings) return D().botToForm(D().fromServer(settings));
    }
  }
  if (kind === 'panel' && from === 'own') { // the person's own theme of «Оформление → Тема панели», to share it in the gallery
    const own = await D().ownPanel(userId);
    if (own.data) return D().panelToForm(own.data);
  }
  if (/^d\d{1,10}$/.test(from)) {
    const d = await D().get(from.slice(1));
    if (d && d.kind === kind && (D().visibleTo(d, userId) || (await D().owns(userId, d)))) return kind === 'bot' ? D().botToForm(D().dataOf(d)) : D().panelToForm(D().dataOf(d));
  }
  return kind === 'bot' ? D().botToForm({}) : D().panelToForm({});
}
async function newPage(req, res, { kind, form, error = null, fieldErrors = {}, status = 200 }) {
  const [servers, starts, own] = await Promise.all([myServers(req), D().library(req.user.id, kind), kind === 'panel' ? D().ownPanel(req.user.id) : null]);
  res.status(status).render('designs/new', { title: 'Новый дизайн', kind, servers, starts, hasOwn: Boolean(own && own.data), from: String(req.query.from || req.body?.from || ''), D: D(), A: require('../../bot/modules/appearance'), CL: require('../../bot/modules/cardLayout'), CF: require('../../shared/cardFonts'), error, fieldErrors, form });
}

router.get('/new', signedIn, async (req, res) => {
  const kind = req.query.kind === 'panel' ? 'panel' : 'bot';
  await newPage(req, res, { kind, form: await startOf(req, kind), error: req.query.err ? String(req.query.err).slice(0, 300) : null });
});

router.post('/new', signedIn, limit, async (req, res) => {
  const kind = req.body.kind === 'panel' ? 'panel' : 'bot';
  const form = req.body || {};
  try {
    const data = kind === 'bot' ? D().botFromForm(form) : D().panelFromForm(form);
    const d = await D().submit(req.user.id, { kind, title: form.title, description: form.description, price: form.price, data });
    res.redirect(`/designs/${d.id}?done=sent`);
  } catch (err) {
    await newPage(req, res, { kind, form, error: errText(err), fieldErrors: err.fieldErrors || {}, status: 400 });
  }
});

// the cards of the design being made, from the form's fields (the page asks again as they change). The page sends the form
// as a POST (the cards made in the constructor do not fit an address); the GET of the same address stays for old pages.
async function draftCard(req, res, fields) {
  const kind = CARDS.includes(req.params.kind) ? req.params.kind : null;
  if (!kind) return res.status(404).end();
  const data = D().botFromForm(fields);
  const key = `draft:${kind}:${JSON.stringify(data)}`;
  let hit = previews.get(key);
  if (!hit) {
    if (!drawing.has(key)) drawing.set(key, draw(data, kind).finally(() => drawing.delete(key)));
    const png = await drawing.get(key).catch(() => null);
    if (!png) return res.status(500).end();
    hit = { at: Date.now(), png };
    previews.set(key, hit);
    if (previews.size > 300) previews.delete(previews.keys().next().value);
  }
  res.set('Content-Type', require('../../bot/modules/cardMotion').mimeOf(hit.png)).set('Cache-Control', 'private, max-age=300').send(hit.png);
}
router.get('/draft/:kind.png', signedIn, draftLimit, (req, res) => draftCard(req, res, req.query));
router.post('/draft/:kind.png', signedIn, draftLimit, (req, res) => draftCard(req, res, req.body || {}));

// the constructor (web/views/partials/card-builder.ejs): one card of the form's layouts, still and with sample figures —
// asked after each move of an element, so it is quick (the first frame of an animated background)
const layoutLimit = rateLimit({ windowMs: 60 * 1000, max: 150, message: 'Слишком много запросов. Подождите минуту.' });
router.post('/layout/:kind.png', signedIn, layoutLimit, async (req, res) => {
  const L = require('../../bot/modules/cardLayout');
  const kind = L.KINDS[req.params.kind] ? req.params.kind : null;
  if (!kind) return res.status(404).end();
  const look = D().lookOf(D().botFromForm(req.body || {}));
  const layout = look.layouts[kind];
  if (!layout) return res.status(204).end();
  const welcomeBg = kind === 'welcome' ? look.targets.welcome?.bgImageUrl : null;
  try {
    const png = await L.sketch(kind, layout, require('../../bot/modules/appearance').palette(look, { watermark: 'Ваш сервер', bgImageUrl: welcomeBg }));
    res.set('Content-Type', 'image/png').set('Cache-Control', 'no-store').send(png);
  } catch { res.status(500).end(); }
});

router.get('/mine', signedIn, async (req, res) => {
  const id = req.user.id;
  const [made, earned, bot, panel, pref, balance, files, used] = await Promise.all([
    D().mine(id), D().earnings(id), D().library(id, 'bot'), D().library(id, 'panel'),
    db().UserPref.findByPk(id, { attributes: ['userId', 'panelDesignId'] }), coins().balanceOf(id), M().list(id), M().usage(id)
  ]);
  res.render('designs/mine', { title: 'Мои дизайны', made, earned, bot, panel, panelId: pref?.panelDesignId || null, balance, files, used, M: M(), D: D(), done: req.query.done || null, error: req.query.err ? String(req.query.err).slice(0, 300) : null });
});

router.post('/panel/off', signedIn, limit, async (req, res) => {
  await D().setPanelTheme(req.user.id, null);
  res.redirect('/designs/mine?done=paneloff');
});

// ---- files of the gallery (bot/modules/designMedia.js): pictures, GIFs, videos kept as GIF ----
const M = () => require('../../bot/modules/designMedia');
const uploadLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: 30, message: 'Слишком много загрузок. Подождите несколько минут.' });
// the file itself, by its hash: a WebP or a GIF made by the bot, kept for a month by browsers
router.get('/media/:file([a-f0-9]{20}\\.(?:webp|gif))', (req, res) => {
  const file = M().fileOf(`/designs/media/${req.params.file}`);
  if (!file) return res.status(404).end();
  res.set({ 'Content-Type': req.params.file.endsWith('.gif') ? 'image/gif' : 'image/webp', 'Cache-Control': 'public, max-age=2592000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
  res.sendFile(file, (err) => { if (err && !res.headersSent) res.status(404).end(); });
});
// an upload sent as the file itself; answers { url, animated, width, height, frames } or { error }
router.post('/media', signedIn, uploadLimit, express.raw({ type: () => true, limit: M().MAX_UPLOAD }), async (req, res) => {
  try {
    res.json(await M().store(req.user.id, req.body));
  } catch (e) {
    if (e instanceof M().MediaError) return res.status(400).json({ error: e.message });
    if (e instanceof require('../../bot/utils/renderQueue').RenderBusy) return res.status(503).json({ error: e.message });
    throw e;
  }
});
// the person's files: for the picker of the editor
router.get('/media', signedIn, async (req, res) => {
  const [files, used] = await Promise.all([M().list(req.user.id), M().usage(req.user.id)]);
  res.set('Cache-Control', 'no-store').json({ files, used, max: { files: M().MAX_FILES, bytes: M().MAX_TOTAL } });
});
router.post('/media/delete', signedIn, limit, async (req, res) => {
  try {
    await M().remove(req.user.id, String(req.body.url || ''));
    res.redirect('/designs/mine?done=fileoff#files');
  } catch (e) {
    if (!(e instanceof M().MediaError)) throw e;
    res.redirect(`/designs/mine?${q({ err: e.message })}#files`);
  }
});

// ---- one design ----
router.get('/:id', async (req, res, next) => {
  const d = await D().get(req.params.id);
  const userId = me(req);
  if (!d || !D().visibleTo(d, userId)) return next();
  const isOwner = userId && coins().isPlatformOwner(userId);
  const [users, has, offer, servers, pref, balance] = await Promise.all([
    names([d.authorId, d.reviewedBy]),
    D().owns(userId, d),
    D().offerFor(userId, d),
    userId && d.kind === 'bot' ? myServers(req) : [],
    userId ? db().UserPref.findByPk(userId, { attributes: ['userId', 'panelDesignId'] }) : null,
    userId ? coins().balanceOf(userId) : 0
  ]);
  res.render('designs/show', {
    title: d.title, d, data: D().dataOf(d), users, has, offer, servers, userId, isOwner, panelOn: pref?.panelDesignId === d.id, balance,
    isAuthor: userId && String(d.authorId) === String(userId), D: D(), done: req.query.done || null, error: req.query.err ? String(req.query.err).slice(0, 300) : null,
    installed: /^\d{15,25}$/.test(String(req.query.installed || '')) ? String(req.query.installed) : null
  });
});

router.get('/:id/preview/:kind.png', async (req, res, next) => {
  const d = await D().get(req.params.id);
  if (!d || d.kind !== 'bot' || !D().visibleTo(d, me(req))) return next();
  const kind = CARDS.includes(req.params.kind) ? req.params.kind : null;
  if (!kind) return next();
  const key = `${d.id}:${kind}:${d.updatedAt?.getTime?.() || 0}`;
  let hit = previews.get(key);
  if (!hit || Date.now() - hit.at > 600_000) {
    // the same picture asked for at once (a gallery page loads many) is drawn once: the others wait for that drawing
    if (!drawing.has(key)) drawing.set(key, draw(D().dataOf(d), kind).finally(() => drawing.delete(key)));
    const png = await drawing.get(key).catch(() => null);
    if (!png) return res.status(500).end();
    hit = { at: Date.now(), png };
    previews.set(key, hit);
    if (previews.size > 300) previews.delete(previews.keys().next().value);
  }
  res.set('Content-Type', require('../../bot/modules/cardMotion').mimeOf(hit.png)).set('Cache-Control', 'public, max-age=600').send(hit.png);
});

router.post('/:id/take', signedIn, limit, async (req, res) => {
  try {
    const r = await D().acquire(req.user.id, req.params.id);
    res.redirect(`/designs/${req.params.id}?done=${r.already ? 'had' : r.purchase.via}#use`);
  } catch (err) { res.redirect(`/designs/${req.params.id}?${q({ err: errText(err) })}`); }
});

// putting a bot design on a server: the panel of that server does it (its access rules: «Оформление»); 307 keeps the POST
router.post('/:id/install', signedIn, limit, (req, res) => {
  const gid = String(req.body.guildId || '');
  if (!/^\d{15,25}$/.test(gid) || !/^\d{1,10}$/.test(req.params.id)) return res.redirect(`/designs/${encodeURIComponent(req.params.id)}?${q({ err: 'Выберите сервер.' })}`);
  res.redirect(307, `/dashboard/${gid}/appearance/design`);
});

router.post('/:id/panel', signedIn, limit, async (req, res) => {
  try {
    await D().setPanelTheme(req.user.id, req.params.id);
    res.redirect(`/designs/${req.params.id}?done=panel#use`);
  } catch (err) { res.redirect(`/designs/${req.params.id}?${q({ err: errText(err) })}`); }
});

router.post('/:id/withdraw', signedIn, limit, async (req, res) => {
  try {
    await D().withdraw(req.user.id, req.params.id);
    res.redirect('/designs/mine?done=withdrawn');
  } catch (err) { res.redirect(`/designs/mine?${q({ err: errText(err) })}`); }
});

router.post('/:id/moderate', signedIn, limit, async (req, res) => {
  try {
    const d = await D().moderate(req.user.id, req.params.id, String(req.body.decision || ''), req.body.reason);
    res.redirect(`/designs/${d.id}?done=${d.status}`);
  } catch (err) { res.redirect(`/designs/${req.params.id}?${q({ err: errText(err) })}`); }
});

module.exports = router;
module.exports.myServers = myServers;
