// The design gallery (bot/modules/designs.js, web/routes/designs.js): Dark's own designs, the checks of a panel theme
// (contrast, #rrggbb only), a design sent → moderated → bought for DARK Coins (80 % to the author, 20 % stays with the
// platform), free with Support Pack+ (the platform pays the author 50 % once, at most PLUS_MONTHLY a month per person),
// a frozen author, putting a bot design on a server (the server's own switches stay), the personal panel theme, the
// person's data, and the pages: the gallery, a design, the previews, «Мои дизайны», the platform's queue, the 307 install.
process.env.DATABASE_PATH = './data/test_designs.sqlite';
process.env.BOT_OWNER_IDS = '700000000000000001';
process.env.WEB_BASE_URL = 'https://dark.example';
const path = require('path');
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => n() });
stub('utils/userGuilds.js', { refreshUserGuilds: async (req) => req.freshGuilds ?? null });
stub('discordApi.js', { getBotGuildIds: async () => new Set(['800000000000000001']), getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'Сервер', icon: null }), getUsers: async (ids) => Object.fromEntries((ids || []).map((i) => [i, { id: i, name: 'Участник ' + String(i).slice(-2) }])), botApi: {} });
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

(async () => {
  const db = require('../db'); await db.init();
  const D = require('../bot/modules/designs');
  const coins = require('../bot/modules/darkCoins');
  const sp = require('../bot/modules/supportPack');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const fails = async (f, re) => { try { await f(); } catch (e) { assert(re.test(e.message), e.message); return; } throw new Error('did not fail'); };
  const OWNER = '700000000000000001';
  const AUTHOR = '700000000000000002';
  const BUYER = '700000000000000003';
  const PLUS = '700000000000000004';
  const POOR = '700000000000000005';
  const G = '800000000000000001';
  const give = (u, n, k) => coins.grant({ actorId: OWNER, userId: u, amount: n, note: 'тест', opKey: k });
  const panel = (over = {}) => ({ ...D.PANEL_DEFAULT, ...over });
  let paid; let free;

  await test('Dark\'s designs: four looks of the bot and two panel themes, published, free, seeded once', async () => {
    await D.ensureOfficial(); await D.ensureOfficial();
    const rows = await db.Design.findAll({ where: { official: true } });
    eq(rows.length, D.OFFICIAL.length, 'every one of the code'); eq(rows.length, 34, 'thirty-four'); eq(rows.filter((r) => r.kind === 'bot').length, 18, 'eighteen bot looks');
    assert(rows.every((r) => r.status === 'published' && r.price === 0 && !r.authorId), 'published and free');
    for (const r of rows.filter((x) => x.kind === 'panel')) eq(Object.keys(D.cleanPanel(D.dataOf(r)).errors).length, 0, 'readable ' + r.slug);
  });

  await test('a panel theme: only #rrggbb, text readable on the cards, a dark page; the CSS holds colours only', async () => {
    let r = D.cleanPanel(panel({ paper: '#30333a' }));
    assert(r.errors.paper, 'dim text rejected');
    r = D.cleanPanel(panel({ ember: 'red;} body{display:none' }));
    assert(r.errors.ember, 'not a colour');
    r = D.cleanPanel(panel({ ink: '#ffffff' }));
    assert(r.errors.ink, 'a light page is not a dark theme');
    r = D.cleanPanel(panel({ ember: '#FF6FA8' }));
    eq(Object.keys(r.errors).length, 0, 'fine'); eq(r.data.ember, '#ff6fa8', 'lower case');
    const css = D.panelCss(r.data);
    assert(/^html\[data-theme="dark"\]:root\{/.test(css), css.slice(0, 60));
    const values = css.replace(/^[^{]+\{|\}$/g, '').split(';').filter(Boolean).map((x) => x.split(':')[1]);
    assert(values.every((v) => /^#[0-9a-f]{6}$|^rgba\(\d+, ?\d+, ?\d+, ?0?\.\d+\)$/.test(v.trim())), 'colours only: ' + values.join(' '));
    // the rest of a theme: states, a light theme, corners and a font — from lists only
    r = D.cleanPanel({ ...panel(), success: '#3ddc84', danger: '#111111', radius: 'round', font: 'serif; } body { x', light: { ...D.LIGHT_DEFAULT, paper: '#dddddd' } });
    assert(r.errors.danger && r.errors.l_paper && !r.errors.success, 'state and light checks: ' + JSON.stringify(r.errors));
    eq(r.data.font, undefined, 'unknown font dropped'); eq(r.data.radius, 'round', 'corners');
    r = D.cleanPanel({ ...panel(), success: '#3ddc84', radius: 'sharp', font: 'mono', light: { ...D.LIGHT_DEFAULT, ink: '#101010' } });
    assert(r.errors.l_ink, 'a light theme must be light');
    const full = { ...panel(), success: '#3ddc84', radius: 'sharp', font: 'mono', light: { ...D.LIGHT_DEFAULT, ember: '#2b6cb0' } };
    eq(Object.keys(D.cleanPanel(full).errors).length, 0, 'full theme fine');
    const css2 = D.panelCss(full);
    assert(/html\[data-theme="light"\]:root\{[^}]*--ember:#2b6cb0/.test(css2), 'light block');
    assert(/html:root\{--r-control:3px;--r-container:4px;--r-modal:6px;--font-ui:ui-monospace/.test(css2), 'corners and font: ' + css2.slice(-200));
    assert(/--success:#3ddc84/.test(css2) && !/[<>@\\]|url\(|expression/i.test(css2), 'nothing but values');
    // the form round trip
    const back = D.panelFromForm(D.panelToForm(full));
    eq(JSON.stringify(D.cleanPanel(back).data), JSON.stringify(D.cleanPanel(full).data), 'panel form round trip');
  });

  await test('a bot design by hand: every field of the form, checked; the form round trip', async () => {
    const d = D.botFromForm({ theme: 'ocean', accent: '#FF8800', p_bg: '#000000', p_panel: 'nope', card_radius: 'pill', card_avatarShape: 'hexagon', card_barStyle: 'segmented', card_bgImageUrl: 'javascript:alert(1)', card_bgDim: '200', card_bgBlur: '3', card_watermark: '1', h_levelUp: 'ВПЕРЁД', h_profile: 'x', f_levelUp: 'wide', f_welcome: 'giant', m_ban: '#123456', m_warn: 'red' });
    eq(d.theme, 'ocean', 'theme'); eq(d.accent, '#ff8800', 'accent'); eq(d.palette.bg, '#000000', 'bg'); assert(!d.palette.panel, 'bad colour dropped');
    eq(d.card.radius, 'pill', 'radius'); eq(d.card.avatarShape, 'hexagon', 'avatar'); eq(d.card.barStyle, 'segmented', 'bar');
    eq(d.card.bgImageUrl, null, 'only https pictures'); eq(d.card.bgDim, 85, 'dim capped'); eq(d.card.bgBlur, 3, 'blur'); eq(d.card.watermark, true, 'watermark');
    eq(d.headlines.levelUp, 'ВПЕРЁД', 'headline'); assert(!('profile' in d.headlines), 'no headline for a card without one');
    eq(d.formats.levelUp, 'wide', 'format'); assert(!d.formats.welcome, 'unknown format dropped');
    eq(d.modColors.ban, '#123456', 'mod colour'); assert(!d.modColors.warn, 'bad mod colour dropped');
    eq(JSON.stringify(D.botFromForm(D.botToForm(d))), JSON.stringify(d), 'bot form round trip');
  });

  await test('sending: a title, a price from 0 to 5000, five waiting at most; only the platform decides, a reason for a refusal', async () => {
    await fails(() => D.submit(AUTHOR, { kind: 'panel', title: 'ab', price: 0, data: panel() }), /Название/);
    await fails(() => D.submit(AUTHOR, { kind: 'panel', title: 'Дорогая', price: 9000, data: panel() }), /Цена/);
    await fails(() => D.submit(AUTHOR, { kind: 'panel', title: 'Тусклая', price: 0, data: panel({ paper: '#222222' }) }), /контраст|читается|Текст/i);
    paid = await D.submit(AUTHOR, { kind: 'panel', title: 'Розовый вечер', description: 'тест', price: 500, data: panel({ ember: '#ff6fa8' }) });
    free = await D.submit(AUTHOR, { kind: 'bot', title: 'Строгий', price: 0, data: D.fromServer(await db.GuildSettings.findOrCreate({ where: { guildId: G } }).then(([s]) => s)) });
    eq(paid.status, 'pending', 'waits');
    for (let i = 0; i < 3; i++) await D.submit(AUTHOR, { kind: 'panel', title: 'Ещё ' + i, price: 0, data: panel() });
    await fails(() => D.submit(AUTHOR, { kind: 'panel', title: 'Шестой', price: 0, data: panel() }), /уже 5/);
    await fails(() => D.acquire(BUYER, paid.id), /нет в галерее/);
    assert(!D.visibleTo(paid, BUYER) && D.visibleTo(paid, AUTHOR) && D.visibleTo(paid, OWNER), 'seen by the author and the platform only');
    await fails(() => D.moderate(AUTHOR, paid.id, 'publish'), /владелец платформы/);
    await fails(() => D.moderate(OWNER, paid.id, 'reject', ''), /причину/);
    const others = (await D.pending()).filter((d) => d.title.startsWith('Ещё'));
    await D.moderate(OWNER, others[0].id, 'reject', 'Повтор');
    eq((await others[0].reload()).reason, 'Повтор', 'the reason is kept');
    await D.moderate(OWNER, paid.id, 'publish'); await D.moderate(OWNER, free.id, 'publish');
    eq((await paid.reload()).status, 'published', 'published');
  });

  await test('buying for DARK Coins: the buyer pays the price, the author gets 80 %, a second time costs nothing', async () => {
    await give(BUYER, 1000, 'b1');
    const a0 = await coins.balanceOf(AUTHOR);
    const r = await D.acquire(BUYER, paid.id);
    eq(r.already, false, 'new'); eq(r.purchase.via, 'coins', 'via coins');
    eq(await coins.balanceOf(BUYER), 500, 'paid 500');
    eq(await coins.balanceOf(AUTHOR), a0 + 400, 'author +400');
    const again = await D.acquire(BUYER, paid.id);
    eq(again.already, true, 'already'); eq(await coins.balanceOf(BUYER), 500, 'not charged twice');
    eq((await paid.reload()).installs, 1, 'one install');
    await fails(() => D.acquire(POOR, paid.id), /DARK Coins|не хватает|Недостаточно/i);
    eq(await db.DesignPurchase.count({ where: { userId: POOR } }), 0, 'nothing for nothing');
    assert(await D.owns(BUYER, paid) && !(await D.owns(POOR, paid)), 'owns');
  });

  await test('Support Pack+: free for the person, the platform pays the author 50 % once; past the monthly limit the author gets nothing', async () => {
    await sp.grant(OWNER, PLUS, 1, { plus: true });
    assert(await sp.isPlus(PLUS), 'SP+ on');
    const a0 = await coins.balanceOf(AUTHOR);
    const r = await D.acquire(PLUS, paid.id);
    eq(r.purchase.via, 'plus', 'via plus'); eq(r.purchase.price, 0, 'free');
    eq(await coins.balanceOf(PLUS), 0, 'paid nothing');
    eq(await coins.balanceOf(AUTHOR), a0 + 250, 'author +50 %');
    await D.acquire(PLUS, paid.id);
    eq(await coins.balanceOf(AUTHOR), a0 + 250, 'once');
    // the limit: PLUS_MONTHLY paid takes a month
    const extra = [];
    for (let i = 0; i < D.PLUS_MONTHLY; i++) {
      const d = await db.Design.create({ authorId: AUTHOR, kind: 'panel', title: 'Лимит ' + i, data: JSON.stringify(panel()), price: 100, status: 'published' });
      extra.push(d);
    }
    for (const d of extra) await D.acquire(PLUS, d.id);
    const last = await db.DesignPurchase.findOne({ where: { userId: PLUS, designId: extra[extra.length - 1].id } });
    eq(last.via, 'plus', 'still free'); eq(last.authorShare, 0, 'no payout past the limit');
    eq(await db.DesignPurchase.count({ where: { userId: PLUS, via: 'plus', authorShare: { [require('sequelize').Op.gt]: 0 } } }), D.PLUS_MONTHLY, 'limit');
  });

  await test('a frozen author: no sale, no payout; free designs are taken as before', async () => {
    const d = await db.Design.create({ authorId: AUTHOR, kind: 'panel', title: 'Заморозка', data: JSON.stringify(panel()), price: 50, status: 'published' });
    await coins.setFrozen(OWNER, AUTHOR, true);
    await fails(() => D.acquire(BUYER, d.id), /автор недоступен/);
    eq(await coins.balanceOf(BUYER), 500, 'not charged');
    const r = await D.acquire(BUYER, free.id);
    eq(r.purchase.via, 'free', 'a free design is fine');
    await coins.setFrozen(OWNER, AUTHOR, false);
  });

  await test('putting a bot design on a server: theme, colours, headlines change; the server\'s card / text switches stay', async () => {
    const S = await db.GuildSettings.findOne({ where: { guildId: G } });
    const ap = require('../bot/modules/appearance');
    // the server's own choices first: the profile without a card, level-ups as text only
    const raw = JSON.parse(S.appearance || '{}'); raw.version = 2; raw.targets = { ...(raw.targets || {}), profile: { card: false, text: true }, levelUp: { card: false, text: true } };
    S.appearance = JSON.stringify(raw); S.levelUpEmbed = false; await S.save(); ap.forget(G);
    const before = ap.read(S);
    eq(before.targets.profile.card, false, 'set up');
    const mono = await db.Design.findOne({ where: { slug: 'dark-monolith' } });
    await fails(() => D.installOnServer(POOR, paid.id, S), /Сначала возьмите/);
    await D.installOnServer(POOR, mono.id, S); // Dark's designs are everyone's
    await S.reload(); ap.forget(G);
    const after = ap.read(S);
    eq(after.theme, 'graphite', 'the theme of Монолит');
    eq(after.targets.levelUp.headline, 'УРОВЕНЬ ПОВЫШЕН', 'the headline');
    for (const [k, t] of Object.entries(before.targets)) for (const f of ['card', 'text', 'frame']) eq(after.targets[k][f], t[f], `${f} of ${k}`);
    eq(after.targets.profile.card, false, 'still no card');
  });

  await test('the panel theme: only one the person has; its CSS reaches the pages; off again', async () => {
    await fails(() => D.setPanelTheme(POOR, paid.id), /возьмите/);
    await D.setPanelTheme(BUYER, paid.id);
    assert((await D.panelCssOf(BUYER)).includes('--ember:#ff6fa8'), 'the theme');
    eq(await D.panelCssOf(POOR), '', 'nothing for another person');
    await D.setPanelTheme(BUYER, null);
    eq(await D.panelCssOf(BUYER), '', 'off');
    await D.setPanelTheme(BUYER, paid.id);
  });

  await test('«взяли» of Dark\'s designs: counts each person once when they put it on a server or on their panel', async () => {
    const mono = await db.Design.findOne({ where: { slug: 'dark-monolith' } });
    eq(mono.installs, 1, 'POOR put Монолит on a server above');
    const S = await db.GuildSettings.findOne({ where: { guildId: G } });
    await D.installOnServer(POOR, mono.id, S); await D.installOnServer(POOR, mono.id, S);
    eq((await mono.reload()).installs, 1, 'the same person again — still one');
    await D.installOnServer(BUYER, mono.id, S);
    eq((await mono.reload()).installs, 2, 'another person');
    const theme = await db.Design.findOne({ where: { official: true, kind: 'panel' } });
    const was = theme.installs;
    await D.setPanelTheme(POOR, theme.id); await D.setPanelTheme(POOR, theme.id);
    eq((await theme.reload()).installs, was + 1, 'a panel theme once per person');
    const own = await db.DesignPurchase.findOne({ where: { designId: theme.id, userId: POOR } });
    eq(own.via, 'free', 'written down as free');
    // the old servers: who has a theme of Dark on the panel now is counted by the migration; nothing else is guessed
    await db.DesignPurchase.destroy({ where: { designId: theme.id } }); await theme.update({ installs: 0 });
    await require('../db/migrations/0071_design_uses').up({ sequelize: db.sequelize });
    eq((await theme.reload()).installs, 1, 'POOR has it on the panel');
    eq((await mono.reload()).installs, 2, 'the counted ones stay');
    await D.setPanelTheme(POOR, null);
  });

  await test('the person\'s data: designs and takes in the export; erasing makes the designs anonymous and hidden', async () => {
    const out = await require('../bot/modules/userData').exportData(AUTHOR);
    assert(JSON.stringify(out).includes('Розовый вечер'), 'export holds the designs');
    const out2 = await require('../bot/modules/userData').exportData(BUYER);
    assert(JSON.stringify(out2).includes('DesignPurchase'), 'export holds the takes');
    await require('../bot/modules/userData').erase(AUTHOR);
    await paid.reload();
    eq(paid.authorId, null, 'no author'); eq(paid.status, 'hidden', 'hidden');
    assert(await D.owns(BUYER, paid), 'the buyer keeps it');
  });

  await test('pages: the gallery, a design, its pictures, «Мои дизайны», the new form, the queue, the 307 install, rights', async () => {
    const pub = await D.submit(BUYER, { kind: 'panel', title: 'Полярная ночь', price: 120, data: panel({ ember: '#6fd3ff' }) });
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    let who = null;
    app.use((q, r, nx) => { if (who) { q.user = { id: who, username: 'u', guilds: [{ id: G, name: 'Сервер H', owner: true, permissions: '8' }] }; q.freshGuilds = q.user.guilds; r.locals.user = q.user; } q.isAuthenticated = () => Boolean(who); q.access = { full: true, scopes: new Set(), reason: 'owner' }; r.locals.guilds = []; r.locals.access = { full: true, scopes: new Set() }; nx(); });
    app.use('/designs', require('../web/routes/designs'));
    app.use('/platform', require('../web/routes/platform'));
    app.use('/dashboard', require('../web/routes/dashboard'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    const get = (u) => fetch(base + u, { redirect: 'manual' });
    const post = (u, body) => fetch(base + u, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
    try {
      let r = await get('/designs'); let html = await r.text();
      eq(r.status, 200, 'gallery for a guest');
      assert(/Галерея дизайнов/.test(html), 'the gallery');
      html = await (await get('/designs?q=' + encodeURIComponent('ночь'))).text(); // more than a page of designs: found by the title
      assert(/Полночь/.test(html) && !/Полярная ночь/.test(html), 'published only');
      html = await (await get('/designs?kind=panel&price=free')).text();
      assert(/Хвоя/.test(html) && !/Полночь/.test(html), 'filters');
      const mid = await db.Design.findOne({ where: { slug: 'dark-midnight' } });
      r = await get(`/designs/${mid.id}/preview/profile.png`);
      eq(r.status, 200, 'preview'); eq(r.headers.get('content-type'), 'image/png', 'png');
      eq((await get(`/designs/${pub.id}`)).status, 404, 'a waiting design is not seen by a guest');
      eq((await get('/designs/new')).status, 302, 'signing in first');
      who = BUYER;
      html = await (await get(`/designs/${pub.id}`)).text();
      assert(/На проверке/.test(html) && !/id="moderation"/.test(html), 'the author sees the state');
      html = await (await get('/designs/new?kind=panel')).text();
      assert(/name="c_ember"/.test(html), 'the form');
      r = await post('/designs/new', { kind: 'panel', title: 'Тусклая', price: '0', ...Object.fromEntries(Object.entries(panel({ paper: '#333333' })).map(([k, v]) => ['c_' + k, v])) });
      eq(r.status, 400, 'contrast error shown'); assert(/has-error/.test(await r.text()), 'the field is marked');
      html = await (await get(`/designs/new?kind=bot&from=g${G}`)).text();
      assert(/name="theme" value="graphite" checked/.test(html) && /name="card_radius"/.test(html) && /data-draft="profile"/.test(html), 'the editor starts from the server');
      html = await (await get(`/designs/new?kind=panel&from=d${paid.id}`)).text();
      assert(/name="c_ember" value="#ff6fa8"/.test(html) && /name="light_on"/.test(html), 'the panel editor starts from a design');
      r = await get('/designs/draft/levelup.png?theme=neon&h_levelUp=%D0%9F%D0%A0%D0%98%D0%92%D0%95%D0%A2&f_levelUp=compact');
      eq(r.status, 200, 'draft card'); eq(r.headers.get('content-type'), 'image/png', 'draft png');
      r = await post('/designs/new', { kind: 'bot', title: 'Своими руками', price: '10', theme: 'crimson', accent: '#ff3355', card_radius: 'sharp', h_welcome: 'ПРИВЕТ' });
      assert(/^\/designs\/\d+\?done=sent$/.test(r.headers.get('location') || ''), 'a bot design without a server: ' + r.status);
      const made = await db.Design.findOne({ where: { title: 'Своими руками' } });
      eq(D.dataOf(made).headlines.welcome, 'ПРИВЕТ', 'saved from the fields'); eq(D.dataOf(made).theme, 'crimson', 'theme saved');
      html = await (await get('/designs/mine')).text();
      assert(/Розовый вечер/.test(html) && /Полярная ночь/.test(html), 'mine: taken and made');
      r = await post(`/designs/${mid.id}/install`, { guildId: G, designId: String(mid.id), back: `/designs/${mid.id}` });
      eq(r.status, 307, '307'); eq(r.headers.get('location'), `/dashboard/${G}/appearance/design`, 'to the server\'s panel');
      r = await post(`/dashboard/${G}/appearance/design`, { designId: String(mid.id), back: `/designs/${mid.id}` });
      assert(r.headers.get('location').startsWith(`/designs/${mid.id}?installed=${G}`), r.headers.get('location'));
      r = await post(`/dashboard/${G}/appearance/design`, { designId: String(paid.id) });
      assert(/err=/.test(r.headers.get('location')), 'a panel theme is not a bot look');
      html = await (await get(`/dashboard/${G}/appearance`)).text();
      assert(/Дизайны из галереи/.test(html) && /Полночь/.test(html), 'the block in «Оформление»');
      r = await post(`/designs/${pub.id}/moderate`, { decision: 'publish' });
      assert(/err=/.test(r.headers.get('location')), 'only the platform decides');
      who = OWNER;
      html = await (await get('/platform?tab=queue')).text();
      assert(/Дизайны на проверке/.test(html) && new RegExp(`/designs/${pub.id}#moderation`).test(html), 'the platform queue');
      html = await (await get(`/designs/${pub.id}`)).text();
      assert(/id="moderation"/.test(html), 'the decision form');
      r = await post(`/designs/${pub.id}/moderate`, { decision: 'publish' });
      assert(/done=published/.test(r.headers.get('location')), r.headers.get('location'));
      who = BUYER;
      r = await post(`/designs/${paid.id}/panel`, {});
      assert(/done=panel/.test(r.headers.get('location')), r.headers.get('location'));
      r = await post('/designs/panel/off', {});
      assert(/done=paneloff/.test(r.headers.get('location')), 'off');
    } finally { srv.close(); }
  });

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : '\n   ' + r.e}`);
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok}/${results.length} passed`);
  await db.sequelize.close();
  if (!process.env.KEEP_DB) ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(ok === results.length ? 0 : 1);
})();
