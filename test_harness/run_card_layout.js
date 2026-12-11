// The card constructor (bot/modules/cardLayout.js) and the own CSS of a panel theme (bot/modules/designs.js → cleanCss):
// a layout is checked field by field, drawn by the bot's own renderers in place of the built-in card, kept by «Оформление»
// and by a design, previewed by the panel; the CSS of a theme lets through only rules for the look.
process.env.DATABASE_PATH = './data/test_card_layout.sqlite';
process.env.DESIGN_MEDIA_DIR = './data/test_card_layout_media';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
fs.rmSync(process.env.DESIGN_MEDIA_DIR, { recursive: true, force: true });
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n(), signedIn: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => n() });
stub('discordApi.js', { getBotGuildIds: async () => new Set(['777000000000000002']), getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: {} });
const express = require('express');

const isPng = (b) => Buffer.isBuffer(b) && b.slice(1, 4).toString() === 'PNG';

(async () => {
  const db = require('../db'); await db.init();
  const L = require('../bot/modules/cardLayout');
  const F = require('../shared/cardFonts');
  const ap = require('../bot/modules/appearance');
  const D = require('../bot/modules/designs');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

  await test('a layout is checked: unknown types out, numbers clamped, colours #rrggbb or a theme colour, fonts by key, pictures only gallery files', async () => {
    const l = L.clean({ w: 99999, h: 5, items: [
      { type: 'script', x: 1 },
      { type: 'text', x: 'abc', y: 1e9, w: 10, h: 10, text: 'a\u0000b{name}'.padEnd(900, 'x'), font: 'Comic Sans', size: 9999, color: 'red', align: 'justify', opacity: -5 },
      { type: 'box', fill: '#ABCDEF', stroke: 'accent', strokeW: 999, radius: -1 },
      { type: 'image', src: 'https://evil.example/a.png' },
      { type: 'image', src: '/designs/media/0123456789abcdef0123.webp', fit: 'weird' },
      { type: 'avatar', shape: 'star', hidden: true, name: 'A\nB' }
    ] }, 'profile');
    eq(l.w, 1400, 'width clamped'); eq(l.h, 80, 'height clamped'); eq(l.items.length, 5, 'unknown type dropped');
    const [t, b, img1, img2, av] = l.items;
    eq(t.x, 0, 'a number that is not one'); eq(t.y, 3000, 'y clamped'); eq(t.text.length, 400, 'text cut'); assert(!t.text.includes('\u0000'), 'control chars out');
    eq(t.font, 'manropeBold', 'unknown font'); eq(t.size, 300, 'size'); eq(t.color, 'paper', 'a colour that is neither'); eq(t.align, 'left', 'align'); eq(t.opacity, 0, 'opacity');
    eq(b.fill, '#abcdef', 'hex'); eq(b.stroke, 'accent', 'token'); eq(b.strokeW, 60, 'stroke'); eq(b.radius, 0, 'radius');
    eq(img1.src, null, 'an outside picture is not taken'); eq(img2.src, '/designs/media/0123456789abcdef0123.webp', 'gallery file'); eq(img2.fit, 'cover', 'fit');
    eq(av.shape, 'theme', 'shape'); eq(av.hidden, true, 'hidden'); eq(av.name, 'A B', 'name on one line');
    eq(L.clean({ items: [] }, 'profile'), null, 'no elements — no layout');
    eq(L.clean({ items: [{ type: 'box' }] }, 'nope'), null, 'unknown card');
    const many = L.clean({ items: Array.from({ length: 100 }, () => ({ type: 'box' })) }, 'welcome');
    eq(many.items.length, L.MAX_ITEMS, 'at most MAX_ITEMS');
    const all = L.cleanAll({ profile: { items: [{ type: 'box' }] }, levelUp: { items: [] }, evil: { items: [{ type: 'box' }] } });
    eq(Object.keys(all).join(), 'profile', 'only the cards that have a layout');
    eq(L.mediaOf({ profile: l }).join(), '/designs/media/0123456789abcdef0123.webp', 'the files of a layout');
    eq(L.fill('{name} — {level} {nope} {constructor}', { name: 'Аня', level: '5' }), 'Аня — 5  ', 'only known variables');
  });

  await test('every card drawn from its starting layout and from one with every kind of element and the extra fonts', async () => {
    for (const k of Object.keys(L.KINDS)) {
      const s = L.starter(k); assert(s && s.items.length > 3, 'starter ' + k);
      const png = await L.sketch(k, s, null, { username: 'Тест ' + k });
      assert(isPng(png), 'png ' + k);
    }
    const items = [
      { type: 'box', x: 0, y: 0, w: 600, h: 200, fill: 'accentDeep', fill2: '#000000', angle: 45, radius: 30, stroke: 'paper', strokeW: 2, shadow: 10 },
      { type: 'ring', x: 20, y: 20, w: 120, h: 120, value: 'fixed', fixed: 100, glow: 10 },
      { type: 'bar', x: 160, y: 150, w: 300, h: 20, segments: 10 },
      { type: 'avatar', x: 40, y: 40, w: 80, h: 80, shape: 'hexagon', ring: 'accent', ringW: 3 }
    ];
    for (const font of F.KEYS) items.push({ type: 'text', x: 160, y: 20, w: 400, h: 40, text: 'Привет {name} Hello', font, size: 30 });
    const png = await L.render(L.clean({ w: 600, h: 200, items }, 'welcome'), L.varsOf('welcome', { username: 'Аня', serverName: 'S', memberCount: 5 }), null);
    assert(isPng(png), 'png');
  });

  await test('the renderers draw the layout in place of the built-in card: /profile, the level-up, the welcome, the farewell', async () => {
    const box = (fill) => ({ w: 400, h: 150, items: [{ type: 'box', x: 0, y: 0, w: 400, h: 150, fill, radius: 0 }] });
    const look = ap.read({ appearance: JSON.stringify({ layouts: { profile: box('#ff0000'), levelUp: box('#00ff00'), welcome: box('#0000ff'), leave: box('#ffff00') } }) });
    eq(Object.keys(look.layouts).length, 4, 'read');
    const colors = ap.palette(look);
    const { loadImage } = require('@napi-rs/canvas');
    const size = async (buf) => { const i = await loadImage(buf); return `${i.width}x${i.height}`; };
    const SCALE = (await loadImage(await L.sketch('profile', box('#ff0000'), colors))).width / 400;
    const want = `${400 * SCALE}x${150 * SCALE}`;
    eq(await size(await require('../bot/modules/rankCard').renderRankCard({ username: 'P1', level: 3, xpIntoLevel: 1, xpNeeded: 10, colors })), want, 'profile');
    eq(await size(await require('../bot/modules/lookCards').renderLevelUpCard({ username: 'L1', level: 3, colors })), want, 'level-up');
    eq(await size(await require('../bot/modules/welcomeCard').renderWelcomeCard({ username: 'W1', serverName: 'S', memberCount: 3, colors })), want, 'welcome');
    eq(await size(await require('../bot/modules/welcomeCard').renderWelcomeCard({ username: 'W2', serverName: 'S', memberCount: 3, leave: true, colors })), want, 'leave');
    const plain = ap.palette(ap.read({ appearance: '{}' }));
    assert(await size(await require('../bot/modules/welcomeCard').renderWelcomeCard({ username: 'W3', serverName: 'S', memberCount: 3, colors: plain })) !== want, 'without a layout the built-in card');
  });

  await test('«Оформление» keeps the layouts when a form has none, sets them from the field, refuses a broken one', async () => {
    const s = { appearance: JSON.stringify({ layouts: { welcome: { items: [{ type: 'box' }] } } }) };
    ap.applyForm(s, { theme: 'ocean' }, []);
    eq(Object.keys(ap.read(s).layouts).join(), 'welcome', 'kept');
    ap.applyForm(s, { layouts: JSON.stringify({ profile: { items: [{ type: 'text', text: 'x' }] } }) }, []);
    eq(Object.keys(ap.read(s).layouts).join(), 'profile', 'set');
    eq(ap.read(s).theme, 'ocean', 'the theme stays');
    const r = ap.applyForm(s, { layouts: '{oops' }, []);
    assert(r.errors.layouts, 'error');
  });

  await test('a design carries the layouts: the form and back, the look, onto a server, its files', async () => {
    const lay = { leave: { w: 700, h: 200, items: [{ type: 'image', x: 0, y: 0, w: 100, h: 100, src: '/designs/media/0123456789abcdef0123.webp' }] } };
    const data = D.botFromForm({ theme: 'dark', layouts: JSON.stringify(lay) });
    eq(data.layouts.leave.w, 700, 'from the form');
    eq(JSON.parse(D.botToForm(data).layouts).leave.items[0].src, lay.leave.items[0].src, 'back to the form');
    eq(D.lookOf(data).layouts.leave.w, 700, 'look');
    assert(D.mediaOf('bot', data).includes(lay.leave.items[0].src), 'its files are checked like the others');
    const settings = { appearance: JSON.stringify({ layouts: { profile: { items: [{ type: 'box' }] } } }) };
    D.applyToServer(settings, data);
    eq(Object.keys(ap.read(settings).layouts).join(), 'leave', 'the design\'s cards replace the server\'s');
    D.applyToServer(settings, D.botFromForm({ theme: 'dark' }));
    eq(Object.keys(ap.read(settings).layouts).length, 0, 'a design without cards gives the built-in ones back');
    eq(D.botFromForm({ layouts: 'nonsense' }).layouts, undefined, 'a broken field is no layout');
    eq(Object.keys(D.fromServer({ appearance: JSON.stringify({ layouts: lay }) }).layouts).join(), 'leave', 'taken from a server');
  });

  await test('the own CSS of a panel theme: the look only, refused with a reason otherwise', async () => {
    const ok = (css) => { const r = D.cleanCss(css); assert(!r.error, css + ' → ' + r.error); return r.css; };
    const no = (css, re) => { const r = D.cleanCss(css); assert(r.error && re.test(r.error), css + ' → ' + JSON.stringify(r)); };
    ok('.card{box-shadow:0 8px 30px rgba(0,0,0,.35);transform:translate3d(0,0,0)}');
    ok('@media (max-width: 600px) and (min-width:1px){.a:not(.b){color:var(--ember)}}');
    ok('@keyframes s{from{transform:rotate(0)}to{transform:rotate(360deg)}}.x{animation:s 2s linear infinite}');
    ok('.a{background:url("/designs/media/0123456789abcdef0123.webp") center/cover}');
    ok('.a::after{content:""}');
    eq(ok('  /* note */ .a{color:red}  '), '.a{color:red}', 'comments out, trimmed');
    eq(D.cleanCss('').css, '', 'empty');
    no('.a{background:url(https://evil.example/x.png)}', /url\(\)/);
    no('.a{background:url("/designs/media/../x.webp")}', /url\(\)/);
    no('@import url(x);', /@import/);
    no('@font-face{font-family:x}', /@font-face/);
    no('@page{margin:0}', /@page/);
    no('.a::after{content:"Введите пароль"}', /content/);
    no('.a::after{content:var(--x)}', /content/);
    no('.a{background:image-set("x" 1x)}', /image-set/);
    no('.a{background:-webkit-image-set(x)}', /image-set/);
    no('.a{width:attr(data-x)}', /attr/);
    no('.a{b:u\\72l(x)}', /\\/);
    no('.a{color:red}}</style><script>alert(1)</script>', /</);
    no('.a{x:expression(alert(1))}', /expression/);
    no('.a{', /не закрыта/);
    no('.a{}}', /лишняя/);
    no('x'.repeat(D.CSS_MAX + 1), /не длиннее/);
    const base = { ...D.PANEL_DEFAULT };
    eq(D.cleanPanel({ ...base, css: '.a{width:attr(x)}' }).errors.css !== undefined, true, 'a theme with bad CSS is refused');
    const theme = { ...base, font: 'lobster', css: '.card{outline:1px solid red}' };
    const css = D.panelCss(theme);
    assert(css.includes('.card{outline:1px solid red}') && css.includes("'DX Lobster'") && css.includes('/fonts/extra/lobster-cyrillic.woff2'), 'the theme with its CSS and font');
    assert(!D.panelCss(theme, { custom: false }).includes('outline'), 'without its own CSS');
    eq(D.panelToForm(D.cleanPanel(theme).data).css, '.card{outline:1px solid red}', 'back to the form');
    eq(D.panelFromForm({ ...Object.fromEntries(Object.keys(D.PANEL_KEYS).map((k) => ['c_' + k, base[k]])), css: '.a{color:red}' }).css, '.a{color:red}', 'from the form');
    for (const k of F.KEYS.filter(F.extra)) {
      for (const sub of ['latin', 'cyrillic']) assert(fs.existsSync(path.join(__dirname, '..', 'web', 'public', 'fonts', 'extra', `${k}-${sub}.woff2`)), `font file ${k}-${sub}`);
    }
  });

  await test('ready templates: every one for every card is a clean layout and draws', async () => {
    eq(Object.keys(L.TEMPLATES).join(), 'neon,minimal,poster', 'the templates');
    for (const t of Object.keys(L.TEMPLATES)) {
      for (const k of Object.keys(L.KINDS)) {
        const l = L.template(t, k);
        assert(l && l.items.length >= 3, `${t}/${k} has elements`);
        eq(JSON.stringify(L.clean(l, k)), JSON.stringify(l), `${t}/${k} is already clean`);
        assert(isPng(await L.sketch(k, l, null, { username: 'Шаблон' })), `${t}/${k} draws`);
      }
    }
    eq(L.template('nope', 'profile'), null, 'unknown template');
  });

  await test('own panel theme: saved without moderation, on in place of a gallery one, off keeps it, remove clears it', async () => {
    const U = '700000000000000077';
    const base = { ...D.PANEL_DEFAULT };
    eq((await D.ownPanel(U)).data, null, 'nothing at first');
    let err = null; try { await D.saveOwnPanel(U, { ...base, css: '.a{width:attr(x)}' }); } catch (e) { err = e; }
    assert(err && err.fieldErrors && err.fieldErrors.css, 'bad CSS is refused with the field marked');
    await D.saveOwnPanel(U, { ...base, ember: '#ff8844', css: '.card{outline:1px solid red}' });
    let own = await D.ownPanel(U);
    eq(own.on, true, 'on'); eq(own.data.ember, '#ff8844', 'kept');
    let css = await D.panelCssOf(U);
    assert(css.includes('#ff8844') && css.includes('outline'), 'the page gets it');
    assert(!(await D.panelCssOf(U, { custom: false })).includes('outline'), 'without its own CSS when asked');
    await D.ownPanelOff(U);
    own = await D.ownPanel(U);
    eq(own.on, false, 'off'); eq(own.data.ember, '#ff8844', 'still kept');
    eq(await D.panelCssOf(U), '', 'the standard look');
    await D.saveOwnPanel(U, own.data);
    await D.setPanelTheme(U, null);
    eq((await D.ownPanel(U)).on, false, 'the standard theme in «Мои дизайны» turns it off too');
    await D.ownPanelOff(U, { remove: true });
    eq((await D.ownPanel(U)).data, null, 'removed');
  });

  await test('«Устройство панели»: only known choices, fixed CSS pieces always on, the second accent checked, the form and back', async () => {
    const S = require('../shared/panelShape');
    eq(JSON.stringify(S.clean({ nav: 'top', cards: 'brutal', size: 'm', evil: 'x', menu: '</style>' })), '{"nav":"top","cards":"brutal"}', 'known keys and values, defaults out');
    eq(S.clean({ nav: 'left' }), null, 'only defaults — nothing');
    for (const k of S.KEYS) for (const [v, o] of Object.entries(S.OPTIONS[k].options)) assert(!/[<\\]|@import|url\(/i.test(o.css), `${k}.${v} is plain CSS`);
    const base = { ...D.PANEL_DEFAULT };
    const t = D.cleanPanel({ ...base, shape: { nav: 'right', buttons: 'gradient', size: 'l' }, ember2: '#ff5fae', fontHead: 'unbounded' });
    eq(JSON.stringify(t.errors), '{}', 'a good theme');
    const css = D.panelCss(t.data, { custom: false });
    assert(css.includes('padding-right:244px') && css.includes('--fs-16:17.6px') && css.includes('--ember-2:#ff5fae') && css.includes("'DX Unbounded'"), 'the pieces are on without the own CSS too');
    eq(D.cleanPanel({ ...base, ember2: '#1a1a1a' }).errors.ember2 !== undefined, true, 'a second accent that is not seen');
    eq(D.cleanPanel({ ...base, ember2: 'red' }).errors.ember2, 'Цвет в виде #rrggbb', 'not a colour');
    eq(D.cleanPanel({ ...base, ember2: '#2a3cff', shape: { buttons: 'gradient' } }).errors.ember2 !== undefined, true, 'the text of gradient buttons must read');
    eq(D.cleanPanel({ ...base, fontHead: 'manrope' }).data.fontHead, undefined, 'the same font as the text — no font of its own');
    eq(JSON.stringify(D.cleanPanel(D.panelFromForm(D.panelToForm(t.data))).data), JSON.stringify(t.data), 'the form and back');
    // settings as tiles: rows by default, tiles or tiles for switches only, the tile choices are variables
    eq(S.DEFAULTS.tiles, 'rows', 'rows unless chosen'); eq(S.clean({ tiles: 'rows', tileCols: 'auto' }), null, 'rows and auto are the panel');
    const tiles = S.css({ tiles: 'tiles' }); const mixed = S.css({ tiles: 'mixed' });
    assert(tiles.includes('.set-section{display:grid') && tiles.includes('.set-row:not(.stacked):not(.set-row-stack){grid-column:auto'), 'tiles: every row but the big ones');
    assert(mixed.includes(':has(>.set-ctl :is(.mod-sw,input[type=checkbox])){grid-column:auto'), '«Вместе»: only switch rows become tiles');
    assert(/@media \(max-width:560px\)/.test(tiles), 'one column on a phone');
    assert(S.css({ tileCols: 'c4' }).includes('(100% - 3 * var(--tile-gap,12px)) / 4') && S.css({ tileLook: 'lit' }).includes('--tile-on-bd:var(--ember)'), 'columns and look are variables');
    eq(S.css({ tileCols: 'c3', tileLook: 'accent', tileSize: 'large' }).includes('display:grid'), false, 'the tile choices alone leave rows as rows');
    const tt = D.cleanPanel({ ...base, shape: { tiles: 'mixed', tileCols: 'c3', tileLook: 'lit', tileSize: 'compact' } });
    eq(JSON.stringify(tt.data.shape), '{"tiles":"mixed","tileCols":"c3","tileLook":"lit","tileSize":"compact"}', 'a theme keeps the tile choices');
    eq(JSON.stringify(D.cleanPanel(D.panelFromForm(D.panelToForm(tt.data))).data.shape), JSON.stringify(tt.data.shape), 'tiles: the form and back');
  });

  await test('examples of Dark: the new panel themes are valid and change the build, the new bot designs draw every card by a layout', async () => {
    const X = require('../bot/modules/designExamples');
    eq(X.BOT.length, 9, 'nine bot designs');
    for (const slug of ['dark-bento', 'dark-scoreboard', 'dark-mosaic']) { const o = X.BOT.find((b) => b.slug === slug); assert(o && Object.keys(L.KINDS).every((k) => o.data.layouts[k] && o.data.layouts[k].items.filter((i) => i.name === 'Плитка' || i.name === 'Плитка аватара').length >= 3), slug + ': every card of tiles'); } eq(X.PANEL.length, 11, 'eleven panel themes');
    const tiled = X.PANEL.filter((o) => o.data.shape.tiles && o.data.shape.tiles !== 'rows');
    eq(tiled.length, 5, 'five of them show settings as tiles'); assert(tiled.some((o) => o.data.shape.tiles === 'mixed'), 'one mixes tiles and rows');
    for (const o of X.PANEL) {
      const r = D.cleanPanel(o.data);
      eq(JSON.stringify(r.errors), '{}', o.slug + ' valid'); assert(r.data.shape, o.slug + ' has a shape');
    }
    for (const o of X.BOT) {
      const b = D.cleanBot(o.data);
      eq(Object.keys(b.layouts).sort().join(), 'leave,levelUp,profile,welcome', o.slug + ' four cards');
      for (const [k, l] of Object.entries(b.layouts)) {
        for (const it of l.items) assert(it.x >= -60 && it.y >= -60 && it.x + it.w <= l.w + 60 && it.y + it.h <= l.h + 60, `${o.slug}/${k}: ${it.name} inside the card`);
        if (!o.data.card.bgImageUrl) assert(isPng(await L.sketch(k, l, null, { username: 'Пример' })), `${o.slug}/${k} draws`);
      }
    }
    const slugs = D.OFFICIAL.map((o) => o.slug);
    eq(new Set(slugs).size, slugs.length, 'every slug once');
  });

  // ---- the panel: «Конструктор карточек» of a server, the previews of a design being made ----
  const app = express();
  app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: true, limit: '600kb' }));
  app.use((q, r, nx) => { q.user = { id: '700000000000000002', username: 'u', guilds: [{ id: '777000000000000002', name: 'T', owner: true, permissions: '8' }] }; r.locals.user = q.user; q.isAuthenticated = () => true; r.locals.guilds = []; nx(); });
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use('/designs', require('../web/routes/designs'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body) => fetch(root + url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
  await test('panel: the constructor page of a server shows, saves only the layouts, draws the quick preview', async () => {
    const G = '/dashboard/777000000000000002';
    let r = await fetch(root + G + '/appearance-cards');
    const html = await r.text();
    eq(r.status, 200, 'page ' + html.slice(0, 300));
    assert(/data-cb\b/.test(html) && /name="layouts"/.test(html) && /data-cb-starters/.test(html) && /card-builder\.js/.test(html), 'the builder is on the page');
    await post(G + '/appearance', { theme: 'crimson' });
    const lay = { levelUp: L.starter('levelUp') };
    r = await post(G + '/appearance-cards', { layouts: JSON.stringify(lay) });
    eq(r.status, 302, 'saved');
    const look = ap.read(await db.GuildSettings.findByPk('777000000000000002'));
    eq(Object.keys(look.layouts).join(), 'levelUp', 'stored'); eq(look.theme, 'crimson', 'the rest of the look stays');
    r = await post(G + '/appearance-cards', { layouts: '{bad' });
    assert(/invalid=1/.test(r.headers.get('location')), 'a broken field is not saved');
    r = await post(G + '/appearance-cards/levelUp.png', { layouts: JSON.stringify(lay) });
    eq(r.status, 200, 'preview'); assert(isPng(Buffer.from(await r.arrayBuffer())), 'png');
    eq((await post(G + '/appearance-cards/welcome.png', { layouts: '{}' })).status, 204, 'no layout — nothing to draw');
    eq((await post(G + '/appearance-cards/evil.png', { layouts: '{}' })).status, 404, 'unknown card');
    const M = require('../web/modules');
    assert(M.MODULES.find((m) => m.key === 'appearance').pages.includes('appearance-cards') && M.PAGE_LABELS['appearance-cards'], 'a tab of «Оформление»');
  });
  await test('panel: «Тема панели» of «Оформление» shows the form with the live page, saves, turns off, removes; the gallery form starts from it', async () => {
    const G = '/dashboard/777000000000000002';
    const U = '700000000000000002';
    let r = await fetch(root + G + '/appearance-panel');
    let html = await r.text();
    eq(r.status, 200, 'page ' + html.slice(0, 300));
    assert(/data-live-page/.test(html) && /name="c_ember"/.test(html) && /name="css"/.test(html) && /designs\.js/.test(html), 'the theme form');
    const form = { ...Object.fromEntries(Object.keys(D.PANEL_KEYS).map((k) => ['c_' + k, D.PANEL_DEFAULT[k]])), c_ember: '#ff0088', css: '.card{outline:1px solid red}', font: 'lobster' };
    r = await post(G + '/appearance-panel', form);
    eq(r.status, 302, 'saved');
    eq((await D.ownPanel(U)).data.ember, '#ff0088', 'stored');
    r = await post(G + '/appearance-panel', { ...form, css: '.a{width:attr(x)}' });
    eq(r.status, 400, 'bad CSS'); assert(/attr|недопуст|нельзя/i.test(await r.text()), 'the error is shown');
    eq((await D.ownPanel(U)).data.css, '.card{outline:1px solid red}', 'the good one stays');
    html = await (await fetch(root + '/designs/new?kind=panel&from=own')).text();
    assert(/value="#ff0088"/i.test(html) && /value="own"/.test(html), 'the gallery form starts from the own theme');
    r = await post(G + '/appearance-panel/off', {});
    eq(r.status, 302, 'off'); eq((await D.ownPanel(U)).on, false, 'is off');
    r = await post(G + '/appearance-panel/off', { remove: '1' });
    eq(r.status, 302, 'removed'); eq((await D.ownPanel(U)).data, null, 'is removed');
    const M = require('../web/modules');
    assert(M.MODULES.find((m) => m.key === 'appearance').pages.includes('appearance-panel') && M.PAGE_LABELS['appearance-panel'], 'a tab of «Оформление»');
    const page = await (await fetch(root + G + '/appearance-panel')).text();
    assert(/name="s_nav"/.test(page) && /data-shape-pieces/.test(page) && /name="font_head"/.test(page) && /name="c_ember2"/.test(page), '«Устройство панели» on the form');
    await D.ensureOfficial();
    const brutal = await db.Design.findOne({ where: { slug: 'dark-panel-brutal' } });
    const show = await (await fetch(root + '/designs/' + brutal.id)).text();
    assert(/dz-live-show/.test(show) && /data-shape-cards="brutal"/.test(show) && /Устройство:/.test(show), 'the gallery shows the build of a theme');
    const cb = await (await fetch(root + G + '/appearance-cards')).text();
    assert(/data-cb-templates/.test(cb) && /data-cb-tpl="neon"/.test(cb) && /data-cb-code-apply/.test(cb), 'templates and the card code in the builder');
  });
  await test('designs: the form previews go as a POST (the farewell too), the constructor draws a card of the form', async () => {
    const form = { theme: 'dark', layouts: JSON.stringify({ welcome: L.starter('welcome') }) };
    let r = await post('/designs/draft/leave.png', form);
    eq(r.status, 200, 'leave'); assert(isPng(Buffer.from(await r.arrayBuffer())), 'png');
    r = await post('/designs/draft/welcome.png', form); eq(r.status, 200, 'welcome with a layout');
    r = await post('/designs/layout/welcome.png', form); eq(r.status, 200, 'the constructor'); eq(r.headers.get('content-type'), 'image/png', 'still png');
    eq((await post('/designs/layout/profile.png', form)).status, 204, 'no layout');
    eq((await fetch(root + '/designs/draft/profile.png?theme=dark')).status, 200, 'the GET stays');
    const html = await (await fetch(root + '/designs/new?kind=bot')).text();
    assert(/id="builder"/.test(html) && /data-draft="leave"/.test(html), 'the constructor and the farewell on the form');
    const panel = await (await fetch(root + '/designs/new?kind=panel')).text();
    assert(/name="css"/.test(panel) && /DX Lobster/.test(panel), 'the own CSS and the fonts on the theme form');
  });
  server.close();

  await test('the theme\'s own CSS is left out on /designs and /me and with ?theme=off (web/index.js)', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.js'), 'utf8');
    assert(/const custom = !\/\^\\\/\(designs\|me\)\(\\\/\|\$\)\/\.test\(req\.path\) && req\.query\.theme !== 'off';/.test(src), 'the rule');
    assert(/panelCssOf\(req\.user\.id, \{ custom \}\)/.test(src), 'passed on');
    assert(/img-src [^;]*blob:/.test(src), 'the constructor\'s pictures (blob:) may show');
  });

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : '\n   ' + r.e}`);
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok}/${results.length} passed`);
  await db.sequelize.close();
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  fs.rmSync(process.env.DESIGN_MEDIA_DIR, { recursive: true, force: true });
  process.exit(ok === results.length ? 0 : 1);
})();
