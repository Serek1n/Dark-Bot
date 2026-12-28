// Кэши по серверам (bot/utils/cacheHooks.js), предел словарей лимитов (bot/utils/bounded.js), поток модели, который
// завершился сам, порядок загрузки событий и модули обработчика нажатий, счётчик и ответы API, смена ключа шифрования.
process.env.DATABASE_PATH = './data/test_guards.sqlite';
process.env.DATA_KEY = 'old-key-old-key-old-key-1';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const { dropOnChange } = require('../bot/utils/cacheHooks');
  const { put } = require('../bot/utils/bounded');

  await test('a cache by server: a change drops only that server, for every kind of write; an unclear one drops all', async () => {
    const cache = new Map(); const M = db.VoiceRole;
    dropOnChange(M, ['afterCreate', 'afterUpdate', 'afterDestroy', 'afterBulkCreate', 'afterBulkUpdate', 'afterBulkDestroy'], cache);
    const fill = () => { cache.clear(); ['1', '2', '3'].forEach((g) => cache.set(g, g)); };
    const left = async (f) => { fill(); const r = await f(); return [[...cache.keys()].join(), r]; };
    const need = Object.entries(M.rawAttributes).filter(([k, a]) => a.allowNull === false && a.defaultValue === undefined && !a.autoIncrement && k !== 'guildId').map(([k]) => k);
    let n = 0; const row = (g) => ({ guildId: g, ...Object.fromEntries(need.map((k) => [k, String(500000000000000000n + BigInt(++n))])) });
    const [a, one] = await left(() => M.create(row('1'))); assert.strictEqual(a, '2,3', 'create');
    assert.strictEqual((await left(() => { one.changed('guildId', true); return one.save(); }))[0], '2,3', 'save');
    assert.strictEqual((await left(() => M.bulkCreate([row('2'), row('3')])))[0], '1', 'bulkCreate');
    assert.strictEqual((await left(() => M.update({ updatedAt: new Date() }, { where: { guildId: '2' } })))[0], '1,3', 'bulk update');
    assert.strictEqual((await left(() => one.destroy()))[0], '2,3', 'destroy');
    assert.strictEqual((await left(() => M.destroy({ where: { guildId: '3' } })))[0], '1,2', 'bulk destroy');
    assert.strictEqual((await left(() => M.destroy({ where: { guildId: ['1', '2'] } })))[0], '', 'several servers in the where — all');
  });

  await test('the settings cache of the levels: a save of one server is seen at once', async () => {
    const lv = require('../bot/modules/leveling');
    const A = '777000000000000401'; const B = '777000000000000402';
    await lv.getOrCreateSettings(A); await lv.getOrCreateSettings(B);
    const s = await db.GuildSettings.findOne({ where: { guildId: A } }); s.xpCooldownSeconds = 77; await s.save();
    assert.strictEqual((await lv.getOrCreateSettings(A)).xpCooldownSeconds, 77);
    await db.GuildSettings.update({ xpCooldownSeconds: 78 }, { where: { guildId: A } });
    assert.strictEqual((await lv.getOrCreateSettings(A)).xpCooldownSeconds, 78);
  });

  await test('a map of limits over its bound: the oldest go, the fresh stay; a rewritten key is fresh; works for a Set', async () => {
    const m = new Map(); for (let i = 0; i < 100; i++) put(m, i, i, 100);
    put(m, 0, 'again', 100); put(m, 100, 100, 100);
    assert.strictEqual(m.size, 90); assert.strictEqual(m.get(0), 'again'); assert(!m.has(1) && m.has(100));
    const s = new Set(); for (let i = 0; i < 101; i++) put(s, i, null, 100);
    assert.strictEqual(s.size, 90); assert(s.has(100) && !s.has(0));
  });

  await test('a model thread that ends by itself fails its jobs at once; the timeout tells its real limit', async () => {
    const mt = require('../bot/utils/modelThread');
    const file = path.resolve('./data/test_guards_worker.js');
    fs.writeFileSync(file, "const { parentPort } = require('worker_threads'); parentPort.on('message', (m) => { if (m.end) process.exit(0); if (m.ok) parentPort.postMessage({ id: m.id, result: 'да' }); });");
    try {
      const t = mt.create({ file, jobMs: 20_000 }); const start = Date.now();
      await assert.rejects(t.run({ end: true }), /код 0/);
      assert(Date.now() - start < 10_000, 'not at the timeout');
      assert.strictEqual(await t.run({ ok: true }), 'да', 'the next job starts a new thread'); t.stop();
      const q = mt.create({ file, jobMs: 1000 }); await assert.rejects(q.run({}), /не ответила за 1 с/);
      assert.deepStrictEqual([mt.waitText(60_000), mt.waitText(180_000), mt.waitText(45_000)], ['минуту', '3 мин', '45 с']);
    } finally { fs.rmSync(file, { force: true }); }
  });

  await test('events and commands load in the order of names whatever the disk gives; the modules of the press handler exist', async () => {
    const real = fs.readdirSync; const seen = [];
    const dir = path.resolve(__dirname, '../bot/events');
    fs.readdirSync = (d, ...a) => { const r = real(d, ...a); return path.resolve(String(d)) === dir ? r.reverse() : r; };
    try { require('../bot/handlers/loadEvents').loadEvents({ on: (n) => seen.push(n), once: (n) => seen.push(n) }); } finally { fs.readdirSync = real; }
    const want = real(dir).filter((f) => f.endsWith('.js')).sort().flatMap((f) => { const e = require(path.join(dir, f)); return (Array.isArray(e) ? e : [e]).map((x) => x.name); });
    assert.deepStrictEqual(seen, want);
    const src = fs.readFileSync(path.join(dir, 'interactionCreate.js'), 'utf8');
    const mods = [...src.matchAll(/require\('(\.[^']+)'\)/g)].map((x) => x[1]); assert(mods.length > 20);
    for (const m of mods) require.resolve(path.resolve(dir, m));
  });

  await test('API: requests at the same moment are all counted; «not found» by an account takes the same time', async () => {
    const keys = require('../bot/modules/apiKeys'); keys._reset();
    const G = '777000000000000403';
    const k = await keys.create(G, '300000000000000001', { name: 'Сайт', scopes: ['members.read'], dailyLimit: 10, days: 0 });
    await Promise.all(Array.from({ length: 8 }, () => keys.authenticate(`Bearer ${k.key}`, '1.1.1.1')));
    await keys.flushUsage();
    assert.strictEqual((await db.ApiKey.findByPk(k.row.id)).uses, 8);
    const id = require('../bot/modules/identity'); const was = id.findShared;
    const client = { guilds: { cache: new Map([[G, { members: { fetch: async () => { await new Promise((r) => { setTimeout(r, 120); }); throw new Error('Unknown Member'); } } }]]) } };
    const time = async (link) => { id.findShared = async () => link; const t = Date.now(); await assert.rejects(keys.byLink(client, G, id.KINDS[0], 'x'), /не найден/); return Date.now() - t; };
    try { const a = await time(null); const b = await time({ userId: '400000000000000001' }); assert(a >= 390 && b >= 390, `${a} / ${b}`); } finally { id.findShared = was; }
  });

  await test('Discord autocomplete falls back before the deadline and suppresses a late response', async () => {
    const { execute } = require('../bot/events/interactionCreate');
    const responses = [];
    let release;
    const paused = new Promise((resolve) => { release = resolve; });
    const command = { autocomplete: async (interaction) => {
      await paused;
      return interaction.respond([{ name: 'Late', value: 'late' }]);
    } };
    const interaction = { commandName: 'help', isAutocomplete: () => true,
      client: { commands: new Map([['help', command]]) },
      respond: async (choices) => { responses.push(choices); } };
    const keepAlive = setTimeout(release, 3000);
    try {
      await execute(interaction);
      assert.deepStrictEqual(responses, [[]]);
      release();
      await new Promise(setImmediate);
      assert.deepStrictEqual(responses, [[]], 'does not respond twice');
    } finally { clearTimeout(keepAlive); release(); }
  });

  await test('a new encryption key: a check writes nothing, a wrong old key changes nothing, then everything reads with the new one', async () => {
    const { rekey } = require('../scripts/rekey-data'); const c = require('../db/crypto');
    const G = '777000000000000404'; const OLD = process.env.DATA_KEY; const NEW = 'new-key-new-key-new-key-2';
    await db.GuildSettings.create({ guildId: G, logWebhookToken: 'token-1' });
    await db.PlatformSetting.upsert({ key: 'rekey-test', value: JSON.stringify({ a: c.encrypt('внутри'), b: 'просто' }) });
    const raw = async () => (await db.sequelize.query('SELECT logWebhookToken t FROM guild_settings WHERE guildId = ?', { replacements: [G] }))[0][0].t;
    const before = await raw();
    assert.deepStrictEqual(await rekey(db.sequelize, OLD, NEW), { changed: 2, already: 0, unreadable: [] });
    assert.strictEqual(await raw(), before, 'only a check');
    assert.strictEqual((await rekey(db.sequelize, 'wrong-key-wrong-key-wrong', NEW, { apply: true })).unreadable.length, 2);
    assert.strictEqual(await raw(), before, 'a wrong key');
    await rekey(db.sequelize, OLD, NEW, { apply: true });
    process.env.DATA_KEY = NEW;
    assert.strictEqual((await db.GuildSettings.findByPk(G)).logWebhookToken, 'token-1');
    const j = JSON.parse((await db.PlatformSetting.findOne({ where: { key: 'rekey-test' } })).value);
    assert.strictEqual(c.decrypt(j.a), 'внутри'); assert.strictEqual(j.b, 'просто');
    assert.deepStrictEqual(await rekey(db.sequelize, OLD, NEW, { apply: true }), { changed: 0, already: 2, unreadable: [] }, 'a second run does nothing');
  });

  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
