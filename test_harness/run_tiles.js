// Tiles of one's own and two themes in one: «Изменить плитки» keeps a person's order of the settings tiles per page — the
// wide and the hidden ones too — and nothing of a server (bot/modules/tileLayout.js, /me/tiles, js/tiles.js); «Совместить
// с другой темой» in «Оформление → Тема панели» takes the chosen parts of a second theme over the first (designs.js).
process.env.DATABASE_PATH = './data/test_tiles.sqlite';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
const G = '777000000000000004';
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n(), signedIn: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => n() });
stub('discordApi.js', { getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: {} });
const express = require('express');

(async () => {
  const db = require('../db'); await db.init();
  const T = require('../bot/modules/tileLayout');
  const D = require('../bot/modules/designs');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const U = '700000000000000006';

  await test('the page of an address: the settings pages of any server, nothing else', async () => {
    eq(T.pageKey('/dashboard/' + G + '/leveling'), 'leveling', 'a page');
    eq(T.pageKey('/dashboard/123456789012345678/leveling/'), 'leveling', 'the same page on another server');
    eq(T.pageKey('/dashboard/' + G), 'overview', 'the overview');
    eq(T.pageKey('/designs'), null, 'not the panel of a server'); eq(T.pageKey('/dashboard/' + G + '/../../me'), null, 'no climbing out');
  });

  await test('a layout kept: strings only, no doubles, wide and hidden only of known tiles, the limits', async () => {
    eq(T.clean(null), null, 'nothing'); eq(T.clean({ o: [] }), null, 'no order — nothing');
    const c = T.clean({ o: ['n:a', 'n:a', 'n:b', '<x>', 5, null], w: ['n:b', 'n:zz'], h: ['n:a'], evil: 1 });
    eq(JSON.stringify(c), '{"o":["n:a","n:b","x","5"],"w":["n:b"],"h":["n:a"]}', 'cleaned');
    eq(T.clean({ o: Array.from({ length: 500 }, (_, i) => 'k' + i) }).o.length, T.MAX_KEYS, 'at most so many tiles');
    eq(T.clean({ o: ['x'.repeat(300)] }).o[0].length, 80, 'a name is cut');
  });

  await test('per person and per page: kept, read back, removed; the oldest pages drop out', async () => {
    T._reset();
    eq(await T.get(U, 'leveling'), null, 'nothing at first');
    await T.set(U, 'leveling', { o: ['n:b', 'n:a'], w: ['n:b'], h: [] });
    T._reset();
    eq(JSON.stringify(await T.get(U, 'leveling')), '{"o":["n:b","n:a"],"w":["n:b"],"h":[]}', 'read back');
    eq(await T.get('700000000000000007', 'leveling'), null, 'another person has their own');
    for (let i = 0; i < T.MAX_PAGES + 5; i += 1) await T.set(U, 'p' + i, { o: ['n:a'] });
    T._reset();
    eq(await T.get(U, 'leveling'), null, 'the oldest page dropped out');
    assert(await T.get(U, 'p' + (T.MAX_PAGES + 4)), 'the newest stays');
    await T.set(U, 'p' + (T.MAX_PAGES + 4), null);
    eq(await T.get(U, 'p' + (T.MAX_PAGES + 4)), null, 'removed');
    const row = await db.UserPref.findByPk(U);
    eq(row.dmOff, false, 'the other personal settings stay as they were');
  });

  await test('two themes in one: the chosen parts of the second, the rest of the first; every field is in a part', async () => {
    const a = D.panelToForm({ ...D.PANEL_DEFAULT, ember: '#ffd60a', css: '.card{opacity:.9}' });
    const b = D.panelToForm({ ...D.PANEL_DEFAULT, ember: '#00d1ff', font: 'unbounded', shape: { tiles: 'tiles', cards: 'glass' }, media: { bg: '' } });
    const keys = Object.keys(a);
    eq(keys.filter((k) => !Object.values(D.PANEL_PARTS).some((p) => p.test(k))).join(','), '', 'no field outside the parts');
    const m = D.mixPanelForm(a, b, ['shape', 'fonts', 'nonsense']);
    eq(m.c_ember, '#ffd60a', 'the colours of the first'); eq(m.css, '.card{opacity:.9}', 'the CSS of the first');
    eq(m.s_tiles, 'tiles', 'the tiles of the second'); eq(m.s_cards, 'glass', 'the cards of the second'); eq(m.font, 'unbounded', 'the font of the second');
    eq(JSON.stringify(D.cleanPanel(D.panelFromForm(m)).errors), '{}', 'a theme that can be saved');
    eq(JSON.stringify(D.mixPanelForm(a, b, [])), JSON.stringify(a), 'nothing chosen — the first as it is');
  });

  // ---- the panel ----
  const app = express();
  app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: true }));
  app.use((q, r, nx) => { q.user = { id: U, username: 'u', guilds: [{ id: G, name: 'T', owner: true, permissions: '8' }] }; r.locals.user = q.user; q.isAuthenticated = () => true; r.locals.guilds = []; nx(); });
  app.use(async (q, r, nx) => { if (q.query.tiles) r.locals.tiles = { layout: await T.get(U, T.pageKey(q.path)) }; nx(); }); // as web/index.js does for a tiles theme
  app.use('/me', require('../web/routes/me'));
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const json = (url, body) => fetch(root + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  await test('/me/tiles: keeps the layout of the page it is sent from, resets it, refuses a page that is not one', async () => {
    let r = await json('/me/tiles', { page: '/dashboard/' + G + '/fun', o: ['n:a', 'n:b'], w: ['n:a'], h: ['n:b'] });
    let j = await r.json();
    eq(r.status, 200, 'kept'); eq(JSON.stringify(j.layout), '{"o":["n:a","n:b"],"w":["n:a"],"h":["n:b"]}', 'what was kept');
    T._reset(); eq((await T.get(U, 'fun')).h[0], 'n:b', 'stored');
    r = await json('/me/tiles', { page: '/designs', o: ['n:a'] }); eq(r.status, 400, 'not a settings page');
    r = await json('/me/tiles', { page: '/dashboard/' + G + '/fun', reset: true }); j = await r.json();
    eq(j.layout, null, 'reset'); eq(await T.get(U, 'fun'), null, 'gone');
  });

  await test('a settings page in a tiles theme gets the editor and the saved layout; «Тема панели» mixes two themes', async () => {
    await T.set(U, 'leveling', { o: ['n:xpPerMessageMin', 'n:chatEnabled'], w: [], h: ['n:chatEnabled'] });
    let html = await (await fetch(root + '/dashboard/' + G + '/leveling?tiles=1')).text();
    assert(/<script type="application\/json" id="tile-layout">\{"o":\["n:xpPerMessageMin","n:chatEnabled"\]/.test(html) && /\/js\/tiles\.js/.test(html), 'the layout and the script');
    html = await (await fetch(root + '/dashboard/' + G + '/leveling')).text();
    assert(!/tile-layout|\/js\/tiles\.js/.test(html), 'not without a tiles theme');
    await D.ensureOfficial();
    const lib = await D.library(U, 'panel');
    assert(lib.length >= 2, 'the themes of Dark are there');
    html = await (await fetch(root + `/dashboard/${G}/appearance-panel?from=d${lib[0].id}&mix=d${lib[1].id}&take=shape&take=fonts`)).text();
    const first = D.panelToForm(D.dataOf(lib[0])); const second = D.panelToForm(D.dataOf(lib[1]));
    assert(first.c_ember !== second.c_ember, 'two different themes');
    assert(html.includes(`name="c_ember" value="${first.c_ember}"`), 'the colour of the first');
    assert(new RegExp(`name="s_cards"[^]*?<option value="${second.s_cards}" selected`).test(html), 'the cards of the second');
    assert(/Совместить с другой темой/.test(html) && /name="take" value="shape" checked/.test(html), 'the form of two themes');
    assert(/взято: устройство и плитки, шрифты/.test(html), 'told what was taken');
  });
  server.close();

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : '\n   ' + r.e}`);
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok}/${results.length} passed`);
  await db.sequelize.close();
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(ok === results.length ? 0 : 1);
})();
