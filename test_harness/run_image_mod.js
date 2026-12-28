// «Автомодерация» → «Картинки (ИИ)» (bot/modules/imageMod.js): what the models are given, the verdict by sensitivity and
// category, the exceptions, the cache, the limits and the errors — with the models and Discord's CDN replaced.
process.env.DATABASE_PATH = './data/test_image_mod.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000031';
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = q.user || { id: '100000000000000009', username: 'admin' }; q.access = q.access || { full: true, scopes: new Set(), reason: 'owner' }; n(); } });
stub('discordApi.js', {
  getBotGuildIds: async () => new Set([G]), getBotGuilds: async () => new Map(), getUsers: async () => ({}),
  getGuildChannels: async () => [{ id: '800000000000000031', name: 'общий', type: 0 }], getGuildRoles: async () => [],
  getGuild: async (id) => ({ id, name: 'T', icon: null }), botApi: { get: async () => ({ data: [] }) }
});
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const axios = require('axios');
  const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
  // Use the shipped Cyrillic fonts so synthetic pictures and OCR masks do not depend on runner system fonts.
  const fontsDir = path.join(__dirname, '..', 'bot', 'assets', 'fonts');
  assert(GlobalFonts.registerFromPath(path.join(fontsDir, 'DejaVuSans.ttf'), 'ImageModTestSans'), 'register test fixture font');
  assert(GlobalFonts.registerFromPath(path.join(fontsDir, 'DejaVuSans-Bold.ttf'), 'ImageModTestSansBold'), 'register bold test fixture font');
  const png = (color, w = 900, h = 600) => { const c = createCanvas(w, h); const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h); return c.toBuffer('image/png'); };
  const PICS = { red: png('#ff0000'), blue: png('#0000ff', 300, 300), green: png('#00ff00', 40, 40) };
  // moving pictures: a harmless first second, then gore (blue) — made by ffmpeg, as Discord's would be
  const clipOf = (fmt) => {
    const out = path.join('data', `test_image_mod_anim.${fmt}`);
    const enc = fmt === 'gif' ? [] : ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];
    require('child_process').execFileSync(require('ffmpeg-static'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x00ff00:s=200x200:d=1:r=10', '-f', 'lavfi', '-i', 'color=c=0x0000ff:s=200x200:d=1:r=10', '-filter_complex', fmt === 'gif' ? '[0][1]concat=n=2:v=1:a=0,split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none' : '[0][1]concat=n=2:v=1:a=0', ...enc, out]);
    const b = fs.readFileSync(out); fs.rmSync(out, { force: true }); return b;
  };
  PICS.anim = clipOf('gif'); PICS.vid = clipOf('mp4');
  // the models answer by the picture's colour: red is 18+ (NSFWJS), blue is gore (CLIP), green is fine
  const sent = []; const downloaded = []; const looks = []; let modelError = null;
  axios.get = async (url) => { downloaded.push(url); const name = /\/(\w+)\.(?:png|gif|mp4)/.exec(url)[1]; if (!PICS[name]) throw Object.assign(new Error('404'), { response: { status: 404 } }); return { data: PICS[name] }; };
  axios.post = async (url) => { sent.push(url); throw new Error('nothing is sent anywhere'); };
  const labels = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'bot', 'assets', 'clip-labels.json'), 'utf8'));
  const colourOfRgb = (rgb) => { const [r, g, b] = [rgb[0], rgb[1], rgb[2]]; return r > 200 && g < 80 ? 'red' : b > 200 && r < 80 ? 'blue' : 'green'; };
  const nsfwModel = async (job) => {
    if (modelError) throw modelError;
    looks.push('nsfw');
    return colourOfRgb(job.rgb) === 'red' ? { Porn: 0.92, Neutral: 0.08 } : { Neutral: 0.97, Porn: 0.01 };
  };
  // CLIP's input is normalised: blue is high in the third channel, low in the first
  // (the middle pixel: at the edges a picture blends a little with the white under it when it is made bigger)
  const clipModel = async (px) => { looks.push('clip'); const n = 224 * 224; const c = 112 * 224 + 112; const blue = px[2 * n + c] > 1.5 && px[c] < 0; return blue ? labels.vectors.gore[1] : labels.vectors.neutral[0]; };
  // a «downloaded» CLIP model (the right size; it is never loaded, the embedding is replaced)
  const clipDir = path.join('data', 'test_clip_models');
  const fakeModel = (ready, { vit = true } = {}) => {
    fs.rmSync(clipDir, { recursive: true, force: true }); fs.mkdirSync(clipDir, { recursive: true });
    const put = (M) => { const fd = fs.openSync(path.join(clipDir, M.file), 'w'); fs.ftruncateSync(fd, M.bytes); fs.closeSync(fd); };
    if (ready) put(require('../bot/modules/imageClip').MODEL);
    if (vit) put(require('../bot/modules/imageVit').MODEL);
  };
  // the ViT, the second opinion on 18+: agrees on red
  const vitModel = async (view) => {
    looks.push('vit'); assert.strictEqual(view.rgb.length, 384 * 384 * 3);
    let red = 0; for (let i = 0; i < view.rgb.length; i += 3) if (view.rgb[i] > 200 && view.rgb[i + 1] < 80) red++;
    return red / (384 * 384) > 0.2 ? 0.9 : 0.05;
  };
  process.env.IMAGE_MOD_MODELS_DIR = clipDir; fakeModel(true);
  const imageMod = require('../bot/modules/imageMod');
  const automod = require('../bot/modules/automod');
  const mc = require('../bot/utils/moduleConfig');
  const imageClip = require('../bot/modules/imageClip');
  const realNsfw = imageMod._test.setLocalClassifier(nsfwModel);
  const realClip = imageClip._test.setEmbed(clipModel);
  const imageVit = require('../bot/modules/imageVit');
  const realVit = imageVit._test.setLook(vitModel);

  // a message with pictures; what happened to it is recorded
  let n = 0;
  const message = (pics, extra = {}) => {
    const log = { deleted: false, notices: [] };
    const attachments = new Map(pics.map((p, i) => [String(i), { name: `${p}.png`, contentType: 'image/png', size: 1000, url: `https://cdn.discordapp.com/attachments/1/2/${p}.png`, proxyURL: `https://media.discordapp.net/attachments/1/2/${p}.png` }]));
    const m = {
      id: String(++n), content: '', guildId: G, channelId: 'C1', attachments, embeds: [], author: { id: 'U' + n, bot: false },
      member: { permissions: { has: () => false }, roles: { cache: new Map() } },
      guild: { id: G, members: { fetch: async () => null }, channels: { cache: new Map() } }, client: { user: { id: 'BOT' } },
      channel: { nsfw: false, send: async (t) => { log.notices.push(t); return { delete: async () => {} }; } },
      delete: async () => { log.deleted = true; }, ...extra
    };
    m.fetch ||= async () => m;
    return { m, log };
  };
  const settingsWith = (cfg, extra = {}) => { const s = { automodEnabled: true, automodAction: 'delete', automodMuteMinutes: 10, automodRules: '{}', ...extra }; mc.write(s, 'images', { enabled: true, qr: false, ...cfg }) /* QR codes: run_image_qr.js */; return s; };

  await test('image API uses its own key, sends only JPEG attachments from the opted-in channel, and falls back at its limit', async () => {
    process.env.DATA_KEY = 'test-image-moderation-key';
    const external = require('../bot/modules/imageModerationProvider');
    const records = require('../bot/utils/records');
    const learning = require('../bot/modules/imageLearn');
    const channel = '800000000000000031';
    const channels = [{ type: 0, id: channel }];
    const key = { provider: 'openai', model: 'test-vision', secret: 'example-image-key', limit: '3', channel };
    const fetch = global.fetch;
    const requests = [];
    global.fetch = async (url, opts) => {
      requests.push({ url, opts, body: JSON.parse(opts.body) });
      if (url.startsWith('https://api.anthropic.com/')) return Response.json({ content: [{ type: 'text', text: '{"sexual":0.05}' }] });
      return Response.json({ choices: [{ message: { content: '{"sexual":0.61}' } }] });
    };
    const settings = settingsWith({ violence: false, selfHarm: false });
    try {
      await assert.rejects(external.configure(G, key, channels), RangeError);
      await assert.rejects(external.configure(G, { ...key, consent: 'on', provider: 'deepseek' }, channels), RangeError);
      await external.configure(G, { ...key, consent: 'on' }, channels);
      assert(!JSON.stringify(await records.get(G, 'provider', 'imageModeration')).includes(key.secret));
      await imageMod.scan(message(['green']).m, settings);
      await imageMod.scan(message(['green'], { channelId: channel, channel: { nsfw: true } }).m, settings);
      const recentPreview = message([], { channelId: channel, embeds: [{ image: { proxyURL: 'https://media.discordapp.net/green.png' } }] });
      await imageMod.scan(recentPreview.m, settingsWith({ links: true, violence: false, selfHarm: false }));
      await imageMod.scan(message(['green'], { channelId: channel }).m, { ...settings, automodIgnoredChannels: JSON.stringify([channel]) });
      assert.strictEqual(requests.length, 0, 'outside scope, age-restricted, preview and ignored channel stay local');

      const rejected = message(['green'], { channelId: channel, content: 'Do not send this message text' });
      const result = await imageMod.scan(rejected.m, settings);
      assert.strictEqual(result?.key, 'sexual');
      assert.strictEqual(result?.score, 0.61);
      assert(result.external);
      assert(rejected.log.deleted, 'enforced the image rule');
      const event = await db.ImageModEvent.findOne({ where: { guildId: G, category: 'sexual' } });
      assert(event && event.threshold === 0.6 && event.score === result.score, 'the API decision goes into moderator feedback');
      assert.strictEqual(requests[0].opts.headers.Authorization, 'Bearer ' + key.secret);
      const data = requests[0].body.messages[1].content[1].image_url.url;
      assert(data.startsWith('data:image/jpeg;base64,'));
      assert(!requests[0].opts.body.includes(rejected.m.content));
      assert(!requests[0].opts.body.includes('discordapp'));
      assert.strictEqual(requests[0].opts.redirect, 'error');

      const changed = message(['green'], { channelId: channel });
      changed.m.fetch = async () => ({ ...changed.m, attachments: new Map() });
      assert.strictEqual(await imageMod.scan(changed.m, settings), null);
      assert.strictEqual(changed.log.deleted, false, 'removed attachments cannot trigger a late deletion');

      await learning.adjust(G, 'sexual', 'bad');
      const calibrated = message(['red'], { channelId: channel });
      assert.strictEqual(await imageMod.scan(calibrated.m, settings), null, 'feedback raises the API threshold above 0.61');
      assert.strictEqual(calibrated.log.deleted, false);

      const fallback = message(['red'], { channelId: channel });
      assert.strictEqual((await imageMod.scan(fallback.m, settings))?.key, 'sexual');
      assert(fallback.log.deleted, 'the local classifier still works after the limit');
      assert.strictEqual(requests.length, 3);

      await external.configure(G, { ...key, provider: 'anthropic', consent: 'on', limit: '4' }, channels);
      assert.strictEqual(await imageMod.scan(message(['red'], { channelId: channel }).m, settings), null, 'a successful negative classification is used');
      const request = requests[3];
      assert.strictEqual(request.opts.headers['x-api-key'], key.secret);
      assert.strictEqual(request.body.messages[0].content[1].source.media_type, 'image/jpeg');
    } finally {
      global.fetch = fetch;
      await external.configure(G, { remove: 'yes' }, []);
      await learning.reset(G);
      await db.ImageModEvent.destroy({ where: { guildId: G } });
    }
  });

  await test('the verdict: each category by the sensitivity; 18+ allowed in an age-restricted channel; switched-off categories ignored', async () => {
    const cfg = mc.read({}, 'images');
    assert.strictEqual(cfg.enabled, false, 'off by default'); assert.strictEqual(cfg.level, 'normal');
    const on = { ...cfg, enabled: true };
    assert.strictEqual(imageMod.verdict(on, { sexual: 0.92 }).key, 'sexual');
    assert.strictEqual(imageMod.verdict(on, { sexual: 0.5 }), null, 'normal: 0.6');
    assert.strictEqual(imageMod.verdict({ ...on, level: 'strict' }, { sexual: 0.5 }).key, 'sexual', 'strict: 0.35');
    assert.strictEqual(imageMod.verdict({ ...on, level: 'soft' }, { sexual: 0.8 }), null, 'soft: 0.85');
    assert.strictEqual(imageMod.verdict(on, { sexual: 0.95 }, { nsfwChannel: true }), null, '18+ channel');
    assert.strictEqual(imageMod.verdict({ ...on, allowNsfwChannels: false }, { sexual: 0.95 }, { nsfwChannel: true }).key, 'sexual');
    const all = { ...on, violence: true, selfHarm: true };
    assert.strictEqual(imageMod.verdict(all, { violence: 0.95 }, { nsfwChannel: true }).key, 'violence', 'gore is checked everywhere');
    assert.strictEqual(imageMod.verdict(all, { selfHarm: 0.95 }).key, 'selfHarm');
    assert.strictEqual(imageMod.verdict(all, { violence: 0.3, selfHarm: 0.3 }), null, 'CLIP\'s own steps: 0.3 is an ordinary picture');
    assert.strictEqual(imageMod.verdict({ ...on, sexual: false }, { sexual: 0.99 }), null);
    assert.strictEqual(imageMod.verdict({ ...on, violence: false }, { violence: 0.99 }), null, 'gore switched off');
    assert.strictEqual(imageMod.verdict(all, { sexual: 0.7, violence: 0.99 }).key, 'violence', 'the worst one');
  });

  await test('a bad picture: looked at on the bot\'s server, the message removed through automod with the reason', async () => {
    const { m, log } = message(['red']);
    const v = await imageMod.scan(m, settingsWith({ violence: false, selfHarm: false }));
    assert.strictEqual(v?.key, 'sexual', JSON.stringify(v));
    assert(log.deleted, 'deleted'); assert(/картинка 18\+ \(ИИ, 92%\)/.test(log.notices[0]), log.notices[0]);
    assert.strictEqual(sent.length, 0, 'nothing is sent anywhere');
    assert(downloaded.at(-1).startsWith('https://media.discordapp.net/'), 'from Discord\'s CDN');
    assert(!looks.includes('clip'), 'CLIP is not started for 18+ alone');
    const cases = await db.ModLog.findAll({ where: { guildId: G, action: 'automod' } });
    assert(cases.some((c) => /картинка 18\+/.test(c.reason)), 'a case in the log');
  });

  await test('a fine picture stays; the same picture is checked once (cache by its bytes)', async () => {
    const { m, log } = message(['green']);
    assert.strictEqual(await imageMod.scan(m, settingsWith({})), null); assert(!log.deleted);
    const before = looks.length;
    const { m: m2 } = message(['green']);
    await imageMod.scan(m2, settingsWith({}));
    assert.strictEqual(looks.length, before, 'the second time from the cache');
  });

  await test('exceptions: moderators, ignored channels and roles, the rule\'s own channels; off or no automod — nothing is looked at', async () => {
    const before = looks.length;
    const cases = [
      [message(['blue'], { member: { permissions: { has: (p) => p === 'ManageMessages' }, roles: { cache: new Map() } } }).m, settingsWith({})],
      [message(['blue'], { channelId: 'SKIP' }).m, settingsWith({}, { automodIgnoredChannels: '["SKIP"]' })],
      [message(['blue']).m, settingsWith({}, { automodRules: JSON.stringify({ images: { ch: ['C1'] } }) })],
      [message(['blue']).m, settingsWith({ enabled: false })],
      [message(['blue']).m, settingsWith({}, { automodEnabled: false })],
      [message(['blue'], { author: { id: 'B', bot: true } }).m, settingsWith({})]
    ];
    const external = require('../bot/modules/imageModerationProvider');
    const enabledIn = external.enabledIn;
    let queries = 0;
    external.enabledIn = async (...args) => { queries++; return enabledIn(...args); };
    try {
      for (const [m, s] of cases) assert.strictEqual(await imageMod.scan(m, s), null);
      assert.strictEqual(queries, 0, 'excluded messages skip the provider lookup');
    } finally { external.enabledIn = enabledIn; }
    assert.strictEqual(looks.length, before, 'nothing was looked at');
    assert.strictEqual(downloaded.filter((u) => /blue/.test(u)).length, 0, 'nothing was even downloaded');
  });

  await test('the rule\'s own punishment applies (a mute for pictures while the common one is delete)', async () => {
    const mod = require('../bot/modules/moderation'); const real = mod.muteMember; const muted = [];
    mod.muteMember = async (g, mem, ms) => { muted.push(ms); };
    try {
      const { m } = message(['blue']); m.member.id = m.author.id;
      const v = await imageMod.scan(m, settingsWith({ violence: true }, { automodRules: JSON.stringify({ images: { action: 'mute', mute: 60 } }) }));
      assert.strictEqual(v.key, 'violence'); assert.deepStrictEqual(muted, [60 * 60000]);
    } finally { mod.muteMember = real; }
  });

  await test('a GIF whose first frame is harmless and a video: the frames over the whole clip are looked at', async () => {
    const s = settingsWith({ sexual: false, violence: true });
    const { m, log } = message(['anim']);
    const v = await imageMod.scan(m, s);
    assert.strictEqual(v?.key, 'violence', 'the later frames of the GIF: ' + JSON.stringify(v));
    assert(log.deleted && /кадр \d/.test(log.notices[0]), 'the frame is named: ' + log.notices[0]);
    const vid = { name: 'vid.mp4', contentType: 'video/mp4', size: PICS.vid.length, url: 'https://cdn.discordapp.com/attachments/1/2/vid.mp4' };
    const { m: m2, log: log2 } = message([], { attachments: new Map([['0', vid]]) });
    const v2 = await imageMod.scan(m2, s);
    assert.strictEqual(v2?.key, 'violence', 'a video file: ' + JSON.stringify(v2));
    assert(log2.deleted && /кадр \d+ \(\d/.test(log2.notices[0]), 'the frame and its second: ' + log2.notices[0]);
    // a still GIF is one picture, as before
    const still = png('#00ff00', 50, 50);
    assert.strictEqual((await require('../bot/modules/imageFrames').framesOf(still)).length, 1);
    assert.deepStrictEqual(await require('../bot/modules/imageFrames').framesOf(Buffer.from('not a picture at all')), []);
    assert.strictEqual(require('../bot/modules/imageFrames').durationIn('  Duration: 00:01:02.50, start: 0'), 62.5);
  });

  await test('only pictures from Discord\'s CDN, every file of a message; link previews only with «links»', async () => {
    const att = (name, url, type = 'image/png') => [name, { name, contentType: type, size: 10, url, proxyURL: url }];
    const m = { attachments: new Map([att('a.png', 'https://evil.example/a.png'), att('b.txt', 'https://cdn.discordapp.com/b.txt', 'text/plain'), att('c.png', 'http://cdn.discordapp.com/c.png'), ...['1', '2', '3', '4', '5'].map((i) => att(`${i}.png`, `https://cdn.discordapp.com/${i}.png`))]), embeds: [{ image: { proxyURL: 'https://images-ext-1.discordapp.net/x.png' }, thumbnail: { proxyURL: 'https://other.host/y.png' } }] };
    assert.deepStrictEqual(imageMod.picturesOf(m).map((p) => p.url), ['1', '2', '3', '4', '5'].map((i) => `https://cdn.discordapp.com/${i}.png`), 'the fifth file too (Discord allows 10)');
    assert.deepStrictEqual(imageMod.picturesOf(m, { attachments: false, embeds: true }).map((p) => p.url), ['https://images-ext-1.discordapp.net/x.png']);
    const stickers = new Map([['s1', { id: '1', format: 1, url: 'https://media.discordapp.net/stickers/1.png' }], ['s2', { id: '2', format: 3, url: 'https://media.discordapp.net/stickers/2.json' }]]);
    assert.deepStrictEqual(imageMod.picturesOf({ stickers, attachments: new Map(), embeds: [] }).map((p) => [p.url, Boolean(p.preview)]), [['https://media.discordapp.net/stickers/1.png', false]], 'a server sticker is checked like a file; a Lottie one is not a picture');
    assert.strictEqual(imageMod.picturesOf({ attachments: new Map([att('big.png', 'https://cdn.discordapp.com/big.png')].map(([k, v]) => [k, { ...v, size: 50 * 1024 * 1024 }])), embeds: [] }).length, 0, 'over 10 MB');

    const ten = { attachments: new Map(Array.from({ length: 10 }, (_, i) => att(`${i}.png`, `https://cdn.discordapp.com/${i}.png`))), embeds: [] };
    assert.strictEqual(imageMod.picturesOf(ten).length, 10, 'all ten files of a message');
  });

  await test('videos, GIF links, emoji of other servers and big photos at a smaller size', async () => {
    const att = (name, extra) => [name, { name, size: 10, ...extra }];
    const m = {
      content: 'смотри <:own:111111111111111111> <a:dance:222222222222222222> <:xx:333333333333333333>',
      guild: { emojis: { cache: new Map([['111111111111111111', {}]]) } },
      attachments: new Map([
        att('clip.mp4', { contentType: 'video/mp4', url: 'https://cdn.discordapp.com/clip.mp4', proxyURL: 'https://media.discordapp.net/clip.mp4' }),
        att('huge.mp4', { contentType: 'video/mp4', url: 'https://cdn.discordapp.com/huge.mp4', size: 600 * 1024 * 1024 }),
        att('photo.jpg', { contentType: 'image/jpeg', width: 4000, height: 3000, url: 'https://cdn.discordapp.com/photo.jpg?ex=1&hm=2', proxyURL: 'https://media.discordapp.net/photo.jpg?ex=1&hm=2' }),
        att('anim.gif', { contentType: 'image/gif', width: 4000, height: 3000, url: 'https://cdn.discordapp.com/anim.gif', proxyURL: 'https://media.discordapp.net/anim.gif' })
      ]),
      embeds: [{ thumbnail: { proxyURL: 'https://images-ext-1.discordapp.net/tenor.png' }, video: { proxyURL: 'https://images-ext-1.discordapp.net/tenor.mp4' } }]
    };
    const all = imageMod.picturesOf(m, { attachments: true, embeds: true, videos: true, emoji: true });
    const by = (u) => all.find((p) => p.url.startsWith(u));
    assert(by('https://cdn.discordapp.com/clip.mp4')?.video, 'a video file: its original, as a video');
    assert(!by('https://cdn.discordapp.com/huge.mp4'), 'a video over IMAGE_MOD_VIDEO_MB is not downloaded');
    const photo = by('https://media.discordapp.net/photo.jpg');
    assert(/[?&]width=1600&height=1200/.test(photo.url) && /ex=1/.test(photo.url), 'a big photo is asked at 1600 px, its signature kept: ' + photo.url);
    assert.strictEqual(photo.full, 'https://media.discordapp.net/photo.jpg?ex=1&hm=2', 'the original if the smaller copy fails');
    assert(!/width=/.test(by('https://media.discordapp.net/anim.gif').url), 'a GIF is never asked smaller: the proxy would stop it moving');
    assert.deepStrictEqual(all.filter((p) => p.emoji).map((p) => p.url), ['https://cdn.discordapp.com/emojis/222222222222222222.gif?size=128', 'https://cdn.discordapp.com/emojis/333333333333333333.png?size=128'], 'the server\'s own emoji are not checked');
    assert(by('https://images-ext-1.discordapp.net/tenor.mp4')?.video, 'a GIF link is checked as the short video it is');
    const plain = imageMod.picturesOf(m, { attachments: true, embeds: true });
    assert(!plain.some((p) => p.video || p.emoji), '«Ban picture» and «Allow picture» take pictures only');
  });

  await test('errors: the picture is let through, the panel shows why; a working check clears it', async () => {
    imageMod._test.cache.clear();
    modelError = Object.assign(new Error('out of memory'), { code: 'ELOCAL' });
    const { m, log } = message(['red']);
    assert.strictEqual(await imageMod.scan(m, settingsWith({})), null); assert(!log.deleted, 'let through');
    assert(/встроенная нейросеть: out of memory/.test(imageMod.status().lastError), imageMod.status().lastError);
    modelError = null;
    await imageMod.scan(message(['red']).m, settingsWith({}));
    assert.strictEqual(imageMod.status().lastError, null, 'a working check clears it');
  });

  await test('limits: pictures an hour per server; a full queue lets pictures through', async () => {
    process.env.IMAGE_MOD_PER_HOUR = '2'; imageMod._test.hourly.clear();
    try {
      assert(imageMod._test.takeQuota('Q') && imageMod._test.takeQuota('Q') && !imageMod._test.takeQuota('Q'));
      assert(imageMod._test.takeQuota('Q2'), 'per server');
      assert(imageMod._test.takeQuota('Q', Date.now() + 3600_001), 'a new hour');
    } finally { delete process.env.IMAGE_MOD_PER_HOUR; imageMod._test.hourly.clear(); }
    process.env.IMAGE_MOD_QUEUE = '1'; imageMod._test.cache.clear();
    let release; const gate = new Promise((r) => { release = r; }); let calls = 0;
    imageMod._test.setLocalClassifier(async (job) => { calls++; await gate; return nsfwModel(job); });
    try {
      const dropped = imageMod.status().dropped;
      const runs = ['red', 'blue', 'green'].map((c) => imageMod.scan(message([c]).m, settingsWith({})));
      await new Promise((r) => setTimeout(r, 200));
      assert.strictEqual(calls, 1, 'one at a time (its first view)');
      release(); await Promise.all(runs);
      assert.strictEqual(imageMod.status().dropped, dropped + 1, 'the third did not fit the queue');
    } finally { imageMod._test.setLocalClassifier(nsfwModel); delete process.env.IMAGE_MOD_QUEUE; }
  });

  await test('pictures let through by a limit: the moderators are told in the log, once an hour a server', async () => {
    const serverLog = require('../bot/modules/serverLog'); const real = serverLog.sendLog; const logged = [];
    serverLog.sendLog = async (gid, key, e) => { logged.push([gid, key, e.data.title, e.data.description]); };
    imageMod._test.told.clear();
    try {
      const t = Date.now();
      assert.strictEqual(imageMod._test.overloaded('G1', 'quota', t), true);
      assert.strictEqual(imageMod._test.overloaded('G1', 'queue', t + 60_000), false, 'not again within the hour');
      assert.strictEqual(imageMod._test.overloaded('G2', 'queue', t), true, 'per server');
      assert.strictEqual(imageMod._test.overloaded('G1', 'queue', t + 3600_001), true, 'a new hour');
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(logged.length, 3);
      assert(logged.every(([, key, title]) => key === 'server' && /часть не проверена/.test(title)), JSON.stringify(logged));
      assert(/больше 300 картинок/.test(logged[0][3]) && /рейд картинками/.test(logged[1][3]), JSON.stringify(logged));
      // a real limit: the third picture of the hour is let through, and the log says so
      process.env.IMAGE_MOD_PER_HOUR = '2'; imageMod._test.hourly.clear(); imageMod._test.told.clear(); imageMod._test.cache.clear(); logged.length = 0;
      for (const c of ['green', 'blue', 'red']) await imageMod.scan(message([c]).m, settingsWith({ violence: false, selfHarm: false }));
      assert.strictEqual(logged.length, 1, 'told once: ' + JSON.stringify(logged));
    } finally { serverLog.sendLog = real; delete process.env.IMAGE_MOD_PER_HOUR; imageMod._test.hourly.clear(); imageMod._test.told.clear(); }
  });

  await test('one picture is decoded once and CLIP looks at the whole of it once, whatever needs it', async () => {
    const canvas = require('@napi-rs/canvas'); const real = canvas.loadImage; let decodes = 0;
    canvas.loadImage = (b) => { decodes++; return real(b); };
    const before = looks.filter((x) => x === 'clip').length;
    try {
      const buf = png('#0000ff', 320, 320);
      const dec = require('../bot/utils/decoded');
      const [a, b] = await Promise.all([dec.decode(buf), dec.decode(buf)]);
      assert(a === b && decodes === 1, 'one decode for two askers');
      await imageClip.embeddingOf(buf); await imageClip.score(buf); await imageMod._test.views(buf);
      assert.strictEqual(decodes, 1, 'the views, CLIP and the memory share it: ' + decodes);
      assert.strictEqual(looks.filter((x) => x === 'clip').length - before, 1, 'the memory and the check share CLIP\'s run of the whole picture');
      await assert.rejects(dec.decode(Buffer.from('nope')));
    } finally { canvas.loadImage = real; }
  });

  await test('link previews: an edit that adds a preview is checked only with «links» on', async () => {
    imageMod._test.cache.clear();
    const mk = () => { const { m, log } = message([]); m.embeds = [{ image: { proxyURL: 'https://images-ext-1.discordapp.net/p/red.png' } }]; return { m, log }; };
    const a = mk(); assert.strictEqual(await imageMod.onUpdate({ embeds: [] }, a.m, settingsWith({})), null); assert(!a.log.deleted, 'off by default');
    const b = mk(); assert.strictEqual((await imageMod.onUpdate({ embeds: [] }, b.m, settingsWith({ links: true }))).key, 'sexual'); assert(b.log.deleted);
    const c = mk(); assert.strictEqual(await imageMod.onUpdate({ embeds: c.m.embeds }, c.m, settingsWith({ links: true })), null, 'no new preview');
    const changed = mk();
    changed.m.fetch = async () => ({ ...changed.m, embeds: [], editedTimestamp: 100 });
    assert.strictEqual(await imageMod.onUpdate({ embeds: [] }, changed.m, settingsWith({ links: true })), null);
    assert(!changed.log.deleted, 'a stale preview cannot remove the edited message');

    const added = mk();
    const previous = [...added.m.embeds];
    added.m.embeds.push({ image: { proxyURL: 'https://images-ext-1.discordapp.net/p/green.png' } });
    assert.strictEqual(await imageMod.onUpdate({ embeds: previous }, added.m, settingsWith({ links: true })), null);
    assert(!added.log.deleted, 'an unchanged preview is not rescanned');

  });

  await test('the models: NSFWJS for 18+, CLIP for symbols, gore and self-harm; no outside service at all', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'bot', 'modules', 'imageMod.js'), 'utf8');
    assert(!/openai|OPENAI|axios\.post/.test(src), 'no OpenAI left');
    assert(!/OPENAI/.test(fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8')), 'not in .env.example');
    const st = imageMod.status();
    assert.strictEqual(st.configured, true, 'the packages are installed'); assert(!('engine' in st));
    assert.deepStrictEqual(imageMod.CLIP_KEYS.sort(), ['extremism', 'selfHarm', 'violence']);
    assert(imageMod.activeFor(settingsWith({ sexual: false, violence: true }))?._clip, 'gore needs CLIP');
    assert(!imageMod.activeFor(settingsWith({ sexual: false, violence: true }))._main, '…and not NSFWJS');
    process.env.IMAGE_MOD_CLIP = 'off';
    try { assert.strictEqual(imageMod.activeFor(settingsWith({ sexual: false, violence: true, selfHarm: true })), null, 'CLIP forbidden: nothing it could see is on'); } finally { delete process.env.IMAGE_MOD_CLIP; }
    assert(imageMod.usesClip({ enabled: true, selfHarm: true }) && !imageMod.usesClip({ enabled: true, sexual: true }) && !imageMod.usesClip({ enabled: false, violence: true }));
    assert.deepStrictEqual(imageMod.localScores({ Porn: 0.5, Hentai: 0.3, Sexy: 0.9, Neutral: 0.1 }), { sexual: 0.8, suggestive: 1 });
    // a stream preview with deep cleavage, as the built-in network saw it: not 18+, but revealing
    const preview = imageMod.localScores({ Sexy: 0.589, Porn: 0.287, Hentai: 0.048, Neutral: 0.057, Drawing: 0.019 });
    const cfgOf = (x) => mc.read(settingsWith(x), 'images');
    assert.strictEqual(imageMod.verdict(cfgOf({}), preview), null, '«revealing» is off by default');
    assert.strictEqual(imageMod.verdict(cfgOf({ suggestive: true }), preview)?.key, 'suggestive');
    assert.strictEqual(imageMod.verdict(cfgOf({ suggestive: true }), preview, { nsfwChannel: true }), null, 'allowed in an age-restricted channel');
    assert.strictEqual(imageMod.verdict(cfgOf({ suggestive: true }), imageMod.localScores({ Porn: 0.9 }))?.key, 'sexual', '18+ is the reason when both fit');
    const landscape = imageMod.localScores({ Neutral: 0.93, Sexy: 0.03, Porn: 0.02 });
    assert.strictEqual(imageMod.verdict(cfgOf({ suggestive: true, level: 'strict' }), landscape), null);
  });

  await test('the built-in network: 224×224 pixels go to it, nothing is sent out; a bad picture is removed', async () => {
    imageMod._test.cache.clear(); imageMod._test.hourly.clear();
    const jobs = [];
    const old = imageMod._test.setLocalClassifier(async (job) => {
      jobs.push(job); assert.strictEqual(job.rgb.length, 224 * 224 * 3);
      const red = job.rgb[0] > 200 && job.rgb[1] < 80;
      return red ? { Porn: 0.7, Hentai: 0.2, Neutral: 0.1 } : { Neutral: 0.95, Porn: 0.02 };
    });
    const before = sent.length;
    try {
      const bad = message(['red']); const v = await imageMod.scan(bad.m, settingsWith({}));
      assert.strictEqual(v?.key, 'sexual'); assert(bad.log.deleted, 'removed');
      const ok = message(['blue']); assert.strictEqual(await imageMod.scan(ok.m, settingsWith({ violence: false })), null, 'blue is not 18+');
      assert(!ok.log.deleted);
      // the fine one: whole and in four parts (from 300 px); the bad one: its whole view is confirmed, the rest is not needed
      assert.strictEqual(jobs.length, 6, 'red: 1 view (a verdict ends the look), blue: 5');
      assert.strictEqual(sent.length, before, 'nothing was sent anywhere');
      await imageMod.scan(message(['red']).m, settingsWith({})); assert.strictEqual(jobs.length, 6, 'the cache');
    } finally { imageMod._test.setLocalClassifier(old); imageMod._test.cache.clear(); }
  });

  await test('a big screenshot: a small bad part is found in one of the four parts', async () => {
    imageMod._test.cache.clear(); imageMod._test.hourly.clear();
    const old = imageMod._test.setLocalClassifier(async (job) => {
      let red = 0; for (let i = 0; i < job.rgb.length; i += 3) if (job.rgb[i] > 200 && job.rgb[i + 1] < 80) red++;
      return red / (224 * 224) > 0.2 ? { Sexy: 0.9, Neutral: 0.1 } : { Neutral: 0.97, Sexy: 0.03 };
    });
    // a 1600×900 «screenshot»: grey, with a red patch in the lower right that is ~8 % of the whole
    const c = createCanvas(1600, 900); const x = c.getContext('2d'); x.fillStyle = '#888888'; x.fillRect(0, 0, 1600, 900); x.fillStyle = '#ff0000'; x.fillRect(1180, 560, 380, 300);
    PICS.shot = c.toBuffer('image/png');
    try {
      const m = message(['shot']); const v = await imageMod.scan(m.m, settingsWith({ suggestive: true }));
      assert.strictEqual(v?.key, 'suggestive'); assert(m.log.deleted);
      assert.strictEqual(v.at, 4, 'found in the lower right part');
      assert(/откровенная картинка \(ИИ, 90%, правый нижний угол\)/.test(m.log.notices[0]), 'the moderator sees where: ' + m.log.notices[0]);
    } finally { imageMod._test.setLocalClassifier(old); imageMod._test.cache.clear(); delete PICS.shot; }
  });

  await test('the second opinion: a view NSFWJS flags counts only when the ViT agrees; without the ViT only the whole picture', async () => {
    imageMod._test.cache.clear(); imageMod._test.hourly.clear();
    // NSFWJS calls every view 18+, the ViT agrees only on red
    const old = imageMod._test.setLocalClassifier(async () => ({ Porn: 0.9, Neutral: 0.1 }));
    try {
      looks.length = 0;
      const blue = message(['blue']); assert.strictEqual(await imageMod.scan(blue.m, settingsWith({ violence: false, selfHarm: false })), null, 'an ordinary photo NSFWJS got wrong stays');
      assert(!blue.log.deleted); assert.strictEqual(looks.filter((x) => x === 'vit').length, 5, 'the ViT looked at each flagged view');
      const red = message(['red']); assert.strictEqual((await imageMod.scan(red.m, settingsWith({ violence: false })))?.key, 'sexual'); assert(red.log.deleted);
      // a picture whose bad part is only in a corner, without the ViT: the corners do not count
      process.env.IMAGE_MOD_VIT = 'off'; imageMod._test.cache.clear(); looks.length = 0;
      let n = 0; imageMod._test.setLocalClassifier(async () => (n++ === 0 ? { Neutral: 1 } : { Porn: 0.9 }));
      const corner = message(['blue']); assert.strictEqual(await imageMod.scan(corner.m, settingsWith({ violence: false, selfHarm: false })), null, 'only the whole picture without the ViT');
      assert(!looks.includes('vit'));
      n = 0; imageMod._test.setLocalClassifier(async () => (n++ === 0 ? { Porn: 0.9 } : { Neutral: 1 })); imageMod._test.cache.clear();
      const whole = message(['blue']); assert.strictEqual((await imageMod.scan(whole.m, settingsWith({ violence: false, selfHarm: false })))?.key, 'sexual', 'the whole picture still counts');
    } finally { imageMod._test.setLocalClassifier(old); delete process.env.IMAGE_MOD_VIT; imageMod._test.cache.clear(); }
  });

  await test('the second opinion only where it can change the verdict: a score under the server\'s sensitivity is not asked about', async () => {
    imageMod._test.cache.clear(); imageMod._test.hourly.clear(); looks.length = 0;
    const old = imageMod._test.setLocalClassifier(async () => ({ Sexy: 0.5, Neutral: 0.5 })); // «revealing» 0.5
    try {
      // 18+ only: 0 of «sexual» — nothing to confirm
      assert.strictEqual(await imageMod.scan(message(['red']).m, settingsWith({ violence: false, selfHarm: false })), null);
      assert(!looks.includes('vit'), 'the ViT was not asked for 18+ alone');
      // «revealing» at «normal» (0.6): 0.5 cannot break it; at «strict» (0.35) it can — then the ViT is asked
      assert.strictEqual(await imageMod.scan(message(['red']).m, settingsWith({ suggestive: true, violence: false, selfHarm: false })), null);
      assert(!looks.includes('vit'), 'not asked under the sensitivity');
      const v = await imageMod.scan(message(['red']).m, settingsWith({ suggestive: true, level: 'strict', violence: false, selfHarm: false }));
      assert.strictEqual(v?.key, 'suggestive', JSON.stringify(v)); assert.strictEqual(looks.filter((x) => x === 'vit').length, 1, 'asked once: confirmed');
    } finally { imageMod._test.setLocalClassifier(old); imageMod._test.cache.clear(); }
  });

  await test('the fast runtime: the native ONNX Runtime when installed, WebAssembly with IMAGE_MOD_NATIVE=off', async () => {
    const p = require.resolve('../bot/utils/onnx');
    const fresh = () => { delete require.cache[p]; return require('../bot/utils/onnx'); };
    try {
      assert.strictEqual(fresh().runtime().native, true, 'onnxruntime-node is an optional dependency and installed here');
      process.env.IMAGE_MOD_NATIVE = 'off';
      const web = fresh().runtime(); assert.strictEqual(web.native, false); assert.strictEqual(web.ort.env.wasm.numThreads, require('os').cpus().length >= 4 ? 2 : 1, 'by default 2 threads from 4 cores');
    } finally { delete process.env.IMAGE_MOD_NATIVE; delete require.cache[p]; }
  });

  await test('the built-in network for real: loads in its thread, answers with its five classes', async () => {
    const old = realNsfw;
    const c = createCanvas(600, 400); const x = c.getContext('2d'); x.fillStyle = '#4a90d9'; x.fillRect(0, 0, 600, 400); x.fillStyle = '#2e7d32'; x.fillRect(0, 280, 600, 120);
    const px = (await imageMod._test.views(c.toBuffer('image/png')))[0];
    try {
      const probs = await old(px);
      assert.deepStrictEqual(Object.keys(probs).sort(), ['Drawing', 'Hentai', 'Neutral', 'Porn', 'Sexy']);
      assert(imageMod.localScores(probs).sexual < 0.35, 'a landscape is not 18+');
      const t = Date.now(); await old((await imageMod._test.views(c.toBuffer('image/png')))[0]); assert(Date.now() - t < 5000, 'quick once loaded');
    } finally { imageMod._test.stopWorker(); }
  });

  // ---- «Ban picture»: pictures banned by hand ----
  const meme = (seed, w = 800, h = 600) => {
    const c = createCanvas(w, h); const x = c.getContext('2d');
    let r = seed; const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
    const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, `hsl(${seed % 360},60%,60%)`); g.addColorStop(1, `hsl(${(seed * 7) % 360},50%,30%)`);
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 14; i++) { x.fillStyle = `hsl(${Math.floor(rnd() * 360)},70%,${30 + Math.floor(rnd() * 50)}%)`; x.beginPath(); x.arc(rnd() * w, rnd() * h, 30 + rnd() * 120, 0, 7); x.fill(); }
    return c;
  };
  const copyOf = async (canvas, fn) => { const c = createCanvas(canvas.width, canvas.height); fn(c.getContext('2d'), canvas); return c; };
  const imageBans = require('../bot/modules/imageBans');

  await test('banned pictures: copies (recompressed, resized, captioned, on bars, mirrored) are removed, other pictures stay', async () => {
    const original = meme(42);
    const r = await imageBans.ban(G, original.toBuffer('image/png'), 'MOD');
    assert(r.ok && !r.already);
    assert.strictEqual((await imageBans.ban(G, (await original.encode('jpeg', 60)), 'MOD')).already, true, 'the same picture twice is one entry');
    const W = original.width; const H = original.height;
    const copies = {
      jpeg: await original.encode('jpeg', 35),
      half: (await copyOf({ width: W / 2, height: H / 2 }, (x) => x.drawImage(original, 0, 0, W / 2, H / 2))).toBuffer('image/png'),
      caption: (await copyOf(original, (x) => { x.drawImage(original, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, H * 0.85, W, H * 0.15); x.fillStyle = '#000'; x.font = '50px ImageModTestSansBold'; x.fillText('КТО ЭТО', 20, H * 0.97); })).toBuffer('image/png'),
      bars: (await copyOf({ width: W, height: H * 1.3 }, (x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, W, H * 1.3); x.drawImage(original, 0, H * 0.15); })).toBuffer('image/png'),
      crop: (await copyOf({ width: W * 0.9, height: H * 0.9 }, (x) => x.drawImage(original, W * 0.05, H * 0.05, W * 0.9, H * 0.9, 0, 0, W * 0.9, H * 0.9))).toBuffer('image/png'),
      mirror: (await copyOf(original, (x) => { x.translate(W, 0); x.scale(-1, 1); x.drawImage(original, 0, 0); })).toBuffer('image/png')
    };
    const before = sent.length;
    for (const [name, buf] of Object.entries(copies)) {
      PICS[name] = buf;
      const m = message([name]);
      // the AI check is off: the list works on its own
      const v = await imageMod.scan(m.m, settingsWith({ enabled: false }));
      assert.strictEqual(v?.key, 'banned', name); assert(m.log.deleted, name + ' removed');
    }
    for (let seed = 1; seed <= 25; seed++) {
      PICS['other' + seed] = meme(seed * 977 + 5).toBuffer('image/png');
      const m = message(['other' + seed]);
      assert.strictEqual(await imageMod.scan(m.m, settingsWith({ enabled: false })), null, 'a different picture ' + seed);
      assert(!m.log.deleted);
    }
    assert.strictEqual(sent.length, before, 'nothing was sent anywhere');
    const row = await db.BannedImage.findOne({ where: { guildId: G } });
    assert.strictEqual(row.hits, 6); assert(/^data:image\/jpeg;base64,/.test(row.thumb), 'a small preview for the panel');
    // a ban made before mirrored copies were caught: its mirrored fingerprints are made from its preview, once, and saved
    const old = String(row.hashes).split(':').slice(0, 4).join(':');
    await row.update({ hashes: old }); imageBans._test.cache.clear();
    const mm = message(['mirror']); assert.strictEqual((await imageMod.scan(mm.m, settingsWith({ enabled: false })))?.key, 'banned', 'an old ban catches a mirrored copy');
    await row.reload(); assert(String(row.hashes).split(':').length > 4, 'the new fingerprints were saved');
    // automod off: nothing is removed
    const off = message(['jpeg']); assert.strictEqual(await imageMod.scan(off.m, settingsWith({ enabled: false }, { automodEnabled: false })), null);
  });

  await test('«Ban picture»: only with «Manage Messages»; bans the pictures and removes the message', async () => {
    const cmd = require('../bot/commands/moderation/banPicture');
    assert.strictEqual(cmd.data.toJSON().type, 3); assert.strictEqual(cmd.data.toJSON().name, 'Ban picture');
    PICS.fresh = meme(7).toBuffer('image/png');
    const replies = [];
    const interaction = (can) => {
      const m = message(['fresh']);
      return { m, i: {
        guildId: G, user: { id: 'MOD' }, memberPermissions: { has: () => can }, targetMessage: m.m,
        reply: async (x) => replies.push(x), deferReply: async () => {}, editReply: async (x) => replies.push(x)
      } };
    };
    const no = interaction(false); await cmd.execute(no.i);
    assert(!no.m.log.deleted && /Управлять сообщениями/.test(JSON.stringify(replies.pop())));
    const count = await db.BannedImage.count({ where: { guildId: G } });
    const yes = interaction(true); await cmd.execute(yes.i);
    assert(yes.m.log.deleted, 'the message is removed');
    assert(/Запрещено картинок: 1/.test(JSON.stringify(replies.pop())));
    assert.strictEqual(await db.BannedImage.count({ where: { guildId: G } }), count + 1);
    const plain = message([]); replies.length = 0;
    await cmd.execute({ ...yes.i, targetMessage: plain.m }); assert(/нет картинок/.test(JSON.stringify(replies.pop())));
  });

  await test('banned pictures by keypoints: cut-out, turned and screenshotted copies are removed; same-UI screenshots stay', async () => {
    const keypoints = require('../bot/modules/imageKeypoints');
    assert(keypoints.usable(), 'OpenCV is installed');
    // a «photo» with detail: shapes, lines and words — what keypoints are found on
    const photo = (seed, w = 900, h = 700) => {
      const c = meme(seed, w, h); const x = c.getContext('2d');
      let r = seed * 31 + 7; const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
      for (let i = 0; i < 160; i++) { x.fillStyle = `hsl(${Math.floor(rnd() * 360)},70%,${15 + Math.floor(rnd() * 70)}%)`; x.fillRect(rnd() * w, rnd() * h, 6 + rnd() * 40, 6 + rnd() * 40); }
      x.lineWidth = 3; for (let i = 0; i < 40; i++) { x.strokeStyle = `hsl(${Math.floor(rnd() * 360)},80%,40%)`; x.beginPath(); x.moveTo(rnd() * w, rnd() * h); x.lineTo(rnd() * w, rnd() * h); x.stroke(); }
      x.font = '34px ImageModTestSansBold'; for (let i = 0; i < 12; i++) { x.fillStyle = i % 2 ? '#fff' : '#111'; x.fillText('КАДР ' + Math.floor(rnd() * 9999), rnd() * w * 0.8, 30 + rnd() * h * 0.9); }
      return c;
    };
    // a Discord-like screenshot: the same sidebar and header every time, different content
    const screenshot = (content) => {
      const c = createCanvas(1600, 900); const x = c.getContext('2d');
      x.fillStyle = '#313338'; x.fillRect(0, 0, 1600, 900); x.fillStyle = '#2b2d31'; x.fillRect(0, 0, 300, 900); x.fillRect(300, 0, 1300, 60);
      x.font = '26px ImageModTestSans'; x.fillStyle = '#b5bac1';
      ['# общий', '# мемы', '# новости', '# правила', '# музыка', '# флуд', '# скриншоты', '# голос'].forEach((n, i) => x.fillText(n, 30, 120 + i * 60));
      x.fillStyle = '#f2f3f5'; x.fillText('# мемы', 330, 40); x.fillText('Сервер друзей', 30, 40);
      x.drawImage(content, 380, 140, 720, 560);
      return c;
    };
    imageBans._test.cache.clear(); imageMod._test.cache.clear();
    const KG = 'KP_GUILD';
    const settings = (over) => settingsWith({ enabled: false }, over);
    const at = (names) => { const m = message(names); m.m.guild.id = KG; m.m.guildId = KG; return m; };
    const original = photo(901);
    const r = await imageBans.ban(KG, original.toBuffer('image/png'), 'MOD');
    const row = await db.BannedImage.findByPk(r.id);
    assert(row.orb && row.orb.length > 1000, 'the keypoints are saved with the ban');
    const W = original.width; const H = original.height;
    const copies = {
      cut60: (await copyOf({ width: W * 0.6, height: H * 0.6 }, (x) => x.drawImage(original, W * 0.2, H * 0.2, W * 0.6, H * 0.6, 0, 0, W * 0.6, H * 0.6))).toBuffer('image/png'),
      corner: await (await copyOf({ width: W * 0.55, height: H * 0.55 }, (x) => x.drawImage(original, W * 0.45, H * 0.45, W * 0.55, H * 0.55, 0, 0, W * 0.55, H * 0.55))).encode('jpeg', 70),
      turned: (await copyOf(original, (x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.translate(W / 2, H / 2); x.rotate(0.14); x.drawImage(original, -W / 2, -H / 2); })).toBuffer('image/png'),
      inShot: await screenshot(original).encode('jpeg', 80)
    };
    for (const [name, buf] of Object.entries(copies)) {
      PICS['kp_' + name] = buf;
      assert.strictEqual(await imageBans.match(KG, await imageBans.fingerprints(buf)), null, name + ': the hashes alone miss it');
      const m = at(['kp_' + name]);
      assert.strictEqual((await imageMod.scan(m.m, settings()))?.key, 'banned', name); assert(m.log.deleted, name + ' removed');
    }
    await row.reload(); assert.strictEqual(row.hits, Object.keys(copies).length);
    // other pictures — and other screenshots with the very same sidebar — stay
    for (let seed = 1; seed <= 8; seed++) {
      PICS['kp_other' + seed] = photo(seed * 131 + 3).toBuffer('image/png');
      PICS['kp_shot' + seed] = screenshot(photo(seed * 577 + 11)).toBuffer('image/png');
      for (const n of ['kp_other' + seed, 'kp_shot' + seed]) { const m = at([n]); assert.strictEqual(await imageMod.scan(m.m, settings()), null, n); assert(!m.log.deleted, n); }
    }
    // a screenshot banned: another screenshot of the same server is not its copy
    // (the keypoints alone: a whole-screenshot ban is a case for them — the frame is the same, the picture in it is not)
    await imageBans.ban(KG, screenshot(photo(4242)).toBuffer('image/png'), 'MOD');
    for (let seed = 1; seed <= 8; seed++) assert.strictEqual(await imageBans.matchKeypoints(KG, PICS['kp_shot' + seed]), null, 'same UI, other content ' + seed);
    // IMAGE_BAN_KEYPOINTS=off: the hashes only
    process.env.IMAGE_BAN_KEYPOINTS = 'off';
    try { assert.strictEqual(await imageMod.scan(at(['kp_cut60']).m, settings()), null, 'off'); } finally { delete process.env.IMAGE_BAN_KEYPOINTS; }
    // a ban made before keypoints: skipped, nothing breaks
    await row.update({ orb: null }); imageBans._test.cache.clear();
    assert.strictEqual(await imageMod.scan(at(['kp_cut60']).m, settings()), null, 'an old ban has no keypoints');
    assert.strictEqual((await imageMod.scan(at(['kp_turned']).m, settings())), null);
    // banning it again adds them
    const again = await imageBans.ban(KG, original.toBuffer('image/png'), 'MOD');
    assert(again.already && again.id === row.id); await row.reload(); assert(row.orb, 'the keypoints are added');
    assert.strictEqual((await imageMod.scan(at(['kp_cut60']).m, settings()))?.key, 'banned', 'caught again');
    // the packing for the database survives the trip
    const f = keypoints._test.unpack(keypoints._test.pack({ rows: 2, qw: 3, qh: 1, des: new Uint8Array(64).fill(7).buffer, pts: [1.5, 2, 3, 4], q: new Uint8Array([1, 2, 3]).buffer }));
    assert.deepStrictEqual([f.rows, f.des.length, Array.from(f.pts), Array.from(f.q)], [2, 64, [1.5, 2, 3, 4], [1, 2, 3]]);
    assert.strictEqual(keypoints._test.unpack('{"v":9}'), null);
  });

  // ---- CLIP: nazi symbols, gore, self-harm ----
  const withClipDir = async (fn, { ready }) => {
    fakeModel(ready);
    try { await fn(); } finally { fakeModel(true); }
  };

  await test('«Allow picture»: the AI never removes an allowed picture or its copies; a ban wins; the panel lists both', async () => {
    const cmd = require('../bot/commands/moderation/allowPicture');
    assert.strictEqual(cmd.data.toJSON().type, 3); assert.strictEqual(cmd.data.toJSON().name, 'Allow picture');
    imageMod._test.cache.clear(); imageMod._test.hourly.clear(); imageBans._test.cache.clear();
    // a «red» picture the AI takes for 18+; a moderator posts it and allows it
    const pic = createCanvas(900, 600); const x = pic.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 900, 600); x.fillStyle = '#ffffff'; x.font = '80px ImageModTestSansBold'; x.fillText('ЗАКАТ', 300, 330);
    PICS.sunset = pic.toBuffer('image/png'); PICS.sunsetCopy = await pic.encode('jpeg', 50);
    const s = settingsWith({ violence: false, selfHarm: false });
    const before = message(['sunset']); assert.strictEqual((await imageMod.scan(before.m, s))?.key, 'sexual', 'removed before the allow');
    const replies = []; const target = message(['sunset']);
    const i = { guildId: G, user: { id: 'MOD' }, memberPermissions: { has: () => true }, targetMessage: target.m, reply: async (r) => replies.push(r), deferReply: async () => {}, editReply: async (r) => replies.push(r) };
    await cmd.execute({ ...i, memberPermissions: { has: () => false } }); assert(/Управлять сообщениями/.test(JSON.stringify(replies.pop())), 'moderators only');
    await cmd.execute(i);
    assert(/Разрешено картинок: 1/.test(JSON.stringify(replies.pop()))); assert(!target.m.log?.deleted && !target.log.deleted, 'the message stays');
    imageMod._test.cache.clear(); const looked = looks.length;
    const copy = message(['sunsetCopy']); assert.strictEqual(await imageMod.scan(copy.m, s), null, 'a copy is let through');
    assert(!copy.log.deleted); assert.strictEqual(looks.length, looked, 'the AI did not even look');
    const row = await db.BannedImage.findOne({ where: { guildId: G, kind: 'allow' } }); assert.strictEqual(row.hits, 1);
    // a moderator changes their mind: «Ban picture» moves it to the banned list
    const ban = require('../bot/commands/moderation/banPicture');
    await ban.execute({ ...i, targetMessage: message(['sunset']).m });
    assert.strictEqual(await db.BannedImage.count({ where: { guildId: G, kind: 'allow' } }), 0, 'moved, not doubled');
    assert.strictEqual((await imageMod.scan(message(['sunsetCopy']).m, s))?.key, 'banned');
    await cmd.execute(i); // and back
    assert.strictEqual(await db.BannedImage.count({ where: { id: row.id, kind: 'allow' } }), 1);
    // the panel: the allowed list with its own «remove» that keeps the banned list
    const allowedRows = await imageBans.list(G, 'allow'); const bannedRows = await imageBans.list(G);
    assert(allowedRows.length === 1 && bannedRows.every((b) => b.kind === 'ban'));
    const ejs = fs.readFileSync('./web/views/dashboard/automod.ejs', 'utf8');
    assert(/id="allowed"/.test(ejs) && /\?list=allowed/.test(ejs), 'the panel block');
    assert.strictEqual(await imageBans.unban(G, row.id), true); imageBans._test.cache.clear();
    assert.strictEqual((await imageMod.scan(message(['sunsetCopy']).m, s))?.key, 'sexual', 'checked again once removed from the list');
  });

  await test('gore and self-harm: CLIP\'s descriptions; one look gives all three scores; a bloody picture is removed', async () => {
    assert(labels.vectors.gore.length >= 5 && labels.vectors.selfharm.length >= 4);
    assert(imageClip.sharesOf(labels.vectors.gore[0]).gore > 0.5, 'the text of a gore description itself');
    assert(imageClip.sharesOf(labels.vectors.selfharm[0]).selfharm > 0.5, 'a self-harm description');
    const food = labels.prompts.neutral.indexOf('ketchup on food'); assert(food >= 0);
    assert(imageClip.sharesOf(labels.vectors.neutral[food]).gore < 0.2, 'ketchup is not blood');
    imageMod._test.cache.clear(); imageMod._test.hourly.clear(); looks.length = 0;
    const bad = message(['blue']); const v = await imageMod.scan(bad.m, settingsWith({ sexual: false, violence: true }));
    assert.strictEqual(v?.key, 'violence', JSON.stringify(v)); assert(bad.log.deleted); assert(/жестокостью или кровью/.test(bad.log.notices[0]));
    assert(!looks.includes('nsfw'), 'NSFWJS is not asked when only CLIP categories are on');
    const scores = await imageClip.score(PICS.blue);
    assert.deepStrictEqual(Object.keys(scores).sort(), ['at', 'extremism', 'selfHarm', 'violence']); // at: where each was highest
    assert(scores.violence > 0.5 && scores.extremism < 0.2 && scores.selfHarm < 0.5, JSON.stringify(scores));
    const fine = message(['green']); assert.strictEqual(await imageMod.scan(fine.m, settingsWith({ violence: true, selfHarm: true, extremism: true })), null); assert(!fine.log.deleted);
  });

  await test('nazi symbols: CLIP\'s share of the nazi descriptions; its own steps; a picture with a symbol is removed', async () => {
    assert(labels.vectors.nazi.length >= 5 && labels.vectors.neutral.length >= 20 && labels.vectors.nazi[0].length === 512);
    assert(imageClip.shareOf(labels.vectors.nazi[0]) > 0.9, 'the text of «a swastika» itself');
    assert(imageClip.shareOf(labels.vectors.neutral[1]) < 0.1, 'a video game screenshot');
    const cfgOf = (x) => mc.read(settingsWith(x), 'images');
    assert.strictEqual(imageMod.verdict(cfgOf({ extremism: true }), { extremism: 0.7 }), null, '0.7 is below «normal»');
    assert.strictEqual(imageMod.verdict(cfgOf({ extremism: true, level: 'strict' }), { extremism: 0.7 })?.key, 'extremism');
    assert.strictEqual(imageMod.verdict(cfgOf({ extremism: false }), { extremism: 0.99 }), null, 'off by default');
    assert.strictEqual(imageMod.verdict(cfgOf({ extremism: true }), { extremism: 0.99 }, { nsfwChannel: true })?.key, 'extremism', 'not allowed by the 18+ channel switch');
    await withClipDir(async () => {
      imageMod._test.cache.clear(); imageMod._test.hourly.clear();
      const looks = [];
      const oldEmbed = imageClip._test.setEmbed(async (px) => { looks.push(px.length); const red = px[0] > 1.5; return red ? labels.vectors.nazi[1] : labels.vectors.neutral[0]; });
      const oldLocal = imageMod._test.setLocalClassifier(async () => ({ Neutral: 0.99 }));
      try {
        const bad = message(['red']); const v = await imageMod.scan(bad.m, settingsWith({ extremism: true }));
        assert.strictEqual(v?.key, 'extremism'); assert(bad.log.deleted);
        assert.strictEqual(looks[0], 3 * 224 * 224, 'CLIP\'s input'); assert.strictEqual(looks.length, require('../bot/utils/imageRegions').regionsOf(900, 600, 'clip').length, 'a big picture: whole, four parts and the whole on a fill');
        const ok = message(['blue']); assert.strictEqual(await imageMod.scan(ok.m, settingsWith({ extremism: true })), null); assert(!ok.log.deleted);
        // only CLIP on: the 18+ network is not even asked
        looks.length = 0; imageMod._test.cache.clear(); let asked = 0; imageMod._test.setLocalClassifier(async () => { asked++; return { Neutral: 1 }; });
        await imageMod.scan(message(['red']).m, settingsWith({ sexual: false, suggestive: false, violence: false, selfHarm: false, extremism: true }));
        assert.strictEqual(asked, 0); assert(looks.length > 0);
        // IMAGE_MOD_CLIP=off: the category does nothing
        process.env.IMAGE_MOD_CLIP = 'off'; looks.length = 0; imageMod._test.cache.clear();
        assert.strictEqual(imageMod.activeFor(settingsWith({ sexual: false, suggestive: false, extremism: true })), null);
        assert.strictEqual(imageMod.status().clip.allowed, false);
      } finally { imageClip._test.setEmbed(oldEmbed); imageMod._test.setLocalClassifier(oldLocal); delete process.env.IMAGE_MOD_CLIP; imageMod._test.cache.clear(); }
    }, { ready: true });
  });

  await test('nazi symbols: the model is downloaded once and checked; until then pictures are let through', async () => {
    await withClipDir(async () => {
      const { Readable } = require('stream');
      const realGet = axios.get; const asked = [];
      axios.get = async (url, opts) => {
        if (opts?.responseType === 'stream') { asked.push(url); return { data: Readable.from([Buffer.from('not the model')]) }; }
        return realGet(url, opts);
      };
      imageMod._test.cache.clear(); imageMod._test.hourly.clear();
      const oldLocal = imageMod._test.setLocalClassifier(async () => ({ Neutral: 0.99 }));
      try {
        assert.strictEqual(imageMod.status().clip.ready, false);
        const m = message(['red']);
        assert.strictEqual(await imageMod.scan(m.m, settingsWith({ extremism: true })), null, 'let through while there is no model'); assert(!m.log.deleted);
        await new Promise((r) => setTimeout(r, 50));
        assert.strictEqual(asked[0], imageClip.MODEL.url, 'the download started in the background');
        await assert.rejects(imageClip.ensureModel(), /контрольная сумма/);
        assert(!fs.existsSync(path.join(clipDir, imageClip.MODEL.file)) && !fs.existsSync(path.join(clipDir, imageClip.MODEL.file + '.part')), 'a wrong file is not kept');
        assert(/контрольная сумма/.test(imageMod.status().clip.lastError));
      } finally { axios.get = realGet; imageMod._test.setLocalClassifier(oldLocal); imageMod._test.cache.clear(); }
    }, { ready: false });
  });

  // «Текст на картинках»: the text is read (OCR replaced here, real in the last test) and goes through the text rules
  const imageText = require('../bot/modules/imageText');
  let ocrSays = ''; let ocrReads = 0;
  const realRead = imageText._test.setRead(async () => { ocrReads++; return ocrSays; });
  PICS.meme = png('#808080', 700, 500);
  const textOnly = { sexual: false, suggestive: false, extremism: false, violence: false, selfHarm: false, text: true };
  const fresh = () => { imageMod._test.cache.clear(); imageMod._test.textCache.clear(); imageMod._test.hourly.clear(); ocrReads = 0; };

  await test('text on pictures: a political meme is removed by the «Политика» rule, the reason says it was on the picture', async () => {
    fresh(); ocrSays = 'КОГДА ПУТИН ОПЯТЬ';
    const { m, log } = message(['meme']);
    const v = await imageMod.scan(m, settingsWith(textOnly, { automodPolitics: true }));
    assert.strictEqual(v?.key, 'politics', JSON.stringify(v)); assert.strictEqual(v.text, true);
    assert(log.deleted, 'deleted'); assert.strictEqual(sent.length, 0, 'nothing is sent anywhere');
    const cases = await db.ModLog.findAll({ where: { guildId: G, action: 'automod' } });
    assert(cases.some((c) => /текст на картинке/.test(c.reason)), 'the reason: ' + cases.map((c) => c.reason).join(' / '));
    fresh(); ocrSays = 'деревня 1488';
    const { m: m2 } = message(['meme']);
    assert.strictEqual((await imageMod.scan(m2, settingsWith(textOnly, { automodExtremist: true })))?.key, 'extremist', 'nazi codes too');
    fresh(); ocrSays = 'бан';
    const { m: m3 } = message(['meme']);
    assert.strictEqual((await imageMod.scan(m3, settingsWith(textOnly, { automodBannedWords: '["бан"]' })))?.key, 'words', 'the server\'s banned words too');
  });

  await test('text on pictures: harmless text stays; the same picture is read once', async () => {
    fresh(); ocrSays = 'МОЙ КОТ КОГДА ПРИШЁЛ ТРАМПЛИН';
    const { m, log } = message(['meme']);
    assert.strictEqual(await imageMod.scan(m, settingsWith(textOnly, { automodPolitics: true })), null); assert(!log.deleted);
    imageMod._test.cache.clear();
    await imageMod.scan(message(['meme']).m, settingsWith(textOnly, { automodPolitics: true }));
    assert.strictEqual(ocrReads, 1, 'from the cache the second time');
  });

  await test('text on pictures: not read when the switch or every text rule is off, with IMAGE_MOD_OCR=off; the rule\'s exceptions apply', async () => {
    fresh(); ocrSays = 'путин';
    assert.strictEqual(await imageMod.scan(message(['meme']).m, settingsWith(textOnly)), null, 'no text rule is on');
    assert.strictEqual(await imageMod.scan(message(['meme']).m, settingsWith({ ...textOnly, text: false }, { automodPolitics: true })), null, 'the switch is off');
    process.env.IMAGE_MOD_OCR = 'off';
    try {
      assert.strictEqual(await imageMod.scan(message(['meme']).m, settingsWith(textOnly, { automodPolitics: true })), null, 'forbidden by the owner');
      assert.strictEqual(imageMod.status().ocr.allowed, false);
    } finally { delete process.env.IMAGE_MOD_OCR; }
    assert.strictEqual(ocrReads, 0, 'nothing was read');
    const s = settingsWith(textOnly, { automodPolitics: true, automodExtremist: true, automodRules: JSON.stringify({ politics: { ch: ['C1'] } }) });
    assert.strictEqual(await imageMod.scan(message(['meme']).m, s), null, 'politics is allowed in this channel');
    ocrSays = 'путин 1488'; imageMod._test.textCache.clear(); imageMod._test.cache.clear();
    assert.strictEqual((await imageMod.scan(message(['meme']).m, s))?.key, 'extremist', 'the other rule still works there');
  });

  await test('text on pictures: a meme caption gets a pass with only its white letters, subtitles with only the yellow ones; Tesseract reads for real', async () => {
    const { createCanvas: cc } = require('@napi-rs/canvas');
    const meme = cc(800, 500); const x = meme.getContext('2d');
    x.fillStyle = '#3a5a40'; x.fillRect(0, 0, 800, 500); x.font = '72px ImageModTestSansBold'; x.fillStyle = '#fff'; x.fillText('ПУТИН', 200, 120);
    assert.strictEqual((await imageText._test.prepare(meme.toBuffer('image/png'))).length, 2, 'the white mask pass');
    assert.strictEqual((await imageText._test.prepare(png('#ffffff'))).length, 1, 'a white page is read once');
    assert.deepStrictEqual(await imageText._test.prepare(Buffer.from('not a picture')), []);
    const page = cc(900, 300); const y = page.getContext('2d');
    y.fillStyle = '#fff'; y.fillRect(0, 0, 900, 300); y.font = '48px ImageModTestSans'; y.fillStyle = '#000'; y.fillText('Зеленский и Трамп', 60, 160);
    imageText._test.setRead(realRead);
    try {
      const text = await imageText.textOf(page.toBuffer('image/png'));
      assert(require('../bot/utils/politics').containsPolitics(text), 'read: ' + text);
      // yellow letters without an outline over a busy photo: only the yellow pass reads them
      const sub = cc(900, 400); const z = sub.getContext('2d'); z.fillStyle = '#334'; z.fillRect(0, 0, 900, 400);
      for (let i = 0; i < 60; i++) { z.fillStyle = `hsl(${(i * 47) % 360},40%,${25 + (i % 5) * 8}%)`; z.fillRect((i * 97) % 900, (i * 53) % 400, 160, 120); }
      z.font = '56px ImageModTestSansBold'; z.fillStyle = '#ffe600'; z.fillText('ГОЛОСУЙ ЗА ПУТИНА', 60, 220);
      const passes = await imageText._test.prepare(sub.toBuffer('image/png'));
      assert.strictEqual(passes.length, 2, 'as it is + yellow (no white letters)');
      const t2 = await imageText.textOf(sub.toBuffer('image/png'));
      assert(require('../bot/utils/politics').containsPolitics(t2), 'read: ' + t2);
    } finally { imageText._test.stop(); imageText._test.setRead(async () => { ocrReads++; return ocrSays; }); }
  });

  await test('the panel: the «Картинки (ИИ)» block shows the state, saves the settings; the rule has its own punishment', async () => {
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
    app.use((q, s, nx) => { q.user = { id: '100000000000000009', username: 'admin' }; q.access = { full: true, scopes: new Set(), reason: 'owner' }; s.locals.user = q.user; s.locals.guilds = []; s.locals.access = { full: true, scopes: [] }; nx(); });
    app.use('/dashboard', require('../web/routes/dashboard'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/${G}`;
    try {
      const page = await fetch(`${base}/automod`); const html = await page.text();
      assert.strictEqual(page.status, 200, html.slice(0, 300));
      assert(/id="images"/.test(html) && /Проверять картинки/.test(html) && /name="img_level"/.test(html), 'the block');
      assert(/rule_images_action/.test(html), 'the rule in «Особое наказание»');
      assert(/Локальные модели обрабатывают картинки на сервере бота/.test(html) && /Модель CLIP готова/.test(html), 'the built-in networks are explained');
      assert(html.includes('/automod-image-api'), 'links to the separate image API page');
      assert(!/OpenAI|OPENAI/.test(html), 'no word of OpenAI');
      assert(/Нативный ONNX Runtime доступен|Последняя проверка NSFWJS: ONNX Runtime/.test(html), 'the native runtime is shown');
      assert(/name="img_violence"/.test(html) && /name="img_selfHarm"/.test(html), 'gore and self-harm switches');
      assert(/Последняя проверка|Работает: проверено/.test(html), 'the state');
      assert(/name="img_extremism"/.test(html) && /Нацистская символика/.test(html), 'the nazi symbols switch');
      assert(/id="banned"/.test(html) && /class="ban-item"/.test(html) && /src="data:image\/jpeg;base64,/.test(html), 'the banned pictures with previews');
      const one = await db.BannedImage.findOne({ where: { guildId: G } });
      const del = await fetch(`${base}/automod/banned/${one.id}/delete`, { method: 'POST', redirect: 'manual' });
      assert.strictEqual(del.status, 302); assert.strictEqual(await db.BannedImage.count({ where: { id: one.id } }), 0, 'allowed again');
      const foreign = await db.BannedImage.create({ guildId: '999', hashes: '0000000000000000' });
      await fetch(`${base}/automod/banned/${foreign.id}/delete`, { method: 'POST', redirect: 'manual' });
      assert.strictEqual(await db.BannedImage.count({ where: { id: foreign.id } }), 1, 'another server\'s entry stays');
      const body = new URLSearchParams({ img_enabled: 'on', img_sexual: 'on', img_suggestive: 'on', img_level: 'strict', img_links: 'on', img_text: 'on', automodAction: 'delete' });
      const r = await fetch(`${base}/automod`, { method: 'POST', body, redirect: 'manual' });
      assert.strictEqual(r.status, 302);
      const s = await db.GuildSettings.findOne({ where: { guildId: G } });
      const cfg = mc.read(s, 'images');
      assert.strictEqual(cfg.suggestive, true);
      assert.strictEqual(cfg.text, true, 'text on pictures saved'); assert(/name="img_text"/.test(html) && /Текст на картинках/.test(html), 'the text switch');
      assert(/name="img_suggestive"/.test(html), 'the «revealing» switch');
      assert.deepStrictEqual({ e: cfg.enabled, sx: cfg.sexual, v: cfg.violence, sh: cfg.selfHarm, l: cfg.level, n: cfg.allowNsfwChannels, k: cfg.links }, { e: true, sx: true, v: false, sh: false, l: 'strict', n: false, k: true });
      // turning gore on starts CLIP's download at once
      const realEnsure = imageClip.ensureModel; let ensured = 0; imageClip.ensureModel = async () => { ensured++; };
      try {
        await fetch(`${base}/automod`, { method: 'POST', body: new URLSearchParams({ img_enabled: 'on', img_violence: 'on', automodAction: 'delete' }), redirect: 'manual' });
        assert.strictEqual(ensured, 1, 'the model is fetched on save');
        assert.strictEqual(mc.read(await db.GuildSettings.findOne({ where: { guildId: G } }), 'images').violence, true);
      } finally { imageClip.ensureModel = realEnsure; }
    } finally { srv.close(); }
  });


  // ---- learning from the moderators' answers (bot/modules/imageLearn.js) ----
  const learn = require('../bot/modules/imageLearn');
  const posted = [];
  const modlogMessage = (pics) => {
    const x = message(pics);
    x.m.guild.channels.fetch = async (id) => (id === 'MODLOG' ? { isTextBased: () => true, send: async (p) => { if (p.components) posted.push(p); return { id: 'M' }; } } : null);
    return x;
  };
  const press = (id, act, { perms = true, user = 'MOD1' } = {}) => {
    const out = { replies: [], updates: [] };
    out.i = {
      isButton: () => true, customId: `${learn.PREFIX}${id}:${act}`, inGuild: () => true, guildId: G, user: { id: user },
      memberPermissions: { has: () => perms },
      reply: async (p) => { out.replies.push(p); }, update: async (p) => { out.updates.push(p); }
    };
    return out;
  };
  const idsOf = (payload) => payload.components[0].components.map((b) => b.data.custom_id.split(':')[2]);
  const ensureSettings = async (cfg) => {
    const [row] = await db.GuildSettings.findOrCreate({ where: { guildId: G } });
    mc.write(row, 'images', { enabled: true, learn: true, memory: false, ...cfg }); row.modLogChannelId = 'MODLOG'; row.automodEnabled = true; await row.save();
    return row;
  };

  await test('learning: offsets move by small bounded steps; the threshold of a category follows them', async () => {
    assert.strictEqual(learn.nextOffset(0, 'bad'), 0.02); assert.strictEqual(learn.nextOffset(0, 'ok'), -0.01);
    let o = 0; for (let k = 0; k < 20; k++) o = learn.nextOffset(o, 'bad'); assert.strictEqual(o, 0.1, 'at most +0.1');
    o = 0; for (let k = 0; k < 20; k++) o = learn.nextOffset(o, 'ok'); assert.strictEqual(o, -0.05, 'at least −0.05');
    const on = { ...mc.read({}, 'images'), enabled: true };
    assert.strictEqual(on.learn, true, 'answers on by default'); assert.strictEqual(on.memory, false, 'the memory is opt-in');
    assert.strictEqual(imageMod.thresholdFor(on, 'sexual'), 0.6);
    assert.strictEqual(imageMod.thresholdFor({ ...on, calib: { sexual: 0.1 } }, 'sexual'), 0.7);
    assert.strictEqual(imageMod.thresholdFor({ ...on, calib: { violence: -0.05 } }, 'violence'), 0.65, 'CLIP\'s own steps');
    assert.strictEqual(imageMod.verdict({ ...on, calib: { sexual: 0.1 } }, { sexual: 0.65 }), null, 'after mistakes 0.65 is let through');
    assert.strictEqual(imageMod.verdict({ ...on, calib: { sexual: -0.05 } }, { sexual: 0.57 })?.key, 'sexual', 'after confirmations 0.57 counts');
  });

  await test('learning: a removal posts «Верно / Ошибка / Посмотреть» to the mod-log; only moderators answer, once; the threshold moves', async () => {
    imageMod._test.cache.clear(); imageMod._test.hourly.clear(); learn._test.hourly.clear(); posted.length = 0;
    const settings = await ensureSettings({ sexual: false, violence: true, selfHarm: false });
    const x = modlogMessage(['blue']);
    const v = await imageMod.scan(x.m, settings);
    assert.strictEqual(v?.key, 'violence'); assert(x.log.deleted);
    assert.strictEqual(posted.length, 1, 'one question in the mod-log');
    assert.deepStrictEqual(idsOf(posted[0]), ['ok', 'bad', 'show']);
    assert(/ИИ удалил картинку/.test(posted[0].embeds[0].data.title) && /70%/.test(posted[0].embeds[0].data.description), 'the score and the threshold');
    const ev = await db.ImageModEvent.findOne({ order: [['id', 'DESC']] });
    assert.strictEqual(ev.category, 'violence'); assert(ev.hashes && ev.hashes.split(':').length >= 4, 'fingerprints for the ban/allow buttons');
    assert.strictEqual(ev.emb, null, 'no CLIP numbers without «Память примеров»');
    // not a moderator
    const no = press(ev.id, 'bad', { perms: false }); await learn.handleLearnButton(no.i);
    assert(/Управлять сообщениями/.test(no.replies[0].embeds[0].data.description)); assert.strictEqual((await ev.reload()).verdict, null);
    // «Посмотреть»: the picture from memory, as a spoiler, only to the one who asked
    const sh = press(ev.id, 'show'); await learn.handleLearnButton(sh.i);
    assert(sh.replies[0].files?.[0]?.name === 'SPOILER_picture.jpg' && sh.replies[0].flags);
    // «Ошибка»: the threshold goes up, the message offers to allow the picture
    const metrics = require('../bot/utils/aiMetrics');
    const before = metrics.snapshot().ai_image_false_removal_total || 0;
    const bad = press(ev.id, 'bad'); await learn.handleLearnButton(bad.i);
    assert.strictEqual((await ev.reload()).verdict, 'bad'); assert.strictEqual(ev.decidedBy, 'MOD1');
    assert.strictEqual(ev.removed, true);
    assert.strictEqual(metrics.snapshot().ai_image_false_removal_total, before + 1);
    assert.strictEqual((await learn.offsets(G)).violence, 0.02);
    assert.deepStrictEqual(idsOf(bad.updates[0]), ['allow', 'show'], 'no memory button while the memory is off');
    assert(/теперь 72%/.test(bad.updates[0].embeds[0].data.description), 'the new threshold');
    const again = press(ev.id, 'ok', { user: 'MOD2' }); await learn.handleLearnButton(again.i);
    assert(/уже ответили/.test(again.replies[0].embeds[0].data.description)); assert.strictEqual((await learn.offsets(G)).violence, 0.02, 'counted once');
    // «Добавить в разрешённые»: by the stored fingerprints — the next copy is let through
    const al = press(ev.id, 'allow'); await learn.handleLearnButton(al.i);
    assert.strictEqual(al.updates.length, 1); assert.deepStrictEqual(al.updates[0].components[0].components[0].data.disabled, true);
    assert.strictEqual(await db.BannedImage.count({ where: { guildId: G, kind: 'allow', addedBy: 'MOD1' } }), 1);
    imageBans._test.cache.clear(); imageMod._test.cache.clear();
    const copy = modlogMessage(['blue']); assert.strictEqual(await imageMod.scan(copy.m, settings), null, 'allowed now'); assert(!copy.log.deleted);
    const twice = press(ev.id, 'allow'); await learn.handleLearnButton(twice.i); assert(/уже сделано/.test(twice.replies[0].embeds[0].data.description));
    // the picture is kept only in memory: gone, «Посмотреть» says so
    learn._test.previews.clear();
    const gone = press(ev.id, 'show'); await learn.handleLearnButton(gone.i); assert(/6 часов/.test(gone.replies[0].embeds[0].data.description));
    await db.BannedImage.destroy({ where: { guildId: G } }); imageBans._test.cache.clear();
  });

  await test('learning: the AI channel — members post pictures, no warnings; they vote, a moderator approves, the log records it', async () => {
    imageMod._test.cache.clear(); learn._test.hourly.clear(); learn._test.hourlyChannel.clear(); posted.length = 0; await learn.reset(G);
    const LC = '200000000000000001'; const LL = '200000000000000002';
    const settings = await ensureSettings({ sexual: false, violence: true, selfHarm: false, learnChannelId: LC, learnLogChannelId: LL });
    const inLog = [];
    const fetchCh = async (id) => {
      if (id === LL) return { isTextBased: () => true, send: async (p) => { inLog.push(p); return { id: 'G' }; } };
      if (id === 'MODLOG') return { isTextBased: () => true, send: async (p) => { if (p.components) posted.push(p); return { id: 'M' }; } };
      return null;
    };
    const post = (pics, { nsfw = false } = {}) => {
      const x = message(pics); const cards = [];
      x.m.channelId = LC; x.m.guild.channels.fetch = fetchCh;
      x.m.reply = async (p) => { cards.push({ how: 'reply', p }); return { id: 'R' }; };
      x.m.channel = { nsfw, send: async (p) => { if (p.components) cards.push({ how: 'send', p }); else x.log.notices.push(p); return { id: 'S' }; } };
      return { ...x, cards };
    };
    const realHV = automod.handleViolation; let violations = 0; automod.handleViolation = async (...x) => { violations++; return realHV(...x); };
    // a picture the AI flags: it stays for everyone, no warning, a question under it
    const a = post(['blue']);
    const v = await imageMod.scan(a.m, settings);
    assert.strictEqual(v?.key, 'violence'); assert(!a.log.deleted, 'stays visible to everyone');
    assert.strictEqual(a.log.notices.length, 0, 'no warning in the channel'); assert.strictEqual(posted.length, 0, 'nothing in the mod-log');
    assert.strictEqual(violations, 0, 'no punishment');
    assert.strictEqual(a.cards.length, 1); assert.strictEqual(a.cards[0].how, 'reply', 'a reply under the picture');
    const card = a.cards[0].p;
    assert(/нарушением — верно\?/.test(card.embeds[0].data.title));
    assert.deepStrictEqual(card.components.map((r) => r.components.map((b) => b.data.custom_id.split(':')[2])), [['vok', 'vbad', 'show'], ['ok', 'bad']]);
    assert(/Голоса участников: Верно — 0 · Ошибка — 0/.test(card.embeds[0].data.description));
    const ev = await db.ImageModEvent.findOne({ order: [['id', 'DESC']] }); assert.strictEqual(ev.flagged, true);
    // even a moderator's picture is answered (the channel is for teaching)
    const kept = post(['blue']); kept.m.member.permissions.has = () => true; imageMod._test.cache.clear();
    await imageMod.scan(kept.m, settings); assert(!kept.log.deleted); assert.strictEqual(kept.cards[0]?.how, 'reply', 'a reply under it');
    // 18+ is removed quietly outside an age-restricted channel (a new message with the question), kept in an 18+ one
    const s18on = await ensureSettings({ sexual: true, violence: true, selfHarm: false, learnChannelId: LC, learnLogChannelId: LL }); imageMod._test.cache.clear(); learn._test.hourly.clear();
    const r1 = post(['red']); assert.strictEqual((await imageMod.scan(r1.m, s18on))?.key, 'sexual'); assert(r1.log.deleted, '18+ removed'); assert.strictEqual(r1.cards[0]?.how, 'send');
    const r2 = post(['red'], { nsfw: true }); await imageMod.scan(r2.m, s18on); assert(!r2.log.deleted, 'kept in an 18+ channel'); assert.strictEqual(r2.cards[0]?.how, 'reply');
    assert.strictEqual(violations, 0, 'no punishment for 18+ either'); automod.handleViolation = realHV;
    await ensureSettings({ sexual: false, violence: true, selfHarm: false, learnChannelId: LC, learnLogChannelId: LL });
    // a fine picture stays and gets «the AI thinks it's fine — right?»
    const fine = post(['green']); assert.strictEqual(await imageMod.scan(fine.m, settings), null);
    assert(!fine.log.deleted); assert(/нормальной — верно\?/.test(fine.cards[0].p.embeds[0].data.title) && /Больше всего похожа на/.test(fine.cards[0].p.embeds[0].data.description));
    const evFine = await db.ImageModEvent.findOne({ order: [['id', 'DESC']] }); assert.strictEqual(evFine.flagged, false); assert.strictEqual(evFine.category, 'violence');

    const guild = a.m.guild;
    const inCh = (id, act, o = {}) => { const p = press(id, act, o); Object.assign(p.i, { channelId: LC, channel: { nsfw: false }, guild, message: { id: 'S' } }); return p; };
    const flush = () => new Promise((r) => setImmediate(r));
    // members vote; change the vote; the same vote twice is refused
    const v1 = inCh(ev.id, 'vbad', { perms: false, user: 'U1' }); await learn.handleLearnButton(v1.i);
    assert(/Ошибка — 1/.test(v1.updates[0].embeds[0].data.description), 'counted');
    await learn.handleLearnButton(inCh(ev.id, 'vok', { perms: false, user: 'U2' }).i);
    const v3 = inCh(ev.id, 'vok', { perms: false, user: 'U1' }); await learn.handleLearnButton(v3.i);
    assert(/Верно — 2 · Ошибка — 0/.test(v3.updates[0].embeds[0].data.description), 'the vote changed');
    const v4 = inCh(ev.id, 'vok', { perms: false, user: 'U1' }); await learn.handleLearnButton(v4.i); assert(/уже учтён/.test(v4.replies[0].embeds[0].data.description));
    assert.deepStrictEqual(await learn.votesOf(ev.id), { ok: 2, bad: 0 });
    await flush(); assert(inLog.length >= 3 && /Голос изменён/.test(JSON.stringify(inLog)), 'votes in the learning log');
    // votes do not move the threshold; a member cannot approve, nor vote outside the channel
    assert.strictEqual((await learn.offsets(G)).violence, undefined);
    const no = inCh(ev.id, 'ok', { perms: false, user: 'U1' }); await learn.handleLearnButton(no.i); assert(/Утверждать/.test(no.replies[0].embeds[0].data.description)); assert.strictEqual((await ev.reload()).verdict, null);
    const out = press(ev.id, 'vok', { perms: false, user: 'U3' }); await learn.handleLearnButton(out.i); assert(/Управлять сообщениями/.test(out.replies[0].embeds[0].data.description));
    // a member may look at the removed picture (not 18+); a moderator approves
    const sh = inCh(ev.id, 'show', { perms: false, user: 'U1' }); await learn.handleLearnButton(sh.i); assert.strictEqual(sh.replies[0].files?.[0]?.name, 'SPOILER_picture.jpg');
    const ok = inCh(ev.id, 'ok'); await learn.handleLearnButton(ok.i);
    assert.strictEqual((await ev.reload()).verdict, 'ok'); assert.strictEqual((await learn.offsets(G)).violence, -0.01, 'the threshold moves on approval');
    assert(/утвердил\(а\) <@MOD1>/.test(ok.updates[0].embeds[0].data.description) && /\(нарушение\)/.test(ok.updates[0].embeds[0].data.description));
    await flush(); assert(/Ответ утверждён/.test(JSON.stringify(inLog)) && /Порог категории теперь 69%/.test(JSON.stringify(inLog)), 'the approval in the log');
    const late = inCh(ev.id, 'vbad', { perms: false, user: 'U3' }); await learn.handleLearnButton(late.i); assert(/закрыто/.test(late.replies[0].embeds[0].data.description));
    const ban = inCh(ev.id, 'ban', { perms: false, user: 'U1' }); await learn.handleLearnButton(ban.i); assert(/Утверждать/.test(ban.replies[0].embeds[0].data.description), 'follow-ups are for moderators');
    // a let-through picture approved as «Ошибка» — a missed violation — lowers the threshold; then «Добавить в запрет»
    const miss = inCh(evFine.id, 'bad'); await learn.handleLearnButton(miss.i);
    assert.strictEqual((await learn.offsets(G)).violence, -0.03, 'missed: −0.02');
    assert(/\(нарушение\)/.test(miss.updates[0].embeds[0].data.description));
    assert.deepStrictEqual(miss.updates[0].components[0].components.map((b) => b.data.custom_id.split(':')[2]), ['ban', 'show']);
    assert.strictEqual(learn.nextOffset(0, 'ok', false), 0, 'rightly let through: no change');
    // 18+ is shown to members only in an age-restricted channel
    await db.ImageModEvent.update({ category: 'sexual' }, { where: { id: ev.id } });
    const s18 = inCh(ev.id, 'show', { perms: false, user: 'U1' }); await learn.handleLearnButton(s18.i); assert(/18\+/.test(s18.replies[0].embeds[0].data.description) && !s18.replies[0].files);
    const s18n = inCh(ev.id, 'show', { perms: false, user: 'U1' }); s18n.i.channel = { nsfw: true }; await learn.handleLearnButton(s18n.i); assert(s18n.replies[0].files);
    // the panel journal
    const j = await learn.journal(G); const je = j.find((e) => e.id === ev.id); assert.deepStrictEqual([je.votes, je.verdict], [{ ok: 2, bad: 0 }, 'ok']);
    // removals in other channels still go to the mod-log, with the moderators' buttons
    imageMod._test.cache.clear(); learn._test.hourly.clear();
    const y = modlogMessage(['blue']); y.m.guild.channels.fetch = fetchCh;
    await imageMod.scan(y.m, settings); assert.strictEqual(posted.length, 1, 'the mod-log'); assert.deepStrictEqual(idsOf(posted[0]), ['ok', 'bad', 'show']);
    // «Учиться» off: the channel is left alone — no checks, no warnings
    imageMod._test.cache.clear();
    const offS = await ensureSettings({ sexual: false, violence: true, selfHarm: false, learn: false, learnChannelId: LC });
    const z = post(['blue']); assert.strictEqual(await imageMod.scan(z.m, offS), null); assert(!z.log.deleted && !z.cards.length);
    // votes are the person's data and are deleted with the event's age
    const ud = require('../bot/modules/userData');
    assert(ud.FIELDS.ImageModVote && ud.ERASE.ImageModVote === 'userId');
    await db.ImageModVote.update({ createdAt: new Date(Date.now() - 15 * 24 * 3600_000) }, { where: { eventId: ev.id }, silent: true });
    learn._test.resetPurge(); await learn._test.purge(); assert.strictEqual(await db.ImageModVote.count({ where: { eventId: ev.id } }), 0);
    await learn.reset(G); await ensureSettings({ learnChannelId: null, learnLogChannelId: null });
  });

  await test('learning: «Верно» lowers the threshold and offers «Добавить в запрет картинок»; the panel shows and resets it', async () => {
    imageMod._test.cache.clear(); learn._test.hourly.clear(); posted.length = 0; await learn.reset(G);
    const settings = await ensureSettings({ sexual: false, violence: true, selfHarm: false });
    await imageMod.scan(modlogMessage(['blue']).m, settings);
    const ev = await db.ImageModEvent.findOne({ order: [['id', 'DESC']] });
    const ok = press(ev.id, 'ok'); await learn.handleLearnButton(ok.i);
    assert.strictEqual((await learn.offsets(G)).violence, -0.01);
    assert.deepStrictEqual(idsOf(ok.updates[0]), ['ban', 'show']);
    const ban = press(ev.id, 'ban'); await learn.handleLearnButton(ban.i);
    assert.strictEqual(await db.BannedImage.count({ where: { guildId: G, kind: 'ban' } }), 1, 'banned by the fingerprints');
    imageBans._test.cache.clear(); imageMod._test.cache.clear();
    assert.strictEqual((await imageMod.scan(modlogMessage(['blue']).m, settings))?.key, 'banned');
    await db.BannedImage.destroy({ where: { guildId: G } }); imageBans._test.cache.clear();
    const t = await learn.table(G, mc.read(settings, 'images'));
    const row = t.find((r) => r.key === 'violence'); assert.deepStrictEqual([row.base, row.now, row.ok, row.on], [0.7, 0.69, 1, true]);
    // the hourly limit of questions
    learn._test.hourly.clear(); for (let k = 0; k < 30; k++) assert(learn._test.takeSlot('X'));
    assert.strictEqual(learn._test.takeSlot('X'), false, '30 an hour');
    // «Учиться на ответах модераторов» off: no question
    imageMod._test.cache.clear(); posted.length = 0;
    const off = await ensureSettings({ sexual: false, violence: true, selfHarm: false, learn: false });
    await imageMod.scan(modlogMessage(['blue']).m, off); assert.strictEqual(posted.length, 0);
    // old answers are deleted after 14 days
    await db.ImageModEvent.update({ createdAt: new Date(Date.now() - 15 * 24 * 3600_000) }, { where: { id: ev.id }, silent: true });
    learn._test.resetPurge(); await learn._test.purge(); assert.strictEqual(await db.ImageModEvent.count({ where: { id: ev.id } }), 0);
  });

  await test('learning: «Память примеров» (opt-in) — CLIP\'s numbers of a marked picture; a similar one is removed or let through', async () => {
    imageMod._test.cache.clear(); learn._test.hourly.clear(); posted.length = 0; await learn.reset(G);
    const settings = await ensureSettings({ sexual: false, violence: true, selfHarm: true, memory: true });
    await imageMod.scan(modlogMessage(['blue']).m, settings);
    const ev = await db.ImageModEvent.findOne({ order: [['id', 'DESC']] });
    assert(ev.emb, 'CLIP\'s numbers kept with the memory on'); assert.strictEqual(learn.fromB64(ev.emb).length, 512);
    const ok = press(ev.id, 'ok'); await learn.handleLearnButton(ok.i);
    assert.deepStrictEqual(idsOf(ok.updates[0]), ['ban', 'membad', 'show']);
    const mem = press(ev.id, 'membad'); const duplicate = press(ev.id, 'membad');
    await Promise.all([learn.handleLearnButton(mem.i), learn.handleLearnButton(duplicate.i)]);
    assert.strictEqual(mem.updates.length + duplicate.updates.length, 1, 'one action updates the review');
    assert.strictEqual(mem.replies.length + duplicate.replies.length, 1, 'the other action is already done');
    assert.deepStrictEqual(await learn.counts(G), { bad: 1, ok: 0 });
    const similar = await learn.remember(G, 'bad', ev.category, ev.emb, 'MOD2');
    assert.deepStrictEqual(similar, { ok: true, already: true });
    // gore off: the AI would let it through, the memory removes it
    imageMod._test.cache.clear();
    const noGore = await ensureSettings({ sexual: false, violence: false, selfHarm: true, memory: true });
    const x = modlogMessage(['blue']); const v = await imageMod.scan(x.m, noGore);
    assert(v?.memory && x.log.deleted, JSON.stringify(v)); assert(/похожа на отмеченную модераторами/.test(x.log.notices[0]));
    assert(learn.nearest(await learn.examples(G), learn.fromB64(ev.emb)).sim > 0.99);
    assert.strictEqual(learn.nearest(await learn.examples(G), labels.vectors.neutral[0].map((z) => z / Math.hypot(...labels.vectors.neutral[0]))), null, 'a different picture is not «the same»');
    // marked as fine: let through even with gore on
    await learn.forget(G); assert.deepStrictEqual(await learn.counts(G), { bad: 0, ok: 0 });
    assert.strictEqual((await ev.reload()).emb, null, 'forget clears the kept numbers too');
    imageMod._test.cache.clear(); learn._test.hourly.clear();
    await imageMod.scan(modlogMessage(['blue']).m, settings);
    const ev2 = await db.ImageModEvent.findOne({ order: [['id', 'DESC']] });
    await learn.handleLearnButton(press(ev2.id, 'bad').i);
    const mk = press(ev2.id, 'memok'); await learn.handleLearnButton(mk.i); assert.deepStrictEqual(await learn.counts(G), { bad: 0, ok: 1 });
    imageMod._test.cache.clear();
    const y = modlogMessage(['blue']); assert.strictEqual(await imageMod.scan(y.m, settings), null); assert(!y.log.deleted);
    // memory off: the button says so
    await ensureSettings({ sexual: false, violence: true, memory: false });
    const ev3 = await db.ImageModEvent.create({ guildId: G, category: 'violence', score: 0.9, threshold: 0.7, verdict: 'ok', decidedBy: 'MOD1', emb: ev2.emb });
    const r = press(ev3.id, 'membad'); await learn.handleLearnButton(r.i); assert(/выключена/.test(r.replies[0].embeds[0].data.description));
    // the person's data: their removed pictures' records are in the export and erased on request
    const ud = require('../bot/modules/userData');
    assert(ud.FIELDS.ImageModEvent && ud.ERASE.ImageModEvent === 'userId' && ud.FIELDS.ImageModExample);
    await learn.forget(G); await learn.reset(G);
  });

  await test('learning: the panel shows the thresholds and the memory, saves the switches, resets and forgets', async () => {
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
    app.use((q, s, nx) => { q.user = { id: '100000000000000009', username: 'admin' }; q.access = { full: true, scopes: new Set(), reason: 'owner' }; s.locals.user = q.user; s.locals.guilds = []; s.locals.access = { full: true, scopes: [] }; nx(); });
    app.use('/dashboard', require('../web/routes/dashboard'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/${G}`;
    try {
      await learn.adjust(G, 'violence', 'bad'); await learn.adjust(G, 'violence', 'bad');
      const html = await (await fetch(`${base}/automod`)).text();
      assert(/id="learn"/.test(html) && /name="img_learn"/.test(html) && /name="img_memory"/.test(html), 'the block and the switches');
      assert(/74%/.test(html) && /\+4 п\./.test(html), 'violence 0.7 + 0.04');
      const r = await fetch(`${base}/automod`, { method: 'POST', body: new URLSearchParams({ img_enabled: 'on', img_violence: 'on', img_memory: 'on', automodAction: 'delete' }), redirect: 'manual' });
      assert.strictEqual(r.status, 302);
      const cfg = mc.read(await db.GuildSettings.findOne({ where: { guildId: G } }), 'images');
      assert.deepStrictEqual([cfg.learn, cfg.memory], [false, true]);
      assert(/name="img_learnChannel"/.test(html) && /name="img_learnLog"/.test(html) && /Последние проверки/.test(html), 'the AI channel, the log and the journal');
      await fetch(`${base}/automod`, { method: 'POST', body: new URLSearchParams({ img_enabled: 'on', img_learnChannel: '200000000000000001', img_learnLog: 'junk', automodAction: 'delete' }), redirect: 'manual' });
      const c2 = mc.read(await db.GuildSettings.findOne({ where: { guildId: G } }), 'images');
      assert.deepStrictEqual([c2.learnChannelId, c2.learnLogChannelId], ['200000000000000001', null]);
      await fetch(`${base}/automod/learn/reset`, { method: 'POST', body: new URLSearchParams({ category: 'violence' }), redirect: 'manual' });
      assert.deepStrictEqual(await learn.offsets(G), {});
      await db.ImageModExample.create({ guildId: G, kind: 'bad', category: 'violence', emb: learn.toB64(new Array(512).fill(0)) });
      await db.ImageModExample.create({ guildId: '999', kind: 'bad', category: 'violence', emb: learn.toB64(new Array(512).fill(0)) });
      await fetch(`${base}/automod/learn/forget`, { method: 'POST', redirect: 'manual' });
      assert.strictEqual(await db.ImageModExample.count({ where: { guildId: G } }), 0);
      assert.strictEqual(await db.ImageModExample.count({ where: { guildId: '999' } }), 1, 'another server\'s memory stays');
    } finally { srv.close(); }
  });

  await test('ban picture keypoints: the thread keeps at most MAX_KNOWN, the least recently used go and free their memory', async () => {
    const W = require('../bot/modules/imageKeypointsWorker');
    const freed = []; const fake = (id) => ({ des: { delete: () => freed.push(id) }, q: { delete: () => {} } });
    W._known.clear();
    for (let i = 1; i <= W.MAX_KNOWN + 5; i++) W._known.set(i, fake(i));
    W._touch(1); // used just now: stays
    W._trim();
    assert(W._known.size === W.MAX_KNOWN && W._known.has(1) && !W._known.has(2) && freed.length === 5, 'trimmed ' + W._known.size + ' freed ' + freed);
    W._known.clear();
  });
  await test('regions: whole and corners as before; a long picture also on a fill and in overlapping squares along it', async () => {
    const R = require('../bot/utils/imageRegions');
    const sq = R.regionsOf(300, 300, 'clip');
    assert.deepStrictEqual(sq.map((r) => r.at), [0], 'a small square: once');
    const big = R.regionsOf(900, 900, 'clip');
    assert.deepStrictEqual(big.map((r) => r.at), [0, 1, 2, 3, 4], 'a big square: whole and four corners, as before');
    const banner = R.regionsOf(590, 200, 'clip');
    assert.strictEqual(banner[0].at, 0); assert(banner.some((r) => r.fit === 'pad' && r.at === 'вся картинка'), 'the banner whole on a fill');
    const strips = banner.filter((r) => typeof r.at === 'string' && r.at !== 'вся картинка');
    assert.strictEqual(strips[0].at, 'левый край'); assert.strictEqual(strips[strips.length - 1].at, 'правый край');
    let x = 0; for (const s of strips) { assert(s.r[0] <= x, 'no gap between the squares'); x = s.r[0] + s.r[2]; } assert.strictEqual(x, 590, 'to the right end');
    const tall = R.stripsOf(400, 6000, 1.6);
    assert.strictEqual(tall.length, R.MAX_STRIPS, 'a very long screenshot: at most six pieces'); assert.strictEqual(tall[0].name, 'верх'); assert.strictEqual(tall[5].name, 'низ');
    assert.strictEqual(tall[5].r[1] + tall[5].r[3], 6000, 'to the bottom'); tall.slice(1).forEach((s, i) => assert(s.r[1] < tall[i].r[1] + tall[i].r[3], 'the pieces overlap'));
    assert.deepStrictEqual(R.stripsOf(900, 40, 1.6), [], 'a thin line is not cut');
    assert.deepStrictEqual(R.regionsOf(1800, 450, 'nsfw').map((r) => r.at), [0, 1, 2, 3, 4], 'NSFWJS: no fill (it sees the whole stretched), no squares (measured: nothing new, one false)');
    assert.strictEqual(R.placeName(2), 'правый верхний угол'); assert.strictEqual(R.placeName('левый край'), 'левый край');
  });

  await test('the 18+ network on ONNX Runtime answers as on TensorFlow.js; IMAGE_MOD_NSFW_ONNX=off keeps the old way', async () => {
    const W = require('../bot/modules/imageModWorker')._test;
    assert(fs.existsSync(W.ONNX_FILE), 'the converted network is in the repository');
    const a = await W.loadOnnx(); const b = await W.loadTfjs();
    assert.strictEqual(a.kind, 'onnx'); assert.strictEqual(b.kind, 'tfjs');
    assert.strictEqual(a.backend, require('../bot/utils/onnx').runtime().native ? 'native' : 'wasm');
    assert.strictEqual(b.backend, 'tfjs');
    const c = createCanvas(300, 200); const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 300, 200); g.addColorStop(0, '#d9a07a'); g.addColorStop(1, '#3a6ea5'); x.fillStyle = g; x.fillRect(0, 0, 300, 200);
    x.fillStyle = '#f2c9a0'; x.beginPath(); x.arc(150, 100, 60, 0, 7); x.fill();
    for (const buf of [PICS.red, PICS.blue, c.toBuffer('image/png')]) {
      for (const v of await imageMod._test.views(buf)) {
        const p = await a.classify(v.w, v.h, v.rgb); const q = await b.classify(v.w, v.h, v.rgb);
        assert.deepStrictEqual(Object.keys(p), W.CLASSES);
        for (const k of W.CLASSES) assert(Math.abs(p[k] - q[k]) < 0.001, `${k}: ${p[k]} vs ${q[k]}`);
      }
    }
    const old = process.env.IMAGE_MOD_NSFW_ONNX; process.env.IMAGE_MOD_NSFW_ONNX = 'off';
    try {
      delete require.cache[require.resolve('../bot/modules/imageModWorker')];
      assert.strictEqual((await require('../bot/modules/imageModWorker')._test.load()).kind, 'tfjs');
    } finally { if (old === undefined) delete process.env.IMAGE_MOD_NSFW_ONNX; else process.env.IMAGE_MOD_NSFW_ONNX = old; delete require.cache[require.resolve('../bot/modules/imageModWorker')]; }
  });

  imageText._test.setRead(realRead); imageText._test.stop();
  imageClip._test.setEmbed(realClip); imageVit._test.setLook(realVit); fs.rmSync(clipDir, { recursive: true, force: true });
  results.forEach((r) => console.log(r));
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await db.sequelize.close().catch(() => {});
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(failed ? 1 : 0);
})();
