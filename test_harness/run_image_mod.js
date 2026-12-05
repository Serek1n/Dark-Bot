// «Автомодерация» → «Картинки (ИИ)» (bot/modules/imageMod.js): what is sent to the model, the verdict by sensitivity and
// category, the exceptions, the cache, the limits and the errors — with the OpenAI API and Discord's CDN replaced.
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
  const { createCanvas } = require('@napi-rs/canvas');
  const png = (color, w = 900, h = 600) => { const c = createCanvas(w, h); const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, w, h); return c.toBuffer('image/png'); };
  const PICS = { red: png('#ff0000'), blue: png('#0000ff', 300, 300), green: png('#00ff00', 40, 40) };
  // what the «model» answers for each picture (by its main colour), and what was sent to it
  const SCORES = { red: { sexual: 0.92, 'violence/graphic': 0.02 }, blue: { sexual: 0.05, 'violence/graphic': 0.7 }, green: { sexual: 0.4, 'self-harm': 0.1 } };
  const sent = []; const downloaded = []; let apiError = null;
  const colourOf = async (jpeg) => {
    const { loadImage } = require('@napi-rs/canvas'); const img = await loadImage(jpeg); const c = createCanvas(img.width, img.height); c.getContext('2d').drawImage(img, 0, 0);
    const [r, g, b] = c.getContext('2d').getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data;
    return { colour: r > 200 && g < 80 ? 'red' : b > 200 && r < 80 ? 'blue' : 'green', w: img.width, h: img.height };
  };
  axios.get = async (url) => { downloaded.push(url); const name = /\/(\w+)\.png/.exec(url)[1]; if (!PICS[name]) throw Object.assign(new Error('404'), { response: { status: 404 } }); return { data: PICS[name] }; };
  axios.post = async (url, body, opts) => {
    if (apiError) throw apiError;
    const data = body.input[0].image_url.url; assert(data.startsWith('data:image/jpeg;base64,'), 'a JPEG data URL');
    const info = await colourOf(Buffer.from(data.split(',')[1], 'base64'));
    sent.push({ url, model: body.model, auth: opts.headers.Authorization, keys: Object.keys(body), ...info });
    return { data: { results: [{ flagged: true, category_scores: SCORES[info.colour] }] } };
  };
  process.env.OPENAI_API_KEY = 'sk-test';
  const imageMod = require('../bot/modules/imageMod');
  const automod = require('../bot/modules/automod');
  const mc = require('../bot/utils/moduleConfig');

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
    return { m, log };
  };
  const settingsWith = (cfg, extra = {}) => { const s = { automodEnabled: true, automodAction: 'delete', automodMuteMinutes: 10, automodRules: '{}', ...extra }; mc.write(s, 'images', { enabled: true, ...cfg }); return s; };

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
    assert.strictEqual(imageMod.verdict(on, { 'violence/graphic': 0.9 }, { nsfwChannel: true }).key, 'violence', 'gore is checked everywhere');
    assert.strictEqual(imageMod.verdict(on, { 'self-harm/intent': 0.7 }).key, 'selfHarm');
    assert.strictEqual(imageMod.verdict({ ...on, sexual: false }, { sexual: 0.99 }), null);
    assert.strictEqual(imageMod.verdict(on, { sexual: 0.7, 'violence/graphic': 0.9 }).key, 'violence', 'the worst one');
  });

  await test('a bad picture: made small, sent to the moderation API, the message removed through automod with the reason', async () => {
    const { m, log } = message(['red']);
    const v = await imageMod.scan(m, settingsWith({}));
    assert.strictEqual(v?.key, 'sexual', JSON.stringify(v));
    assert(log.deleted, 'deleted'); assert(/картинка 18\+ \(ИИ, 92%\)/.test(log.notices[0]), log.notices[0]);
    const s = sent.at(-1);
    assert(s.url === 'https://api.openai.com/v1/moderations' && s.model === 'omni-moderation-latest' && s.auth === 'Bearer sk-test', JSON.stringify(s));
    assert.deepStrictEqual(s.keys, ['model', 'input'], 'only the picture is sent — no text, author or server');
    assert(s.w === 512 && s.h === 341, `made small: ${s.w}×${s.h}`);
    assert(downloaded.at(-1).startsWith('https://media.discordapp.net/'), 'from Discord\'s CDN');
    const cases = await db.ModLog.findAll({ where: { guildId: G, action: 'automod' } });
    assert(cases.some((c) => /картинка 18\+/.test(c.reason)), 'a case in the log');
  });

  await test('a fine picture stays; the same picture is checked once (cache by its bytes)', async () => {
    const before = sent.length;
    const { m, log } = message(['green']);
    assert.strictEqual(await imageMod.scan(m, settingsWith({})), null); assert(!log.deleted);
    const { m: m2 } = message(['green']);
    await imageMod.scan(m2, settingsWith({}));
    assert.strictEqual(sent.length, before + 1, 'the second time from the cache');
    assert(sent.at(-1).w === 40, 'a small picture is not made bigger');
  });

  await test('exceptions: moderators, ignored channels and roles, the rule\'s own channels; off, no automod or no key — nothing is sent', async () => {
    const before = sent.length;
    const cases = [
      [message(['blue'], { member: { permissions: { has: (p) => p === 'ManageMessages' }, roles: { cache: new Map() } } }).m, settingsWith({})],
      [message(['blue'], { channelId: 'SKIP' }).m, settingsWith({}, { automodIgnoredChannels: '["SKIP"]' })],
      [message(['blue']).m, settingsWith({}, { automodRules: JSON.stringify({ images: { ch: ['C1'] } }) })],
      [message(['blue']).m, settingsWith({ enabled: false })],
      [message(['blue']).m, settingsWith({}, { automodEnabled: false })],
      [message(['blue'], { author: { id: 'B', bot: true } }).m, settingsWith({})]
    ];
    for (const [m, s] of cases) assert.strictEqual(await imageMod.scan(m, s), null);
    const key = process.env.OPENAI_API_KEY; delete process.env.OPENAI_API_KEY; process.env.IMAGE_MOD_ENGINE = 'openai';
    try { assert.strictEqual(await imageMod.scan(message(['blue']).m, settingsWith({})), null); assert.strictEqual(imageMod.status().configured, false); } finally { process.env.OPENAI_API_KEY = key; delete process.env.IMAGE_MOD_ENGINE; }
    assert.strictEqual(sent.length, before, 'nothing was sent');
    assert.strictEqual(downloaded.filter((u) => /blue/.test(u)).length, 0, 'nothing was even downloaded');
  });

  await test('the rule\'s own punishment applies (a mute for pictures while the common one is delete)', async () => {
    const mod = require('../bot/modules/moderation'); const real = mod.muteMember; const muted = [];
    mod.muteMember = async (g, mem, ms) => { muted.push(ms); };
    try {
      const { m } = message(['blue']); m.member.id = m.author.id;
      const v = await imageMod.scan(m, settingsWith({}, { automodRules: JSON.stringify({ images: { action: 'mute', mute: 60 } }) }));
      assert.strictEqual(v.key, 'violence'); assert.deepStrictEqual(muted, [60 * 60000]);
    } finally { mod.muteMember = real; }
  });

  await test('only pictures from Discord\'s CDN, at most 4 a message; link previews only with «links»', async () => {
    const att = (name, url, type = 'image/png') => [name, { name, contentType: type, size: 10, url, proxyURL: url }];
    const m = { attachments: new Map([att('a.png', 'https://evil.example/a.png'), att('b.txt', 'https://cdn.discordapp.com/b.txt', 'text/plain'), att('c.png', 'http://cdn.discordapp.com/c.png'), ...['1', '2', '3', '4', '5'].map((i) => att(`${i}.png`, `https://cdn.discordapp.com/${i}.png`))]), embeds: [{ image: { proxyURL: 'https://images-ext-1.discordapp.net/x.png' }, thumbnail: { proxyURL: 'https://other.host/y.png' } }] };
    assert.deepStrictEqual(imageMod.picturesOf(m).map((p) => p.url), ['1', '2', '3', '4'].map((i) => `https://cdn.discordapp.com/${i}.png`));
    assert.deepStrictEqual(imageMod.picturesOf(m, { attachments: false, embeds: true }).map((p) => p.url), ['https://images-ext-1.discordapp.net/x.png']);
    assert.strictEqual(imageMod.picturesOf({ attachments: new Map([att('big.png', 'https://cdn.discordapp.com/big.png')].map(([k, v]) => [k, { ...v, size: 50 * 1024 * 1024 }])), embeds: [] }).length, 0, 'over 10 MB');
  });

  await test('errors: the picture is let through, the panel shows why (a key that does not fit, a country OpenAI does not serve)', async () => {
    imageMod._test.cache.clear();
    apiError = Object.assign(new Error('x'), { response: { status: 403, data: { error: { code: 'unsupported_country_region_territory', message: 'Country, region, or territory not supported' } } } });
    const { m, log } = message(['red']);
    assert.strictEqual(await imageMod.scan(m, settingsWith({})), null); assert(!log.deleted, 'let through');
    assert(/OPENAI_BASE_URL/.test(imageMod.status().lastError), imageMod.status().lastError);
    apiError = Object.assign(new Error('x'), { response: { status: 401, data: {} } });
    await imageMod.scan(message(['red']).m, settingsWith({}));
    assert(/не подходит \(401\)/.test(imageMod.status().lastError));
    apiError = null;
    await imageMod.scan(message(['red']).m, settingsWith({}));
    assert.strictEqual(imageMod.status().lastError, null, 'a working call clears it');
    process.env.OPENAI_BASE_URL = 'https://gw.example/v1/';
    imageMod._test.cache.clear(); await imageMod.scan(message(['red']).m, settingsWith({}));
    assert.strictEqual(sent.at(-1).url, 'https://gw.example/v1/moderations', 'a gateway'); delete process.env.OPENAI_BASE_URL;
  });

  await test('limits: pictures an hour per server; a full queue lets pictures through', async () => {
    process.env.IMAGE_MOD_PER_HOUR = '2'; imageMod._test.hourly.clear();
    try {
      assert(imageMod._test.takeQuota('Q') && imageMod._test.takeQuota('Q') && !imageMod._test.takeQuota('Q'));
      assert(imageMod._test.takeQuota('Q2'), 'per server');
      assert(imageMod._test.takeQuota('Q', Date.now() + 3600_001), 'a new hour');
    } finally { delete process.env.IMAGE_MOD_PER_HOUR; imageMod._test.hourly.clear(); }
    process.env.IMAGE_MOD_PARALLEL = '1'; process.env.IMAGE_MOD_QUEUE = '1'; imageMod._test.cache.clear();
    let release; const gate = new Promise((r) => { release = r; }); const realPost = axios.post; let calls = 0;
    axios.post = async (...a) => { calls++; await gate; return realPost(...a); };
    try {
      const dropped = imageMod.status().dropped;
      const runs = ['red', 'blue', 'green'].map((c) => imageMod.scan(message([c]).m, settingsWith({})));
      await new Promise((r) => setTimeout(r, 200));
      assert.strictEqual(calls, 1, 'one at a time');
      release(); await Promise.all(runs);
      assert.strictEqual(imageMod.status().dropped, dropped + 1, 'the third did not fit the queue');
    } finally { axios.post = realPost; delete process.env.IMAGE_MOD_PARALLEL; delete process.env.IMAGE_MOD_QUEUE; }
  });

  await test('link previews: an edit that adds a preview is checked only with «links» on', async () => {
    imageMod._test.cache.clear();
    const mk = () => { const { m, log } = message([]); m.embeds = [{ image: { proxyURL: 'https://images-ext-1.discordapp.net/p/red.png' } }]; return { m, log }; };
    const a = mk(); assert.strictEqual(await imageMod.onUpdate({ embeds: [] }, a.m, settingsWith({})), null); assert(!a.log.deleted, 'off by default');
    const b = mk(); assert.strictEqual((await imageMod.onUpdate({ embeds: [] }, b.m, settingsWith({ links: true }))).key, 'sexual'); assert(b.log.deleted);
    const c = mk(); assert.strictEqual(await imageMod.onUpdate({ embeds: c.m.embeds }, c.m, settingsWith({ links: true })), null, 'no new preview');
  });

  await test('the engine: OpenAI with a key, the built-in network without one or by IMAGE_MOD_ENGINE; it knows 18+ only', async () => {
    assert.strictEqual(imageMod.engine(), 'openai');
    process.env.IMAGE_MOD_ENGINE = 'local';
    try {
      assert.strictEqual(imageMod.engine(), 'local');
      const st = imageMod.status();
      assert.strictEqual(st.configured, true, 'the packages are installed'); assert.deepStrictEqual(st.categories, ['sexual', 'suggestive']);
      assert.strictEqual(imageMod.activeFor(settingsWith({ sexual: false, violence: true, selfHarm: true })), null, 'nothing it can see is on');
      assert(imageMod.activeFor(settingsWith({ sexual: true, violence: false, selfHarm: false })));
    } finally { delete process.env.IMAGE_MOD_ENGINE; }
    const key = process.env.OPENAI_API_KEY; delete process.env.OPENAI_API_KEY;
    try { assert.strictEqual(imageMod.engine(), 'local'); } finally { process.env.OPENAI_API_KEY = key; }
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
    process.env.IMAGE_MOD_ENGINE = 'local'; imageMod._test.cache.clear(); imageMod._test.hourly.clear();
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
      const ok = message(['blue']); assert.strictEqual(await imageMod.scan(ok.m, settingsWith({ violence: true })), null, 'violence is not seen locally');
      assert(!ok.log.deleted);
      assert.strictEqual(jobs.length, 10, 'from 300 px: whole and in four parts');
      assert.strictEqual(sent.length, before, 'nothing went to OpenAI');
      await imageMod.scan(message(['red']).m, settingsWith({})); assert.strictEqual(jobs.length, 10, 'the cache');
    } finally { imageMod._test.setLocalClassifier(old); delete process.env.IMAGE_MOD_ENGINE; imageMod._test.cache.clear(); }
  });

  await test('a big screenshot: a small bad part is found in one of the four parts', async () => {
    process.env.IMAGE_MOD_ENGINE = 'local'; imageMod._test.cache.clear(); imageMod._test.hourly.clear();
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
    } finally { imageMod._test.setLocalClassifier(old); delete process.env.IMAGE_MOD_ENGINE; imageMod._test.cache.clear(); delete PICS.shot; }
  });

  await test('the built-in network for real: loads in its thread, answers with its five classes', async () => {
    const old = imageMod._test.setLocalClassifier(null); imageMod._test.setLocalClassifier(old);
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

  await test('banned pictures: copies (recompressed, resized, captioned, on bars) are removed, other pictures stay', async () => {
    const original = meme(42);
    const r = await imageBans.ban(G, original.toBuffer('image/png'), 'MOD');
    assert(r.ok && !r.already);
    assert.strictEqual((await imageBans.ban(G, (await original.encode('jpeg', 60)), 'MOD')).already, true, 'the same picture twice is one entry');
    const W = original.width; const H = original.height;
    const copies = {
      jpeg: await original.encode('jpeg', 35),
      half: (await copyOf({ width: W / 2, height: H / 2 }, (x) => x.drawImage(original, 0, 0, W / 2, H / 2))).toBuffer('image/png'),
      caption: (await copyOf(original, (x) => { x.drawImage(original, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, H * 0.85, W, H * 0.15); x.fillStyle = '#000'; x.font = 'bold 50px sans-serif'; x.fillText('КТО ЭТО', 20, H * 0.97); })).toBuffer('image/png'),
      bars: (await copyOf({ width: W, height: H * 1.3 }, (x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, W, H * 1.3); x.drawImage(original, 0, H * 0.15); })).toBuffer('image/png'),
      crop: (await copyOf({ width: W * 0.9, height: H * 0.9 }, (x) => x.drawImage(original, W * 0.05, H * 0.05, W * 0.9, H * 0.9, 0, 0, W * 0.9, H * 0.9))).toBuffer('image/png')
    };
    const before = sent.length;
    for (const [name, buf] of Object.entries(copies)) {
      PICS[name] = buf;
      const m = message([name]);
      // the AI check is off and has no key: the list works on its own
      const v = await imageMod.scan(m.m, settingsWith({ enabled: false }));
      assert.strictEqual(v?.key, 'banned', name); assert(m.log.deleted, name + ' removed');
    }
    for (let seed = 1; seed <= 25; seed++) {
      PICS['other' + seed] = meme(seed * 977 + 5).toBuffer('image/png');
      const m = message(['other' + seed]);
      assert.strictEqual(await imageMod.scan(m.m, settingsWith({ enabled: false })), null, 'a different picture ' + seed);
      assert(!m.log.deleted);
    }
    assert.strictEqual(sent.length, before, 'nothing went to OpenAI');
    const row = await db.BannedImage.findOne({ where: { guildId: G } });
    assert.strictEqual(row.hits, 5); assert(/^data:image\/jpeg;base64,/.test(row.thumb), 'a small preview for the panel');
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

  // ---- «Нацистская символика»: CLIP ----
  const imageClip = require('../bot/modules/imageClip');
  const clipDir = path.join('data', 'test_clip_models');
  const withClipDir = async (fn, { ready }) => {
    fs.rmSync(clipDir, { recursive: true, force: true }); fs.mkdirSync(clipDir, { recursive: true });
    if (ready) { const fd = fs.openSync(path.join(clipDir, imageClip.MODEL.file), 'w'); fs.ftruncateSync(fd, imageClip.MODEL.bytes); fs.closeSync(fd); }
    process.env.IMAGE_MOD_MODELS_DIR = clipDir;
    try { await fn(); } finally { delete process.env.IMAGE_MOD_MODELS_DIR; fs.rmSync(clipDir, { recursive: true, force: true }); }
  };
  const labels = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'bot', 'assets', 'clip-labels.json'), 'utf8'));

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
      process.env.IMAGE_MOD_ENGINE = 'local'; imageMod._test.cache.clear(); imageMod._test.hourly.clear();
      const looks = [];
      const oldEmbed = imageClip._test.setEmbed(async (px) => { looks.push(px.length); const red = px[0] > 1.5; return red ? labels.vectors.nazi[1] : labels.vectors.neutral[0]; });
      const oldLocal = imageMod._test.setLocalClassifier(async () => ({ Neutral: 0.99 }));
      try {
        const bad = message(['red']); const v = await imageMod.scan(bad.m, settingsWith({ extremism: true }));
        assert.strictEqual(v?.key, 'extremism'); assert(bad.log.deleted);
        assert.strictEqual(looks[0], 3 * 224 * 224, 'CLIP\'s input'); assert.strictEqual(looks.length, 5, 'a big picture whole and in four parts');
        const ok = message(['blue']); assert.strictEqual(await imageMod.scan(ok.m, settingsWith({ extremism: true })), null); assert(!ok.log.deleted);
        // only CLIP on: the 18+ network is not even asked
        looks.length = 0; imageMod._test.cache.clear(); let asked = 0; imageMod._test.setLocalClassifier(async () => { asked++; return { Neutral: 1 }; });
        await imageMod.scan(message(['red']).m, settingsWith({ sexual: false, suggestive: false, violence: false, selfHarm: false, extremism: true }));
        assert.strictEqual(asked, 0); assert(looks.length > 0);
        // IMAGE_MOD_CLIP=off: the category does nothing
        process.env.IMAGE_MOD_CLIP = 'off'; looks.length = 0; imageMod._test.cache.clear();
        assert.strictEqual(imageMod.activeFor(settingsWith({ sexual: false, suggestive: false, extremism: true })), null);
        assert.strictEqual(imageMod.status().clip.allowed, false);
      } finally { imageClip._test.setEmbed(oldEmbed); imageMod._test.setLocalClassifier(oldLocal); delete process.env.IMAGE_MOD_CLIP; delete process.env.IMAGE_MOD_ENGINE; imageMod._test.cache.clear(); }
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
      process.env.IMAGE_MOD_ENGINE = 'local'; imageMod._test.cache.clear(); imageMod._test.hourly.clear();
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
      } finally { axios.get = realGet; imageMod._test.setLocalClassifier(oldLocal); delete process.env.IMAGE_MOD_ENGINE; imageMod._test.cache.clear(); }
    }, { ready: false });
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
      process.env.IMAGE_MOD_ENGINE = 'local';
      try {
        const local = await (await fetch(`${base}/automod`)).text();
        assert(/Работает встроенная нейросеть/.test(local) && /Только с ключом OpenAI/.test(local) && /никуда не отправляется/.test(local), 'the built-in network is explained');
      } finally { delete process.env.IMAGE_MOD_ENGINE; }
      assert(!/Работает встроенная нейросеть/.test(html), 'not with OpenAI');
      assert(/Последняя проверка|Работает: проверено/.test(html), 'the state');
      assert(/name="img_extremism"/.test(html) && /Нацистская символика/.test(html), 'the nazi symbols switch');
      assert(/id="banned"/.test(html) && /class="ban-item"/.test(html) && /src="data:image\/jpeg;base64,/.test(html), 'the banned pictures with previews');
      const one = await db.BannedImage.findOne({ where: { guildId: G } });
      const del = await fetch(`${base}/automod/banned/${one.id}/delete`, { method: 'POST', redirect: 'manual' });
      assert.strictEqual(del.status, 302); assert.strictEqual(await db.BannedImage.count({ where: { id: one.id } }), 0, 'allowed again');
      const foreign = await db.BannedImage.create({ guildId: '999', hashes: '0000000000000000' });
      await fetch(`${base}/automod/banned/${foreign.id}/delete`, { method: 'POST', redirect: 'manual' });
      assert.strictEqual(await db.BannedImage.count({ where: { id: foreign.id } }), 1, 'another server\'s entry stays');
      const body = new URLSearchParams({ img_enabled: 'on', img_sexual: 'on', img_suggestive: 'on', img_level: 'strict', img_links: 'on', automodAction: 'delete' });
      const r = await fetch(`${base}/automod`, { method: 'POST', body, redirect: 'manual' });
      assert.strictEqual(r.status, 302);
      const s = await db.GuildSettings.findOne({ where: { guildId: G } });
      const cfg = mc.read(s, 'images');
      assert.strictEqual(cfg.suggestive, true);
      assert(/name="img_suggestive"/.test(html), 'the «revealing» switch');
      assert.deepStrictEqual({ e: cfg.enabled, sx: cfg.sexual, v: cfg.violence, sh: cfg.selfHarm, l: cfg.level, n: cfg.allowNsfwChannels, k: cfg.links }, { e: true, sx: true, v: false, sh: false, l: 'strict', n: false, k: true });
    } finally { srv.close(); }
  });

  results.forEach((r) => console.log(r));
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await db.sequelize.close().catch(() => {});
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(failed ? 1 : 0);
})();
