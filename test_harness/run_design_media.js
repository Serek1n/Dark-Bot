// Pictures, GIFs and videos of the design gallery (bot/modules/designMedia.js, bot/modules/cardMotion.js): what a file
// really is, a picture drawn anew as WebP, a GIF and a video made into a GIF by ffmpeg, the limits, a design may hold only
// its author's own files, the cards with a GIF go out as a GIF (the mini-games stay a picture), the decoration, the panel
// theme's background as checked CSS, deleting a used file is refused, the person's data, and the routes.
process.env.DATABASE_PATH = './data/test_design_media.sqlite';
process.env.DESIGN_MEDIA_DIR = './data/test_design_media';
process.env.BOT_OWNER_IDS = '700000000000000001';
process.env.WEB_BASE_URL = 'https://dark.example';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('discordApi.js', { getBotGuildIds: async () => new Set(['800000000000000001']), getUsers: async () => ({}), botApi: {} });
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
fs.rmSync(process.env.DESIGN_MEDIA_DIR, { recursive: true, force: true });

// sample files made by ffmpeg itself: an animated GIF (1.5 s), an MP4 (2 s), a GIF of one frame
const ffmpeg = require('ffmpeg-static');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dark-dm-'));
const make = (name, args) => { const f = path.join(tmp, name); execFileSync(ffmpeg, ['-v', 'error', '-y', ...args, f]); return fs.readFileSync(f); };
const GIF = make('a.gif', ['-t', '1.5', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10']);
const MP4 = make('v.mp4', ['-t', '2', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15', '-pix_fmt', 'yuv420p']);
const ONE = make('one.gif', ['-f', 'lavfi', '-i', 'color=c=red:size=64x64', '-frames:v', '1']);

(async () => {
  const db = require('../db'); await db.init();
  const M = require('../bot/modules/designMedia');
  const motion = require('../bot/modules/cardMotion');
  const D = require('../bot/modules/designs');
  const A = require('../bot/modules/appearance');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const fails = async (f, re) => { try { await f(); } catch (e) { assert(re.test(e.message), e.message); return; } throw new Error('did not fail'); };
  const AUTHOR = '700000000000000002';
  const OTHER = '700000000000000003';
  const { createCanvas } = require('@napi-rs/canvas');
  const png = (() => { const c = createCanvas(400, 200); const x = c.getContext('2d'); x.fillStyle = '#3366ff'; x.fillRect(0, 0, 400, 200); return c.toBuffer('image/png'); })();
  let pic; let anim; let video;

  await test('what a file is: by its first bytes, never by its name; an animated WebP and an unknown file are refused', async () => {
    eq(M.sniff(png), 'png', 'png'); eq(M.sniff(GIF), 'gif', 'gif'); eq(M.sniff(MP4), 'video', 'mp4');
    eq(M.sniff(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, ...Array(20).fill(0)])), 'video', 'webm');
    const awebp = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8X'), Buffer.alloc(10), Buffer.from('ANIM'), Buffer.alloc(20)]);
    eq(M.sniff(awebp), 'awebp', 'animated webp');
    eq(M.sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null, 'svg is not taken');
    await fails(() => M.store(AUTHOR, awebp), /Анимированный WebP/);
    await fails(() => M.store(AUTHOR, Buffer.from('<?php echo 1; ?> just some text here')), /не подходит/);
    await fails(() => M.store(AUTHOR, Buffer.alloc(0)), /Пустой/);
    await fails(() => M.store('nobody', png), /Войдите/);
  });

  await test('a picture is drawn anew as WebP; a GIF and a video become a GIF (ffmpeg); a GIF of one frame is a picture', async () => {
    pic = await M.store(AUTHOR, png);
    assert(M.isLocal(pic.url) && /\.webp$/.test(pic.url), pic.url);
    eq(pic.animated, false, 'still'); eq(pic.width, 400, 'width');
    assert(!pic.url.includes(AUTHOR), 'no id in the address');
    const again = await M.store(AUTHOR, png);
    eq(again.url, pic.url, 'the same file once'); eq(await db.DesignMedia.count({ where: { ownerId: AUTHOR } }), 1, 'one row');
    anim = await M.store(AUTHOR, GIF);
    assert(/\.gif$/.test(anim.url) && anim.animated && anim.frames > 5, JSON.stringify(anim));
    eq(fs.readFileSync(M.fileOf(anim.url)).slice(0, 3).toString(), 'GIF', 'a real gif on disk');
    video = await M.store(AUTHOR, MP4);
    assert(video.animated && video.source === 'video' && video.frames >= 20, JSON.stringify(video));
    const one = await M.store(AUTHOR, ONE);
    assert(!one.animated && /\.webp$/.test(one.url), 'one frame: ' + JSON.stringify(one));
    const u = await M.usage(AUTHOR);
    eq(u.files, 4, 'four files'); assert(u.bytes > 0, 'bytes');
    const dur = motion.gifDuration(fs.readFileSync(M.fileOf(anim.url)));
    assert(dur > 1 && dur < 2, 'duration ' + dur);
  });

  await test('a lively 720p video whose GIF would be over 10 MB is made smaller step by step and fits', async () => {
    const heavy = make('life.mp4', ['-t', '8', '-f', 'lavfi', '-i', 'life=s=640x360:r=25:mold=10:ratio=0.3:death_color=#101030:life_color=#80c0ff,scale=1280:720', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-b:v', '3M']);
    const first = await M.toGif(heavy);
    assert(first.out.length > M.MAX_GIF, 'the plain GIF is too heavy: ' + first.out.length);
    const r = await M.store(AUTHOR, heavy);
    assert(r.animated && r.bytes <= M.MAX_GIF && r.width < 720, JSON.stringify(r));
    await M.remove(AUTHOR, r.url);
  });

  await test('a design may hold only its author\'s own files; the editor keeps them through the form', async () => {
    const data = D.botFromForm({ theme: 'neon', card_bgImageUrl: anim.url, card_decorUrl: pic.url, card_decorOpacity: '60', card_decorKey: '1', welcomeBg: video.url });
    eq(data.card.bgImageUrl, anim.url, 'bg'); eq(data.card.decorUrl, pic.url, 'decor'); eq(data.card.decorOpacity, 60, 'opacity'); eq(data.card.decorKey, true, 'key');
    eq(data.welcomeBg, video.url, 'welcome bg');
    const f = D.botToForm(data);
    eq(f.card_decorUrl, pic.url, 'round trip decor'); eq(f.welcomeBg, video.url, 'round trip welcome');
    eq(D.botFromForm({ card_decorUrl: 'https://evil.example/x.png' }).card.decorUrl, null, 'a decoration is a gallery file only');
    eq(D.mediaOf('bot', data).length, 3, 'three pictures');
    await fails(() => D.submit(OTHER, { kind: 'bot', title: 'Чужие картинки', price: 0, data }), /только свои/);
    const d = await D.submit(AUTHOR, { kind: 'bot', title: 'Живые карточки', price: 0, data });
    eq(D.dataOf(d).card.bgImageUrl, anim.url, 'kept');
    // put on a server: the welcome background comes with it
    const s = { appearance: '{}' };
    D.applyToServer(s, D.dataOf(d));
    const look = A.read(s);
    eq(look.card.bgImageUrl, anim.url, 'server bg'); eq(look.targets.welcome.bgImageUrl, video.url, 'server welcome bg'); eq(look.card.decorUrl, pic.url, 'server decor');
    // «Оформление» saving the cards keeps the decoration unless the form removes it
    A.applyForm(s, { card_radius: 'soft', card_bg: 'image', card_bgImageUrl: anim.url, card_bgDim: '40', card_bgBlur: '0' });
    eq(A.read(s).card.decorUrl, pic.url, 'kept by the dashboard'); eq(A.read(s).card.decorOpacity, 60, 'opacity kept');
    A.applyForm(s, { card_radius: 'soft', card_bg: 'image', card_bgImageUrl: anim.url, card_decorUrl: '' });
    eq(A.read(s).card.decorUrl, null, 'removed by the dashboard');
    eq(A.imageUrl(anim.url), anim.url, 'a gallery file is a picture address'); eq(A.imageUrl('/designs/media/../../etc/passwd'), null, 'nothing else local');
  });

  await test('Dark\'s designs: their pictures come from assets/designs once, without an owner; anyone may reuse them', async () => {
    await fails(() => M.importAsset('../secret.gif'), /bad asset/);
    const url = await M.importAsset('frost.webp'); const again = await M.importAsset('frost.webp');
    eq(again, url, 'one address'); assert(M.isLocal(url), 'a gallery file');
    eq(await db.DesignMedia.count({ where: { hash: M.hashOf(url) } }), 1, 'one row');
    assert(await M.isDark(url), 'Dark\'s'); assert(!(await M.isDark(pic.url)), 'a person\'s file is not');
    const gif = await M.importAsset('snow.gif'); assert(M.isAnimated(gif), 'animated');
    const data = D.botFromForm({ theme: 'frost', card_bgImageUrl: url, card_decorUrl: gif, card_decorKey: '1' });
    const d = await D.submit(OTHER, { kind: 'bot', title: 'Мой снегопад', price: 0, data });
    eq(D.dataOf(d).card.decorUrl, gif, 'reused in a person\'s design');
    await D.ensureOfficial();
    const snow = await db.Design.findOne({ where: { slug: 'dark-snowfall' } });
    eq(D.dataOf(snow).card.bgImageUrl, url, 'the official design holds the same file');
    for (const s of ['dark-aurora', 'dark-synthwave', 'dark-cosmos', 'dark-campfire', 'dark-panel-cosmos', 'dark-panel-aurora', 'dark-panel-dusk']) {
      const r = await db.Design.findOne({ where: { slug: s } }); assert(r, s);
      for (const u of D.mediaOf(r.kind, D.dataOf(r))) assert(await M.isDark(u), s + ' ' + u);
      assert(D.mediaOf(r.kind, D.dataOf(r)).length > 0, s + ' has pictures');
    }
  });

  await test('cards: a GIF background or decoration makes a GIF (rounded, at 1×) — every card: /profile, level, welcome, /top, mini-games, duels', async () => {
    const look = A.read({ appearance: JSON.stringify({ theme: 'neon', cardStyle: { bgImageUrl: anim.url, bgDim: 30, bgBlur: 2 } }) });
    const C = A.palette(look);
    const welcome = await require('../bot/modules/welcomeCard').renderWelcomeCard({ username: 'Тест', serverName: 'Сервер', memberCount: 5, format: 'wide', colors: C });
    assert(motion.isGif(welcome), 'welcome is a gif'); eq(motion.fileName(welcome, 'welcome'), 'welcome.gif', 'name');
    eq(welcome.readUInt16LE(6), motion.MAX_WIDTH, 'at most MAX_WIDTH wide');
    const embeds = motion.retarget([{ image: { url: 'attachment://welcome.png' } }], 'welcome', welcome);
    eq(embeds[0].image.url, 'attachment://welcome.gif', 'the embed follows');
    const level = await require('../bot/modules/lookCards').renderLevelUpCard({ username: 'A', level: 2, oldLevel: 1, colors: A.palette(look) });
    assert(motion.isGif(level), 'level-up is a gif');
    const game = await require('../bot/modules/lookCards').renderGameCard({ game: 'dice', values: [3], sides: 6, colors: A.palette(look) }).catch((e) => e);
    assert(motion.isGif(game), 'a mini-game is a gif too: ' + (game && game.message)); eq(motion.fileName(game, 'game'), 'game.gif', 'game name');
    const duel = await require('../bot/modules/lookCards').renderDuelCard({ game: 'rps', a: { name: 'A', value: 'rock' }, b: { name: 'B', value: 'paper' }, winner: 'b', colors: A.palette(look) });
    assert(motion.isGif(duel), 'a duel is a gif');
    const rows = Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, name: 'U' + i, avatarURL: null, level: 9 - i, xp: 900 - i * 50 }));
    const top = await require('../bot/modules/rankCard').renderLeaderboard({ heading: 'Таблица лидеров', title: 'S', rows, page: 1, pages: 1, colors: A.palette(look) });
    assert(motion.isGif(top), '/top is a gif'); assert(top.length <= motion.MAX_BYTES, 'within the limit');
    const decorLook = A.read({ appearance: JSON.stringify({ theme: 'dark', cardStyle: { decorUrl: pic.url, decorOpacity: 50 } }) });
    const still = await require('../bot/modules/welcomeCard').renderWelcomeCard({ username: 'A', serverName: 'S', colors: A.palette(decorLook) });
    assert(!motion.isGif(still) && still.slice(1, 4).toString() === 'PNG', 'a still decoration: png');
    const animDecor = A.read({ appearance: JSON.stringify({ theme: 'dark', cardStyle: { decorUrl: anim.url, decorKey: true } }) });
    const g2 = await require('../bot/modules/welcomeCard').renderWelcomeCard({ username: 'A', serverName: 'S', format: 'compact', colors: A.palette(animDecor) });
    assert(motion.isGif(g2), 'an animated decoration: gif');
    // a background file that is gone: the plain card, no error
    const gone = A.read({ appearance: JSON.stringify({ theme: 'dark', cardStyle: { bgImageUrl: '/designs/media/0123456789abcdef0123.gif' } }) });
    const g3 = await require('../bot/modules/welcomeCard').renderWelcomeCard({ username: 'A', serverName: 'S', colors: A.palette(gone) });
    eq(g3.slice(1, 4).toString(), 'PNG', 'gone file: png');
  });

  await test('a panel theme: page background, top bar, glass — gallery files only, the CSS built from checked values', async () => {
    const base = { ...D.PANEL_DEFAULT };
    let r = D.cleanPanel({ ...base, media: { bg: 'https://evil.example/a.gif', top: 'x");} body{display:none} a{b:url("' } });
    assert(r.errors.media_bg && r.errors.media_top, 'outside addresses refused: ' + JSON.stringify(r.errors));
    r = D.cleanPanel({ ...base, media: { bg: anim.url, dim: '300', blur: '-4', glass: '35', top: pic.url, topDim: '50' } });
    eq(Object.keys(r.errors).length, 0, 'fine');
    eq(r.data.media.dim, 90, 'dim clamped'); eq(r.data.media.blur, 0, 'blur clamped'); eq(r.data.media.glass, 35, 'glass');
    const css = D.panelCss(r.data);
    assert(css.includes(`url("${anim.url}")`) && css.includes(`url("${pic.url}")`), 'both pictures');
    assert(/body::before\{content:"";position:fixed/.test(css) && /\.card\{background-color:color-mix/.test(css), 'background and glass');
    const urls = css.match(/url\("[^"]*"\)/g);
    assert(urls.every((u) => /^url\("\/designs\/media\/[a-f0-9]{20}\.(webp|gif)"\)$/.test(u)), 'only gallery addresses: ' + urls.join(' '));
    const f = D.panelToForm(r.data);
    eq(f.media_bg, anim.url, 'form'); eq(D.cleanPanel(D.panelFromForm(f)).data.media.glass, 35, 'round trip');
    eq(D.cleanPanel(base).data.media, undefined, 'no pictures — nothing added');
  });

  await test('deleting: a used file is refused, an unused one goes with its file; erasing the person\'s data keeps the used ones ownerless', async () => {
    await fails(() => M.remove(AUTHOR, anim.url), /используется/);
    await fails(() => M.remove(OTHER, pic.url), /не найден/);
    const extra = await M.store(OTHER, png); // the same picture by another person: one file, two rows
    eq(extra.url, pic.url, 'shared file');
    const one = (await M.list(AUTHOR)).find((x) => !x.animated && x.url !== pic.url);
    await M.remove(AUTHOR, one.url);
    assert(!fs.existsSync(M.fileOf(one.url)), 'unused file deleted');
    const res = await M.eraseOwner(AUTHOR);
    assert(res.kept >= 2, 'used ones kept: ' + JSON.stringify(res));
    assert(fs.existsSync(M.fileOf(anim.url)) && fs.existsSync(M.fileOf(pic.url)), 'files of the design stay');
    eq(await db.DesignMedia.count({ where: { ownerId: AUTHOR } }), 0, 'no rows of the person');
    eq(await db.DesignMedia.count({ where: { hash: M.hashOf(anim.url), ownerId: null } }), 1, 'one ownerless row');
  });

  await test('routes: upload, the file itself, «Мои файлы», delete; a guest can\'t upload', async () => {
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    let who = null;
    app.use((q, r, nx) => { if (who) { q.user = { id: who, username: 'u', guilds: [] }; r.locals.user = q.user; } q.isAuthenticated = () => Boolean(who); r.locals.guilds = []; nx(); });
    app.use('/designs', require('../web/routes/designs'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    const up = (buf) => fetch(base + '/designs/media', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/octet-stream' }, body: buf });
    try {
      let r = await up(png);
      assert(r.status === 302 || r.status === 401 || r.status === 403, 'guest: ' + r.status);
      who = OTHER;
      r = await up(GIF); const j = await r.json();
      eq(r.status, 200, 'uploaded ' + JSON.stringify(j)); assert(j.animated && M.isLocal(j.url), 'gif');
      r = await up(Buffer.from('not a picture at all, sorry'));
      eq(r.status, 400, 'refused'); assert(/не подходит/.test((await r.json()).error), 'message');
      r = await fetch(base + j.url);
      eq(r.status, 200, 'served'); eq(r.headers.get('content-type'), 'image/gif', 'type'); assert(/immutable/.test(r.headers.get('cache-control')), 'cached');
      eq(r.headers.get('x-content-type-options'), 'nosniff', 'nosniff');
      eq((await fetch(base + '/designs/media/zzzz.gif')).status, 404, 'a strange name');
      const list = await (await fetch(base + '/designs/media')).json();
      assert(list.files.some((f) => f.url === j.url) && list.max.files === M.MAX_FILES, 'listed');
      const html = await (await fetch(base + '/designs/mine')).text();
      assert(/Мои файлы/.test(html) && html.includes(j.url), 'the page lists the files');
      const editor = await (await fetch(base + '/designs/new?kind=panel')).text();
      assert(/data-media-field/.test(editor) && /name="media_bg"/.test(editor) && /data-live-bg/.test(editor), 'the panel editor has pictures');
      const botEditor = await (await fetch(base + '/designs/new?kind=bot')).text();
      assert(/name="card_decorUrl"/.test(botEditor) && /name="welcomeBg"/.test(botEditor) && /name="card_decorOpacity"/.test(botEditor), 'the bot editor has pictures');
      const del = (url) => fetch(base + '/designs/media/delete', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ url }) });
      r = await del(j.url); // the same GIF as in the design «Живые карточки»: one file, used
      assert(/err=/.test(r.headers.get('location')), 'used: ' + r.headers.get('location'));
      const c = createCanvas(64, 64); c.getContext('2d').fillStyle = '#ff8800'; c.getContext('2d').fillRect(0, 0, 64, 64);
      const own = await (await up(c.toBuffer('image/png'))).json();
      r = await del(own.url);
      assert(/done=fileoff/.test(r.headers.get('location')), 'deleted: ' + r.headers.get('location'));
      assert(!fs.existsSync(M.fileOf(own.url)), 'file gone');
      r = await fetch(`${base}/designs/draft/welcome.png?theme=dark&card_bgImageUrl=${encodeURIComponent(anim.url)}`);
      eq(r.status, 200, 'draft'); eq(r.headers.get('content-type'), 'image/gif', 'an animated draft is a gif');
    } finally { srv.close(); }
  });

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : '\n   ' + r.e}`);
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok}/${results.length} passed`);
  await db.sequelize.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!process.env.KEEP_DB) {
    ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
    fs.rmSync(process.env.DESIGN_MEDIA_DIR, { recursive: true, force: true });
  }
  process.exit(ok === results.length ? 0 : 1);
})();
