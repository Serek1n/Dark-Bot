// «Картинки (ИИ)» → «Свои категории» (bot/modules/imageCustom.js) and CLIP's tokenizer (bot/utils/clipBpe.js): the
// tokens match the original, the descriptions are checked, read once by the text model and turned into a score; a
// picture of the category is removed — with both CLIP models replaced (nothing is downloaded here).
process.env.DATABASE_PATH = './data/test_image_custom.sqlite';
const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const modelsDir = path.join('data', 'test_image_custom_models');
process.env.IMAGE_MOD_MODELS_DIR = modelsDir;
const G = '777000000000000061';
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = q.user || { id: '100000000000000009', username: 'admin' }; q.access = q.access || { full: true, scopes: new Set(), reason: 'owner' }; n(); } });
stub('discordApi.js', {
  getBotGuildIds: async () => new Set([G]), getBotGuilds: async () => new Map(), getUsers: async () => ({}),
  getGuildChannels: async () => [], getGuildRoles: async () => [],
  getGuild: async (id) => ({ id, name: 'T', icon: null }), botApi: { get: async () => ({ data: [] }) }
});
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 4).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const bpe = require('../bot/utils/clipBpe');
  const tok = bpe.create(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '..', 'bot', 'assets', 'models', 'clip-merges.txt.gz'))).toString('utf8'));

  await test('словарь CLIP собирается из слияний: 49 408 токенов', () => {
    assert.strictEqual(tok.size, 49408);
    assert.strictEqual(tok.id('<|startoftext|>'), 49406); assert.strictEqual(tok.id('<|endoftext|>'), 49407);
  });

  await test('токены те же, что у оригинального токенизатора CLIP', () => {
    // ids from Hugging Face tokenizers on Xenova/clip-vit-base-patch32's tokenizer.json
    const same = {
      'a casino roulette table': [49406, 320, 10473, 39930, 2175, 49407],
      "It's 100% OK?!": [49406, 585, 568, 272, 271, 271, 260, 2481, 2835, 49407],
      'naïve café — хорошо': [49406, 1097, 35689, 563, 15304, 2005, 141, 227, 13506, 16370, 13506, 141, 230, 29386, 49407]
    };
    for (const [text, ids] of Object.entries(same)) assert.deepStrictEqual(tok.encode(text), ids, text);
    const long = tok.encode('word '.repeat(200));
    assert.strictEqual(long.length, 77); assert.strictEqual(long[76], 49407, 'обрезается до 77, конец остаётся');
  });

  const custom = require('../bot/modules/imageCustom');
  const imageClip = require('../bot/modules/imageClip');
  const imageMod = require('../bot/modules/imageMod');
  const mc = require('../bot/utils/moduleConfig');

  await test('описания проверяются: название, число, длина, только английский', () => {
    assert.deepStrictEqual(custom.clean({ name: ' Машины ', prompts: 'a photo of a car\n\na car  on the road\na photo of a car' }), { name: 'Машины', prompts: ['a photo of a car', 'a car on the road'] });
    assert.ok(custom.clean({ name: 'М', prompts: 'a car' }).error);
    assert.ok(custom.clean({ name: 'Машины', prompts: '' }).error);
    assert.ok(/по-английски/.test(custom.clean({ name: 'Машины', prompts: 'машина' }).error));
    assert.ok(custom.clean({ name: 'Машины', prompts: '123 456' }).error, 'без английских слов');
    assert.ok(custom.clean({ name: 'Машины', prompts: 'a b c d e\nf g h i\nj k l m\nn o p q\nr s t u' }).error, 'больше четырёх');
    assert.ok(custom.clean({ name: 'Машины', prompts: 'a'.repeat(101) }).error);
  });

  // CLIP's numbers replaced: each description gets a fixed random direction; a picture «is» the description it is named after
  const unit = (seed) => { // mulberry32: unrelated directions for unrelated texts
    let a = seed >>> 0;
    const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const v = Array.from({ length: 512 }, () => rnd() - 0.5); const n = Math.hypot(...v); return v.map((x) => x / n);
  };
  const seedOf = (s) => require('crypto').createHash('sha1').update(s).digest().readUInt32LE(0);
  const encoded = [];
  custom._test.setEncode(async (texts) => { encoded.push(...texts); return texts.map((t) => unit(seedOf(t))); });
  let picture = 'nothing at all'; let looks = 0;
  imageClip._test.setEmbed(async () => { looks++; return Float32Array.from(unit(seedOf(picture))); });

  fs.rmSync(modelsDir, { recursive: true, force: true }); fs.mkdirSync(modelsDir, { recursive: true });
  const put = (M) => { const fd = fs.openSync(path.join(modelsDir, M.file), 'w'); fs.ftruncateSync(fd, M.bytes); fs.closeSync(fd); };

  await test('без модели описаний категория ждёт («готовится»), с моделью — описания прочитаны один раз', async () => {
    const r = await custom.add(G, { name: 'Машины', prompts: 'a photo of a car\na car on the road' });
    assert.ok(r.row); assert.strictEqual(encoded.length, 0);
    let l = await custom.list(G);
    assert.strictEqual(l[0].ready, false);
    put(custom.MODEL);
    assert.strictEqual(await custom.prepare(G), 1);
    assert.deepStrictEqual(encoded, ['a photo of a car', 'a car on the road']);
    l = await custom.list(G);
    assert.strictEqual(l[0].ready, true); assert.strictEqual(l[0].vectors.length, 2); assert.strictEqual(l[0].vectors[0].length, 512);
    assert.strictEqual(await custom.prepare(G), 0, 'второй раз нечего читать');
  });

  await test('переключатель модуля следует за категориями', async () => {
    const s = await require('../bot/modules/leveling').getOrCreateSettings(G);
    await s.reload();
    assert.strictEqual(mc.read(s, 'images').custom, true);
    const id = (await custom.list(G))[0].id;
    await custom.toggle(G, id, false); await s.reload();
    assert.strictEqual(mc.read(s, 'images').custom, false);
    await custom.toggle(G, id, true); await s.reload();
    assert.strictEqual(mc.read(s, 'images').custom, true);
  });

  await test('не больше пяти категорий на сервере', async () => {
    for (let i = 2; i <= 5; i++) assert.ok((await custom.add(G, { name: `Категория ${i}`, prompts: `thing number ${i}` })).row);
    assert.ok(/Не больше 5/.test((await custom.add(G, { name: 'Шестая', prompts: 'one more thing' })).error));
    for (const c of (await custom.list(G)).slice(1)) await custom.remove(G, c.id);
    assert.strictEqual((await custom.list(G)).length, 1);
  });

  await test('счёт: своя картинка — высокий, чужая — низкий; порог по чувствительности', async () => {
    const l = await custom.list(G);
    assert.ok(custom.scoresOf(unit(seedOf('a photo of a car')), l)[0].score > 0.9);
    assert.ok(custom.scoresOf(unit(seedOf('a bowl of soup')), l)[0].score < 0.2);
    assert.deepStrictEqual([custom.thresholdFor('soft'), custom.thresholdFor('normal'), custom.thresholdFor('strict'), custom.thresholdFor('x')], [0.7, 0.55, 0.4, 0.55]);
  });

  await test('встроенное описание, совпадающее со своим, не отнимает у него долю', () => {
    const dog = imageClip.labels().find((x) => x.kind === 'neutral'); // CLIP's own «ordinary» description
    const own = [{ id: 1, name: 'x', vectors: [Float32Array.from(dog.v)] }];
    assert.ok(custom.scoresOf(dog.v, own)[0].score > 0.9);
  });

  // a server and a picture
  const axios = require('axios');
  const { createCanvas } = require('@napi-rs/canvas');
  const png = (() => { const c = createCanvas(300, 300); const x = c.getContext('2d'); x.fillStyle = '#888'; x.fillRect(0, 0, 300, 300); return c.toBuffer('image/png'); })();
  axios.get = async () => ({ data: png });
  const msg = () => {
    const log = { deleted: false };
    const m = {
      id: String(Math.random()).slice(2), content: '', guildId: G, channelId: 'C1', embeds: [], author: { id: 'U1', bot: false },
      attachments: new Map([['1', { name: 'p.png', contentType: 'image/png', size: 1000, url: 'https://cdn.discordapp.com/attachments/1/2/p.png', proxyURL: 'https://media.discordapp.net/attachments/1/2/p.png' }]]),
      member: { permissions: { has: () => false }, roles: { cache: new Map() } },
      guild: { id: G, members: { fetch: async () => null }, channels: { cache: new Map() } }, client: { user: { id: 'BOT' } },
      channel: { nsfw: false, send: async () => ({ delete: async () => {} }) }, delete: async () => { log.deleted = true; }
    };
    return { m, log };
  };
  const settingsWith = (cfg) => { const s = { automodEnabled: true, automodAction: 'delete', automodMuteMinutes: 10, automodRules: '{}' }; mc.write(s, 'images', { enabled: true, sexual: false, suggestive: false, extremism: false, violence: false, selfHarm: false, text: false, qr: false, custom: true, ...cfg }); return s; };

  await test('пока CLIP не скачан, картинки пропускаются', async () => {
    const { m, log } = msg(); picture = 'a photo of a car';
    assert.strictEqual(await imageMod.scan(m, settingsWith({})), null); assert.ok(!log.deleted);
  });
  put(imageClip.MODEL);

  await test('картинка своей категории удаляется; причина — название категории', async () => {
    picture = 'a car on the road';
    const { m, log } = msg();
    const v = await imageMod.scan(m, settingsWith({}));
    assert.strictEqual(v?.key, 'custom', JSON.stringify(v)); assert.strictEqual(v.name, 'Машины'); assert.ok(log.deleted);
    const c = await db.ModLog.findOne({ where: { guildId: G, action: 'automod' }, order: [['id', 'DESC']] });
    assert.ok(/Машины \(своя категория\) \(ИИ, \d+%\)/.test(c.reason), c.reason);
  });

  await test('другая картинка остаётся; выключенная категория не работает', async () => {
    imageMod._test.cache.clear();
    picture = 'a bowl of soup';
    let r = msg();
    assert.strictEqual(await imageMod.scan(r.m, settingsWith({})), null); assert.ok(!r.log.deleted);
    picture = 'a photo of a car';
    await custom.toggle(G, (await custom.list(G))[0].id, false);
    r = msg();
    assert.strictEqual(await imageMod.scan(r.m, settingsWith({ custom: false })), null);
    await custom.toggle(G, (await custom.list(G))[0].id, true);
  });

  await test('панель: добавить, ошибка по-русски, выключить, удалить', async () => {
    const express = require('express');
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use((q, r, n) => { q.user = { id: '100000000000000009', username: 'admin' }; r.locals.user = q.user; n(); });
    app.use('/dashboard', require('../web/routes/dashboard'));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/${G}`;
    const post = (p, body) => fetch(base + p, { method: 'POST', body: new URLSearchParams(body), redirect: 'manual' }).then((r) => r.headers.get('location') || String(r.status));
    try {
      let loc = await post('/automod/custom', { name: 'Еда', prompts: 'a photo of food\na bowl of soup' });
      assert.ok(loc.endsWith('?saved=1#custom'), loc);
      loc = await post('/automod/custom', { name: 'Еда', prompts: 'суп' });
      assert.ok(decodeURIComponent(loc).includes('по-английски'), loc);
      let html = await (await fetch(`${base}/automod?err=${encodeURIComponent('Описания пишите по-английски')}`)).text();
      assert.ok(html.includes('id="custom"') && html.includes('a bowl of soup') && html.includes('Описания пишите по-английски'));
      const food = (await custom.list(G)).find((c) => c.name === 'Еда');
      await post(`/automod/custom/${food.id}/toggle`, { enabled: '0' });
      assert.strictEqual((await custom.list(G)).find((c) => c.id === food.id).enabled, false);
      html = await (await fetch(`${base}/automod`)).text();
      assert.ok(html.includes('выключена'));
      await post(`/automod/custom/${food.id}/delete`, {});
      assert.ok(!(await custom.list(G)).some((c) => c.id === food.id));
      assert.strictEqual(await post('/automod/custom/abc/delete', {}), '404');
    } finally { srv.close(); }
  });

  await test('доступ: свои категории — право настроек автомодерации', () => {
    const access = require('../web/utils/access');
    for (const p of ['/automod/custom', '/automod/custom/3/toggle', '/automod/custom/3/delete']) assert.deepStrictEqual([].concat(access.scopeFor('POST', p)), ['settings.core'], p);
  });

  await test('скорость: одинаковые кадры GIF смотрятся один раз, смена сцены — нет', async () => {
    const frames = require('../bot/modules/imageFrames');
    const ff = require('ffmpeg-static');
    const gif = (name, filter) => { const out = path.join('data', `test_custom_${name}.gif`); require('child_process').execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', filter, '-t', '3', out]); const b = fs.readFileSync(out); fs.rmSync(out, { force: true }); return b; };
    const blink = await frames.framesOf(gif('blink', "color=c=gray:s=320x240:r=10,drawbox=x=10:y=10:w=6:h=6:color=red:t=fill:enable='lt(mod(t\\,1)\\,0.5)'"));
    assert.strictEqual(blink.length, 1, `мигает точка — один кадр, а не ${blink.length}`);
    const scenes = await frames.framesOf(gif('scenes', "color=c=green:s=320x240:r=10,drawbox=x=0:y=0:w=320:h=240:color=blue:t=fill:enable='gt(t\\,1.5)'"));
    assert.strictEqual(scenes.length, 2); assert.strictEqual(scenes[0].frame, 0); assert.ok(scenes[1].frame >= 3, 'кадр новой сцены сохранён');
  });

  await test('скорость: потоков по умолчанию 2 на машине от 4 ядер, IMAGE_MOD_THREADS — сколько скажут', () => {
    const onnx = require('../bot/utils/onnx');
    const os = require('os'); const real = os.cpus;
    try {
      os.cpus = () => new Array(8).fill({}); assert.strictEqual(onnx.threads(), 2);
      os.cpus = () => new Array(2).fill({}); assert.strictEqual(onnx.threads(), 1);
      process.env.IMAGE_MOD_THREADS = '4'; assert.strictEqual(onnx.threads(), 4);
      process.env.IMAGE_MOD_THREADS = '99'; assert.strictEqual(onnx.threads(), 1, 'неверное значение — по умолчанию');
    } finally { os.cpus = real; delete process.env.IMAGE_MOD_THREADS; }
  });

  custom._test.stop(); imageClip._test.stop();
  fs.rmSync(modelsDir, { recursive: true, force: true });
  console.log(results.join('\n'));
  const total = results.length;
  console.log(`\n${total - failed}/${total} passed`);
  await db.sequelize.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
