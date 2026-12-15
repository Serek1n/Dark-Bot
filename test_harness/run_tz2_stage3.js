// Master TZ, stage 3: «Оформление» v2 — five tabs, one schema with an adapter to brandConfig / pollConfig / levelUpEmbed /
// welcomeCard, the card's style (corners, avatar, XP line, a background picture under a scrim, a watermark) in every
// picture, the readability of the text on any background, safe picture links and the bot's own messages in the look.
process.env.DATABASE_PATH = './data/test_tz2_stage3.sqlite';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = q.user || { id: 'PANELMOD', username: 'Очень-длинный-ник-участника-сервера' }; n(); } });
stub('discordApi.js', { getBotGuildIds: async () => [], getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: {} });
const express = require('express');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const PNG = (b) => Buffer.isBuffer(b) && b.slice(1, 4).toString() === 'PNG';
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

(async () => {
  const db = require('../db'); await db.init();
  const { GuildSettings } = db;
  const ap = require('../bot/modules/appearance');
  const mc = require('../bot/utils/moduleConfig');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };

  // ---- the schema and the adapter ----
  await test('v2: one object with the palette, the card style, the message style, polls and the targets', async () => {
    const v = ap.v2(null);
    assert(v.version === 2 && v.palette.accent && v.palette.danger && v.cardStyle.radius === 'soft' && v.cardStyle.avatarShape === 'rounded', JSON.stringify(v.cardStyle));
    assert('footer' in v.messageStyle && 'color' in v.polls && v.targets.musicPanel && v.targets.mod, 'parts');
    // the values written by the first «Оформление» are still understood
    const old = ap.read({ appearance: JSON.stringify({ theme: 'light', cardStyle: { radius: 8, avatarShape: 'hex', barStyle: 'flat', dim: 30 } }) });
    assert(old.theme === 'light' && old.card.avatarShape === 'hexagon' && old.card.barStyle === 'solid' && ['sharp', 'soft'].includes(old.card.radius) && old.card.bgDim === 30, JSON.stringify(old.card));
  });

  await test('the adapter: the palette tab writes brandConfig, the tabs write levelUpEmbed, welcomeCard and pollConfig', async () => {
    const s = await GuildSettings.create({ guildId: 'A1' });
    let r = ap.applyForm(s, { theme: 'neon', status_success: '#11aa55', status_warning: '#ddaa22', status_danger: '#cc3344', msg_footer: 'Мой сервер', msg_dateStyle: 'R', msg_emojiSuccess: '✅', msg_emojiError: '❌' }, []);
    assert(!Object.keys(r.errors).length, JSON.stringify(r.errors));
    const brand = mc.read(s, 'brand');
    assert(brand.colorSuccess && brand.colorSuccess.toLowerCase().includes('11aa55') && brand.footer === 'Мой сервер', JSON.stringify(brand));
    r = ap.applyForm(s, { welcome_card: 'on', welcome_format: 'compact', welcome_bgImageUrl: 'https://cdn.example.com/a.png' }, ap.PAGES.community);
    assert(s.welcomeCard === true && ap.read(s).targets.welcome.format === 'compact' && ap.read(s).targets.welcome.bgImageUrl === 'https://cdn.example.com/a.png', 'welcome');
    ap.applyForm(s, { levelUp_card: 'on', levelUp_frame: 'on' }, ap.PAGES.levels);
    assert(s.levelUpEmbed === true, 'levelUpEmbed');
    r = ap.applyForm(s, { polls_color: '#3366ff', polls_resultColor: '#22aa66', polls_barFull: '🟦', polls_barEmpty: '⬜', polls_footer: 'Голосуйте' }, ap.PAGES.fun);
    assert(!Object.keys(r.errors).length, JSON.stringify(r.errors));
    const polls = mc.read(s, 'polls');
    assert(polls.barFull === '🟦' && polls.footer === 'Голосуйте', JSON.stringify(polls));
    assert(ap.read(s).theme === 'neon', 'a tab keeps the theme');
    const v = ap.v2(s);
    assert(v.palette.success.toLowerCase().includes('11aa55') && v.messageStyle.footer === 'Мой сервер' && v.polls.barFull === '🟦', 'v2 reads the adapter');
  });

  await test('field errors: bad colours and links are named, nothing of the brand is written', async () => {
    const s = await GuildSettings.create({ guildId: 'A2' });
    const r = ap.applyForm(s, { theme: 'dark', paletteOn: 'on', pal_bg: 'red', card_radius: 'soft', card_bg: 'image', card_bgImageUrl: 'http://x.example/a.png', status_success: 'зелёный' }, []);
    assert(r.errors.pal_bg && r.errors.card_bgImageUrl && r.errors.status_success, JSON.stringify(r.errors));
    const r2 = ap.applyForm(s, { mod_color_ban: 'nope', giveaways_color: '#12' }, [...ap.PAGES.mod, 'giveaways']);
    assert(r2.errors.mod_color_ban && r2.errors.giveaways_color, JSON.stringify(r2.errors));
  });

  // ---- safe links ----
  await test('picture links: https only, no scripts, no internal addresses', async () => {
    assert(ap.imageUrl('https://i.imgur.com/a.png') === 'https://i.imgur.com/a.png', 'https');
    for (const bad of ['http://i.imgur.com/a.png', 'javascript:alert(1)', 'data:image/png;base64,AA', 'ftp://x/a.png', 'https://' + 'a'.repeat(600), '', null]) assert(!ap.imageUrl(bad), 'accepted ' + bad);
    const { isPrivateIp, fetchAvatar } = require('../bot/utils/safeImage');
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.5', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1', 'localhost']) assert(isPrivateIp(ip), 'private ' + ip);
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert(!isPrivateIp(ip), 'public ' + ip);
    for (const u of ['http://example.com/a.png', 'https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://169.254.169.254/latest']) {
      const err = await fetchAvatar(u).then(() => null, (e) => e);
      assert(err, 'fetched ' + u);
    }
    // a card whose picture cannot be fetched is still drawn, in the plain colour
    const C = ap.palette({ ...ap.read(null), card: { ...ap.CARD_DEFAULTS, bgImageUrl: 'https://127.0.0.1/x.png' } });
    const png = await require('../bot/modules/rankCard').renderRankCard({ username: 'a', level: 1, xpIntoLevel: 1, xpNeeded: 10, colors: C });
    assert(PNG(png), 'drawn without the picture');
  });

  // ---- the colours ----
  await test('palette: the text never vanishes on an own background (contrast ≥ 3), the style comes along', async () => {
    for (const bg of ['#ffffff', '#000000', '#7f7f7f', '#ffee00', '#1a1a2e']) for (const paper of ['#ffffff', '#000000', '#808080']) {
      const C = ap.palette({ theme: 'dark', palette: { bg, paper, panel: null, fog: paper }, card: ap.CARD_DEFAULTS });
      assert(ap.contrast(C.paper, C.bg) >= 3 && ap.contrast(C.fog, C.bg) >= 2.5, `${bg}/${paper}: ${ap.contrast(C.paper, C.bg).toFixed(2)} ${ap.contrast(C.fog, C.bg).toFixed(2)}`);
    }
    const C = ap.palette({ ...ap.read(null), card: { ...ap.CARD_DEFAULTS, radius: 'pill', watermark: true } }, { watermark: 'Сервер' });
    assert(C.style.radius === ap.RADIUS_PX.pill[0] && C.style.watermark === 'Сервер', JSON.stringify(C.style));
    assert(ap.palette(ap.read(null), { watermark: 'x' }).style.watermark === null, 'no watermark unless asked');
  });

  // a picture the server could choose: half white, half black stripes — the worst case under the text
  const stripes = () => { const c = createCanvas(400, 200); const x = c.getContext('2d'); for (let i = 0; i < 40; i++) { x.fillStyle = i % 2 ? '#ffffff' : '#000000'; x.fillRect(i * 10, 0, 10, 200); } return c; };
  const withImage = (C, img) => { Object.defineProperty(C.style, 'img', { value: img, enumerable: false, configurable: true }); C.style.bgImageUrl = 'https://example.com/bg.png'; return C; };
  const pixel = async (png, x, y) => { const img = await loadImage(png); const c = createCanvas(img.width, img.height); const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(x, y, 1, 1).data; return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join(''); };

  await test('readability on a background picture: at every dim and blur the text keeps contrast ≥ 3 with what is behind it', async () => {
    const rank = require('../bot/modules/rankCard');
    for (const theme of Object.keys(ap.THEMES)) for (const bgDim of [0, 45, 85]) for (const bgBlur of [0, 6, 12]) {
      const look = { ...ap.read(null), theme, card: { ...ap.CARD_DEFAULTS, bgDim, bgBlur } };
      const C = withImage(ap.palette(look), stripes());
      // the worst pixel of the picture under the scrim, by the formula the card uses
      const k = rank.cardKit.scrimOf(bgDim);
      for (const under of ['#ffffff', '#000000']) {
        const behind = ap.mix(under, C.bg, k);
        assert(ap.contrast(C.paper, behind) >= 3, `${theme} dim ${bgDim}: paper ${ap.contrast(C.paper, behind).toFixed(2)} on ${behind}`);
      }
      if (bgBlur === 6 && bgDim === 0) { // and on the real picture: the pixels of the card's surface
        const png = await rank.renderRankCard({ username: 'Проверка', level: 3, xpIntoLevel: 5, xpNeeded: 10, colors: C });
        for (const [x, y] of [[880, 12], [880, 26], [600, 12]]) {
          const p = await pixel(png, x, y);
          assert(ap.contrast(C.paper, p) >= 3, `${theme} pixel ${x},${y} ${p}: ${ap.contrast(C.paper, p).toFixed(2)}`);
        }
      }
    }
  });

  // ---- the pictures: every format and shape, long names, dark and light, a picture under them ----
  await test('stress: every card in every format, shape, bar and corner draws (long names, light and dark, a picture)', async () => {
    const cards = require('../bot/modules/lookCards'); const rank = require('../bot/modules/rankCard');
    const welcome = require('../bot/modules/welcomeCard'); const ach = require('../bot/modules/achievements');
    const name = 'Ж'.repeat(40) + ' 🐉 ' + 'W'.repeat(30);
    let n = 0;
    for (const theme of ['dark', 'light']) for (const radius of ap.CARD_ENUMS.radius) for (const avatarShape of ap.CARD_ENUMS.avatarShape) {
      const barStyle = ap.CARD_ENUMS.barStyle[n % 3];
      const look = { ...ap.read(null), theme, card: { ...ap.CARD_DEFAULTS, radius, avatarShape, barStyle, watermark: true, bgDim: 20, bgBlur: 4 } };
      const C = () => withImage(ap.palette(look, { watermark: 'Очень длинное название сервера для проверки' }), stripes());
      const all = [
        ...['classic', 'wide', 'compact'].map((format) => cards.renderLevelUpCard({ username: name, level: 99, oldLevel: 98, reward: 'x'.repeat(120), server: name, headline: 'H'.repeat(60), format, colors: C() })),
        rank.renderRankCard({ username: name, level: 999, xpIntoLevel: 123456, xpNeeded: 999999, balance: 1e12, crystals: 1e9, messageCount: 1e7, voiceSeconds: 1e8, rank: 1, totalMembers: 1e6, currencyName: 'м'.repeat(30), crystalName: 'к'.repeat(30), show: { voice: n % 2 === 0, coins: true, crystals: n % 3 === 0, rank: n % 2 === 1 }, colors: C() }),
        rank.renderLeaderboard({ heading: 'Таблица', title: name, page: 1, pages: 1, rows: [{ rank: 1, name, level: 1, xp: 1 }], colors: C() }),
        ...['classic', 'wide', 'compact'].map((format) => welcome.renderWelcomeCard({ username: name, serverName: name, memberCount: 1234567, format, colors: C() })),
        welcome.renderWelcomeCard({ username: name, serverName: name, memberCount: 5, format: 'wide', leave: true, colors: C() }),
        ...['classic', 'wide'].map((format) => ach.renderCard({ achievement: { name: name, description: name + name, rarity: 'legendary', category: 'messages' }, userName: name, colors: C(), format })),
        cards.renderGameCard({ game: 'rps', you: 'rock', bot: 'scissors', result: 'lose', player: name, opponent: name, colors: C() }),
        cards.renderGameCard({ game: 'dice', rolls: [1, 2, 3, 4, 5], sides: 20, player: name, colors: C() })
      ];
      for (const png of await Promise.all(all)) { assert(PNG(png), 'not a png'); n++; }
    }
    assert(n >= 200, 'drawn ' + n);
  });

  // ---- the bot's messages in the look ----
  await test('the music panel: queue rows, requester, cover and the theme colour follow the look', async () => {
    const { renderPanel } = require('../bot/modules/music/panelView');
    const look = ap.read(null);
    const track = { title: 'Трек', url: 'https://x.example', thumbnail: 'https://i.example/c.jpg', requestedBy: '420000000000000042', duration: '3:00', durationSec: 180 };
    const tracks = Array.from({ length: 7 }, (_, i) => ({ title: 'T' + i, duration: '1:00' }));
    const { textOf } = require('../bot/modules/music/panelView');
    let p = renderPanel({ playing: track, tracks, volume: 0.5, look });
    let t = textOf(p);
    assert(/Заказал <@420000000000000042>/.test(t) && p.components[0].components[0].type === 9 && /`4\.` T3/.test(t) && /…и ещё 3 треков/.test(t), 'defaults: cover, requester, 4 rows + «и ещё»: ' + t);
    assert(p.components[0].accent_color === 0x9a93ff, 'brand violet');
    look.targets.musicPanel = { ...look.targets.musicPanel, showQueueCount: 0, showRequester: false, showCover: false, themeColor: true };
    look.theme = 'neon';
    p = renderPanel({ playing: track, tracks, volume: 0.5, look }); t = textOf(p);
    assert(!/Заказал/.test(t) && p.components[0].components[0].type === 10 && /в очереди 7/.test(t), t);
    assert(p.components[0].accent_color === ap.embedColor(look), 'theme colour');
    look.targets.musicPanel = { ...look.targets.musicPanel, style: 'v2_compact', showQueueCount: 6, showCover: true };
    t = textOf(renderPanel({ playing: track, tracks, volume: 0.5, look }));
    assert(/`2\.`/.test(t) && !/`3\.`/.test(t) && !/YouTube|Ссылка/.test(t.split('\n').pop()), 'compact: two rows, no source: ' + t);
  });

  await test('cases and DMs of punishments: the severity colour, the compact case, the DM in a frame', async () => {
    const { caseEmbed } = require('../bot/utils/modlog');
    const s = { appearance: '{}' };
    ap.applyForm(s, { mod_color_ban: '#ff0000', mod_caseStyle: 'compact', mod_dmStyle: 'embed' }, ap.PAGES.mod);
    const look = ap.read(s);
    let e = caseEmbed({ action: 'ban', userId: '1', moderatorId: '2', reason: 'спам', caseNumber: 7 }, look).toJSON();
    assert(e.color === 0xff0000 && !e.fields?.length && /спам/.test(e.description), JSON.stringify(e));
    e = caseEmbed({ action: 'warn', userId: '1', moderatorId: '2', reason: 'r' }, null).toJSON();
    assert(e.fields.length >= 3, 'detailed without a look');
    const { punishmentDm } = require('../bot/modules/appeals');
    let sent = null;
    const guild = { id: 'G', name: 'Сервер', client: { users: { send: async (id, p) => { sent = p; return true; } } } };
    const r = await punishmentDm(guild, '1', 'Вы получили бан', { ...s, modDmEnabled: true, appealsEnabled: false }, 'ban');
    assert(r.delivered && sent.embeds && sent.embeds[0].toJSON().color === 0xff0000 && !sent.content, JSON.stringify(sent));
  });

  await test('giveaways and the welcome take their look; the leave card exists', async () => {
    assert(/targets\.giveaways\.color/.test(read('bot/modules/giveaways.js')), 'giveaways colour');
    assert(!require('../bot/modules/appearance').BY_KEY.has('panels'), 'the removed role panels have no look of their own');
    const add = read('bot/events/guildMemberAdd.js'); const rem = read('bot/events/guildMemberRemove.js');
    assert(/format/.test(add) && /bgImageUrl/.test(add) && /watermark/.test(add), 'welcome uses the format and the picture');
    assert(/leave\.png/.test(rem) && /leave: true/.test(rem), 'leave card');
    assert(/show/.test(read('bot/commands/leveling/profile.js')), 'profile metrics');
  });

  // ---- the panel ----
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: false }));
  app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
  app.use((q, s, n) => { s.locals.user = { id: 'PANELMOD', username: 'm' }; s.locals.guilds = []; s.locals.csrfToken = 't'; n(); });
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/R1`;
  await GuildSettings.create({ guildId: 'R1' });

  await test('routes: five tabs open, old addresses lead to their new place, the access rule covers them', async () => {
    const { TABS } = require('../web/routes/dashboard/appearance');
    assert(Object.keys(TABS).length === 5, 'five tabs');
    for (const page of Object.keys(TABS)) {
      const r = await fetch(`${base}/${page}`);
      const html = await r.text();
      assert(r.status === 200, page + ' ' + r.status + ' ' + html.slice(0, 300));
      assert(html.includes('look-studio') || html.includes('look-'), page + ' markup');
    }
    for (const [old, to] of [['appearance-achievements', 'appearance-levels#look-achievement'], ['appearance-voice', 'appearance-community#look-voicePanel']]) {
      const r = await fetch(`${base}/${old}`, { redirect: 'manual' });
      assert(r.status === 301 && r.headers.get('location').endsWith(to), old + ' ' + r.status);
    }
    const access = read('web/utils/access.js');
    assert(/appearance\(-levels\|-achievements\|-community\|-fun\|-voice\|-mod\|-cards\|-panel\|-members\)\?/.test(access), 'access rule (with the card builder tab)');
  });

  await test('save: errors come back as 422 with the fields, a good form is saved', async () => {
    const h = { 'x-requested-with': 'fetch', accept: 'application/json' };
    let r = await fetch(`${base}/appearance`, { method: 'POST', redirect: 'manual', headers: h, body: new URLSearchParams({ theme: 'dark', paletteOn: 'on', pal_bg: 'zz', card_radius: 'soft' }) });
    const j = await r.json();
    assert(r.status === 422 && j.code === 'invalid' && j.fieldErrors.pal_bg, JSON.stringify(j));
    r = await fetch(`${base}/appearance`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ theme: 'light', card_radius: 'pill', card_avatarShape: 'circle', card_barStyle: 'segmented', card_bgDim: '30', card_bgBlur: '2' }) });
    assert(r.status === 302, 'saved ' + r.status);
    const s = await GuildSettings.findOne({ where: { guildId: 'R1' } });
    const l = ap.read(s);
    assert(l.theme === 'light' && l.card.radius === 'pill' && l.card.avatarShape === 'circle' && l.card.barStyle === 'segmented', JSON.stringify(l.card));
    r = await fetch(`${base}/appearance-mod`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ mod_caseStyle: 'compact' }) });
    assert(r.status === 302 && ap.read(await GuildSettings.findOne({ where: { guildId: 'R1' } })).theme === 'light', 'a tab keeps the palette');
  });

  await test('previews: every kind is a PNG, the query changes the look, unknown values are ignored', async () => {
    for (const kind of ['levelup', 'profile', 'top', 'achievement', 'dice', 'coin', '8ball', 'rps', 'duel', 'welcome', 'leave']) {
      const r = await fetch(`${base}/appearance/preview/${kind}.png?theme=neon&radius=sharp&avatar=hexagon&bar=solid&dim=40&blur=3&wm=1&m=vr&format=compact`);
      assert(r.status === 200 && PNG(Buffer.from(await r.arrayBuffer())), kind + ' ' + r.status);
    }
    assert((await fetch(`${base}/appearance/preview/nope.png`)).status === 404, 'unknown kind');
    const { lookOf } = require('../web/routes/dashboard/appearance');
    const l = lookOf(ap.read(null) && { appearance: '{}' }, { theme: 'bad', radius: 'x', avatar: 'circle', bar: 'nope', bg: 'javascript:1', dim: '999', blur: '-5', m: 'c', pal: '1', pal_bg: 'red' });
    assert(l.theme === 'dark' && l.card.radius === 'soft' && l.card.avatarShape === 'circle' && l.card.barStyle === 'gradient' && !l.card.bgImageUrl && l.card.bgDim === 85 && l.card.bgBlur === 0, JSON.stringify(l.card));
    assert(l.targets.profile.metrics.coins && !l.targets.profile.metrics.voice && l.palette.bg === null, 'metrics and palette');
  });

  await test('the old pages point to «Оформление»: settings keeps only the ephemeral switch, polls link to their tab', async () => {
    const st = await (await fetch(`${base}/settings`)).text();
    assert(st.includes('name="ephemeral"') && st.includes('/appearance"'), 'settings');
    const pl = await (await fetch(`${base}/polls`)).text();
    assert(pl.includes('/appearance-fun#look-polls'), 'polls');
  });

  srv.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.l}${r.ok ? '' : '\n   ' + r.e}`));
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
