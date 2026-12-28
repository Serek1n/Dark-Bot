// «Картинки (ИИ)»: the extended models a server may choose with its owner's Support Pack or SP+ (bot/modules/imageVit.js
// for 18+). The base models stay for everyone; the extended one only with Support Pack, and the base one answers when
// it lapsed or the extended one cannot work — with the models replaced (nothing is downloaded here).
process.env.DATABASE_PATH = './data/test_image_models.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const modelsDir = path.join('data', 'test_image_models_dir');
process.env.IMAGE_MOD_MODELS_DIR = modelsDir;
process.env.IMAGE_MOD_VIT_LARGE_URL = 'http://127.0.0.1:9/none'; // never a real download here
process.env.IMAGE_MOD_CLIP_LARGE_URL = 'http://127.0.0.1:9/none';
delete process.env.IMAGE_MOD_VIT; delete process.env.IMAGE_MOD_VIT_LARGE; delete process.env.IMAGE_MOD_CLIP; delete process.env.IMAGE_MOD_CLIP_LARGE;
const G = '777000000000000071';
const OWNER = { sp: '700000000000000071', plus: '700000000000000072', old: '700000000000000073', none: '700000000000000074' };
let guildOwner = OWNER.sp;
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: '100000000000000009', username: 'admin' }; q.access = { full: true, scopes: new Set(), reason: 'owner' }; n(); } });
stub('discordApi.js', {
  getBotGuildIds: async () => new Set([G]), getBotGuilds: async () => new Map(), getUsers: async () => ({}),
  getGuildChannels: async () => [], getGuildRoles: async () => [],
  getGuild: async (id) => ({ id, name: 'T', icon: null, owner_id: guildOwner }), botApi: { get: async () => ({ data: [] }) }
});
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.message || e).replace(/\n/g, " ")}`); } }
const put = (m) => { fs.mkdirSync(modelsDir, { recursive: true }); const fd = fs.openSync(path.join(modelsDir, m.file), 'w'); fs.ftruncateSync(fd, m.bytes); fs.closeSync(fd); };

(async () => {
  const db = require('../db'); await db.init();
  fs.rmSync(modelsDir, { recursive: true, force: true });
  const sp = require('../bot/modules/supportPack');
  const vit = require('../bot/modules/imageVit');
  const clip = require('../bot/modules/imageClip');
  const mod = require('../bot/modules/imageMod');
  const mc = require('../bot/utils/moduleConfig');
  const day = 86400_000;
  await db.SupportPack.create({ userId: OWNER.sp, until: new Date(Date.now() + 30 * day), startedAt: new Date() });
  await db.SupportPack.create({ userId: OWNER.plus, until: new Date(Date.now() + 30 * day), plusUntil: new Date(Date.now() + 30 * day), startedAt: new Date() });
  await db.SupportPack.create({ userId: OWNER.old, until: new Date(Date.now() - 5 * day), startedAt: new Date(Date.now() - 40 * day) });
  const large = { nsfwModel: 'large' };
  const guildOf = (ownerId) => ({ id: G, ownerId });

  await test('загрузка модели разрешает CDN Hugging Face и проверяет размер потока', async () => {
    const axios = require('axios');
    const { Readable } = require('node:stream');
    const { createHash } = require('node:crypto');
    const { create } = require('../bot/utils/modelFile');
    const get = axios.get;
    const payload = Buffer.from('small test model');
    const model = { name: 'test model', bytes: payload.length, sha256: createHash('sha256').update(payload).digest('hex'),
      url: 'https://huggingface.co/example/model', file: 'redirect-test.onnx' };
    try {
      axios.get = async (url, opts) => {
        assert.strictEqual(url, model.url);
        assert.throws(() => opts.beforeRedirect({ protocol: 'https:', hostname: 'other.example', port: '' }), /Unexpected model download redirect/);
        opts.beforeRedirect({ protocol: 'https:', hostname: 'cdn-lfs-us-1.hf.co', port: '' });
        return { data: Readable.from([payload]) };
      };
      assert.deepStrictEqual(fs.readFileSync(await create(model).ensure()), payload);
      axios.get = async () => ({ data: Readable.from([payload, Buffer.from('extra')]) });
      const tooLarge = create({ ...model, file: 'too-large.onnx' });
      await assert.rejects(tooLarge.ensure(), /больше ожидаемого/);
      assert(!fs.existsSync(tooLarge.file() + '.part'), 'partial download removed');
    } finally { axios.get = get; }
  });

  await test('настройка: по умолчанию обычная модель, мусор — обычная', () => {
    assert.strictEqual(mc.read({}, 'images').nsfwModel, 'base');
    assert.strictEqual(mc.read({ imageModConfig: '{"nsfwModel":"large"}' }, 'images').nsfwModel, 'large');
    assert.strictEqual(mc.read({ imageModConfig: '{"nsfwModel":"gpt"}' }, 'images').nsfwModel, 'base');
    assert.strictEqual(mc.read({}, 'images').clipModel, 'base');
    assert.strictEqual(mc.read({ imageModConfig: '{"clipModel":"large"}' }, 'images').clipModel, 'large');
    assert.strictEqual(mc.read({ imageModConfig: '{"clipModel":"l14"}' }, 'images').clipModel, 'base');
  });

  await test('нескачанная расширенная модель — проверяет обычная', async () => {
    sp.ownerCache.clear();
    assert.strictEqual(await vit.modelFor(guildOf(OWNER.sp), large), 'base');
    assert.strictEqual(vit.status().large.ready, false);
  });
  put(vit.LARGE);

  await test('расширенная — только если у владельца Support Pack или SP+', async () => {
    sp.ownerCache.clear();
    assert.strictEqual(await vit.modelFor(guildOf(OWNER.sp), large), 'large');
    assert.strictEqual(await vit.modelFor(guildOf(OWNER.plus), large), 'large');
    assert.strictEqual(await vit.modelFor(guildOf(OWNER.old), large), 'base', 'Support Pack закончился');
    assert.strictEqual(await vit.modelFor(guildOf(OWNER.none), large), 'base', 'без Support Pack');
    assert.strictEqual(await vit.modelFor(guildOf(OWNER.sp), {}), 'base', 'выбрана обычная');
    assert.strictEqual(await vit.modelFor({ id: G }, large), 'base', 'владелец неизвестен');
  });

  await test('IMAGE_MOD_VIT_LARGE=off — проверяет обычная', async () => {
    process.env.IMAGE_MOD_VIT_LARGE = 'off';
    assert.strictEqual(await vit.modelFor(guildOf(OWNER.sp), large), 'base');
    assert.strictEqual(vit.status().large.allowed, false);
    delete process.env.IMAGE_MOD_VIT_LARGE;
  });

  await test('вторая модель смотрит вид своего размера и отвечает своим мнением', async () => {
    const asked = [];
    vit._test.setLook(async (view, model) => { asked.push([model, view.w]); return model === 'large' ? 0.1 : 0.95; });
    const old = mod._test.setLocalClassifier(async () => ({ Porn: 0.9, Hentai: 0, Sexy: 0.05, Neutral: 0.05, Drawing: 0 }));
    put(vit.MODEL);
    const { createCanvas } = require('@napi-rs/canvas');
    const c = createCanvas(320, 240); const ctx = c.getContext('2d'); ctx.fillStyle = '#c96'; ctx.fillRect(0, 0, 320, 240);
    const buf = c.toBuffer('image/png');
    const list = await mod._test.views(buf);
    const base = await mod._test.localScoresOf(list, buf, { min: 0.6, vitModel: 'base' });
    assert.ok(base.sexual > 0.8, 'обычная согласна — картинка нарушает');
    const ext = await mod._test.localScoresOf(list, buf, { min: 0.6, vitModel: 'large' });
    assert.strictEqual(ext.sexual, 0, 'расширенная не согласна — картинка проходит');
    const got = asked.map(([m, w]) => `${m}:${w}`);
    assert.strictEqual(got[0], 'base:384', 'обычная согласилась с первым видом — дальше не смотрит');
    assert.ok(got.length > 2 && got.slice(1).every((x) => x === 'large:448'), 'расширенная не согласна — смотрит все виды');
    mod._test.setLocalClassifier(old);
  });

  await test('кэш оценок у моделей свой: ответ одной не выдаётся за ответ другой', async () => {
    mod._test.cache.clear();
    const { createCanvas } = require('@napi-rs/canvas');
    const c = createCanvas(200, 200); c.getContext('2d').fillRect(0, 0, 50, 50);
    const buf = c.toBuffer('image/png');
    const old = mod._test.setLocalClassifier(async () => ({ Porn: 0.9, Hentai: 0, Sexy: 0, Neutral: 0.1, Drawing: 0 }));
    const a = await mod._test.scoresOf(buf, 'g-cache', { main: true, min: 0.6, vitModel: 'base' });
    const b = await mod._test.scoresOf(buf, 'g-cache', { main: true, min: 0.6, vitModel: 'large' });
    assert.ok(a.sexual > 0.8); assert.strictEqual(b.sexual, 0);
    mod._test.setLocalClassifier(old);
  });

  await test('CLIP: расширенная (B/16) — только с Support Pack и когда скачана', async () => {
    sp.ownerCache.clear();
    const big = { clipModel: 'large' };
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.sp), big), 'base', 'ещё не скачана');
    put(clip.LARGE);
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.sp), big), 'large');
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.plus), big), 'large');
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.old), big), 'base');
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.none), big), 'base');
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.sp), { nsfwModel: 'large' }), 'base', 'выбрана только для 18+');
    process.env.IMAGE_MOD_CLIP_LARGE = 'off';
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.sp), big), 'base');
    delete process.env.IMAGE_MOD_CLIP_LARGE;
    process.env.IMAGE_MOD_CLIP = 'off';
    assert.strictEqual(await clip.modelFor(guildOf(OWNER.sp), big), 'base', 'CLIP запрещён целиком');
    delete process.env.IMAGE_MOD_CLIP;
  });

  await test('CLIP: у расширенной свои описания тех же видов, числа другие', () => {
    const a = clip.labels('base'); const b = clip.labels('large');
    assert.strictEqual(a.length, b.length);
    assert.deepStrictEqual(a.map((x) => x.kind), b.map((x) => x.kind));
    assert.strictEqual(b[0].v.length, 512);
    const cos = a[0].v.reduce((t, x, i) => t + x * b[0].v[i], 0);
    assert.ok(cos < 0.9, 'числа B/16, а не копия B/32');
    const e = b.find((x) => x.kind === 'nazi').v; // a picture exactly like a nazi description
    assert.ok(clip.sharesOf(e, 'large').nazi > 0.5);
  });

  await test('CLIP: картинку смотрит выбранная модель, кэш у моделей свой', async () => {
    put(clip.MODEL);
    const asked = [];
    const old = clip._test.setEmbed(async (pixels, model) => { asked.push(model || 'base'); const v = clip.labels(model).find((x) => x.kind === (model === 'large' ? 'neutral' : 'nazi')).v; return Float32Array.from(v); });
    const { createCanvas } = require('@napi-rs/canvas');
    const c = createCanvas(200, 200); c.getContext('2d').fillRect(10, 10, 30, 30);
    const buf = c.toBuffer('image/png');
    mod._test.cache.clear();
    const a = await mod._test.scoresOf(buf, 'g-clip', { main: false, clip: true });
    const b = await mod._test.scoresOf(buf, 'g-clip', { main: false, clip: true, clipModel: 'large' });
    assert.ok(a.extremism > 0.5, 'обычная нашла');
    assert.ok(b.extremism < 0.5, 'расширенная не согласна — свой ответ, не из кэша обычной');
    assert.ok(asked.includes('base') && asked.includes('large'));
    clip._test.setEmbed(old);
  });

  // ---- the panel ----
  const express = require('express'); const app = express();
  app.use(express.urlencoded({ extended: false })); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use((q, s, n) => { s.render = (v, data) => s.json({ view: v, ownerSp: data.ownerSp, nsfwModel: data.imgCfg?.nsfwModel }); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/automod'));
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  await db.GuildSettings.findOrCreate({ where: { guildId: G } });
  const post = (body) => fetch(`${base}/dashboard/${G}/automod`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const saved = async () => mc.read(await db.GuildSettings.findOne({ where: { guildId: G } }), 'images').nsfwModel;

  await test('панель: с Support Pack владельца расширенная сохраняется', async () => {
    guildOwner = OWNER.sp; sp.ownerCache.clear();
    await post({ img_enabled: 'on', img_sexual: 'on', img_nsfwModel: 'large' });
    assert.strictEqual(await saved(), 'large');
    const g = await (await fetch(`${base}/dashboard/${G}/automod`)).json();
    assert.strictEqual(g.ownerSp, true); assert.strictEqual(g.nsfwModel, 'large');
  });

  await test('панель: модель CLIP выбирается так же', async () => {
    guildOwner = OWNER.plus;
    await post({ img_enabled: 'on', img_violence: 'on', img_clipModel: 'large' });
    assert.strictEqual(mc.read(await db.GuildSettings.findOne({ where: { guildId: G } }), 'images').clipModel, 'large');
    guildOwner = OWNER.none;
    await post({ img_enabled: 'on', img_violence: 'on', img_clipModel: 'large' });
    assert.strictEqual(mc.read(await db.GuildSettings.findOne({ where: { guildId: G } }), 'images').clipModel, 'large', 'прежний выбор остаётся');
    await post({ img_enabled: 'on', img_violence: 'on', img_clipModel: 'base' });
    assert.strictEqual(mc.read(await db.GuildSettings.findOne({ where: { guildId: G } }), 'images').clipModel, 'base');
    guildOwner = OWNER.sp;
  });

  await test('панель: без Support Pack расширенную выбрать нельзя, прежний выбор остаётся', async () => {
    guildOwner = OWNER.none;
    await post({ img_enabled: 'on', img_sexual: 'on' }); // a lapsed choice: the disabled option sends nothing
    assert.strictEqual(await saved(), 'large', 'вернётся с Support Pack');
    await post({ img_enabled: 'on', img_sexual: 'on', img_nsfwModel: 'base' });
    assert.strictEqual(await saved(), 'base');
    await post({ img_enabled: 'on', img_sexual: 'on', img_nsfwModel: 'large' });
    assert.strictEqual(await saved(), 'base', 'без Support Pack не включается');
    const g = await (await fetch(`${base}/dashboard/${G}/automod`)).json();
    assert.strictEqual(g.ownerSp, false);
  });

  srv.close();
  vit._test.stop(); clip._test.stop(); mod._test.stopWorker();
  fs.rmSync(modelsDir, { recursive: true, force: true });
  console.log(results.join('\n'));
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await db.sequelize.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
