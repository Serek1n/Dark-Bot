// «Оформление → Для участников» (bot/modules/memberLook.js): the bot's banner and description on one server go to Discord
// through editMe — never the name or the avatar —, at most once a minute, with Discord's refusals told in words; the theme of
// the members' pages is a checked panel theme, and the public leaderboard of the server takes it.
process.env.DATABASE_PATH = './data/test_member_look.sqlite';
process.env.DESIGN_MEDIA_DIR = './data/test_member_look_media';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
fs.rmSync(process.env.DESIGN_MEDIA_DIR, { recursive: true, force: true });
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
const G = '777000000000000003';
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n(), signedIn: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => n() });
stub('discordApi.js', { getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: {} });
const express = require('express');

(async () => {
  const db = require('../db'); await db.init();
  const ML = require('../bot/modules/memberLook');
  const D = require('../bot/modules/designs');
  const DM = require('../bot/modules/designMedia');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const U = '700000000000000005';

  // a picture of the person in «Мои файлы»
  const { createCanvas } = require('@napi-rs/canvas');
  const c = createCanvas(600, 200); const x = c.getContext('2d'); x.fillStyle = '#ff8800'; x.fillRect(0, 0, 600, 200);
  const up = await DM.store(U, await c.encode('png'));
  const fake = (fail) => { const calls = []; return { calls, guild: { id: G, members: { editMe: async (o) => { calls.push(o); if (fail) throw fail; return {}; } } } }; };

  await test('the profile: a banner drawn anew as PNG and a description go to Discord; the name and the avatar are never sent', async () => {
    ML._reset();
    const f = fake();
    const bot = await ML.applyBot(f.guild, { banner: up.url, bio: 'Помощник сервера\u0000 /help'.padEnd(400, '!') }, { userId: U });
    eq(f.calls.length, 1, 'one call'); const o = f.calls[0];
    assert(/^data:image\/png;base64,/.test(o.banner), 'a PNG data URI'); eq(o.bio.length, ML.BIO_MAX, 'the description cut to Discord\'s limit');
    assert(!('nick' in o) && !('avatar' in o), 'no name, no avatar');
    eq(bot.banner, up.url, 'kept'); assert(!bot.bio.includes('\u0000'), 'control characters out');
    eq(ML.read(await db.GuildSettings.findByPk(G)).bot.banner, up.url, 'stored');
  });

  await test('the profile: at most once a minute per server, only the person\'s own files, Discord\'s refusals in words', async () => {
    let err = null;
    try { await ML.applyBot(fake().guild, { banner: null, bio: '' }); } catch (e) { err = e; }
    assert(err instanceof ML.LookError && /раз в минуту/.test(err.message), 'too soon');
    ML._reset();
    err = null; try { await ML.applyBot(fake().guild, { banner: up.url, bio: '' }, { userId: '700000000000000099' }); } catch (e) { err = e; }
    assert(err && /не из ваших/.test(err.message), 'someone else\'s file');
    ML._reset();
    err = null; try { await ML.applyBot(fake().guild, { banner: 'https://evil.example/x.png', bio: '' }); } catch (e) { err = e; }
    assert(err && /Моих файлов/.test(err.message), 'an outside address');
    ML._reset();
    err = null; try { await ML.applyBot(fake(Object.assign(new Error('x'), { code: 50013 })).guild, { banner: null, bio: 'a' }); } catch (e) { err = e; }
    assert(err && /не разрешил/.test(err.message), 'no permission');
    ML._reset();
    err = null; try { await ML.applyBot(null, { banner: null, bio: 'a' }); } catch (e) { err = e; }
    assert(err && /не в сети/.test(err.message), 'the bot is away');
    ML._reset();
    const f = fake(); await ML.applyBot(f.guild, { banner: null, bio: '' });
    eq(f.calls[0].banner, null, 'remove the banner'); eq(f.calls[0].bio, null, 'remove the description');
  });

  await test('the members\' pages: a checked theme or none, its CSS for the server', async () => {
    ML._reset();
    eq(await ML.pageCss(G), '', 'standard at first');
    await ML.setPage(G, { ...D.PANEL_DEFAULT, ember: '#ffd60a', shape: { cards: 'brutal' } }, 'Брутализм');
    ML._reset();
    const css = await ML.pageCss(G);
    assert(css.includes('#ffd60a') && css.includes('box-shadow:6px 6px 0 var(--ember)'), 'the theme with its build');
    let err = null; try { await ML.setPage(G, { ...D.PANEL_DEFAULT, paper: '#161922' }); } catch (e) { err = e; }
    assert(err instanceof ML.LookError, 'an unreadable theme is refused');
    await ML.setPage(G, null); ML._reset();
    eq(await ML.pageCss(G), '', 'back to standard');
  });

  // ---- the panel and the public page ----
  const app = express();
  app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: true }));
  app.use((q, r, nx) => { q.user = { id: U, username: 'u', guilds: [{ id: G, name: 'T', owner: true, permissions: '8' }] }; r.locals.user = q.user; q.isAuthenticated = () => true; r.locals.guilds = []; nx(); });
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use('/top', require('../web/routes/publicTop'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const post = (url, body) => fetch(root + url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
  await test('panel: «Для участников» shows the profile with Dark\'s name and logo, sets the pages\' theme; the leaderboard takes it', async () => {
    const B = '/dashboard/' + G;
    let r = await fetch(root + B + '/appearance-members'); const html = await r.text();
    eq(r.status, 200, 'page ' + html.slice(0, 300));
    assert(/name="bio"/.test(html) && /name="media_banner"/.test(html) && /\/icon-192\.png/.test(html) && />Dark </.test(html) && /name="page_theme"/.test(html), 'the form');
    await D.ensureOfficial();
    const brutal = await db.Design.findOne({ where: { slug: 'dark-panel-brutal' } });
    r = await post(B + '/appearance-members/page', { page_theme: 'd' + brutal.id });
    eq(r.status, 302, 'saved');
    eq(ML.read(await db.GuildSettings.findByPk(G)).page.title, 'Брутализм', 'stored');
    r = await post(B + '/appearance-members/bot', { bio: 'x' });
    eq(r.status, 400, 'no bot here — told'); assert(/не в сети/.test(await r.text()), 'in words');
    await db.GuildSettings.update({ leaderboardPublic: true, levelingEnabled: true }, { where: { guildId: G } });
    ML._reset();
    const top = await (await fetch(root + '/top/' + G)).text();
    assert(/id="my-panel-theme"/.test(top) && /#ffd60a/.test(top), 'the public leaderboard in the server\'s theme');
    assert(/Dark/.test(top), 'Dark is still named');
    const M = require('../web/modules');
    assert(M.MODULES.find((m) => m.key === 'appearance').pages.includes('appearance-members') && M.PAGE_LABELS['appearance-members'], 'a tab of «Оформление»');
  });
  server.close();

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : '\n   ' + r.e}`);
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok}/${results.length} passed`);
  await db.sequelize.close();
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  fs.rmSync(process.env.DESIGN_MEDIA_DIR, { recursive: true, force: true });
  process.exit(ok === results.length ? 0 : 1);
})();
