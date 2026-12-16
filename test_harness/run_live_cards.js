// Реестр живых карточек (bot/utils/liveEdit.js + bot/modules/liveCards.js, таблица live_cards): 100 изменений за окно —
// одна правка; отложенная правка помечается в базе и снимается после отправки; после «падения» resume() досылает правку
// через обработчик вида; удалённое сообщение, неизвестный вид и чужой сервер снимаются с учёта; панель музыки после
// перезапуска закрывается; карточка цели перерисовывается из базы. Discord заменён заглушками.
process.env.DATABASE_PATH = './data/test_live_cards.sqlite';
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000095';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeClient({ gone = false } = {}) {
  const edits = [];
  const msg = { id: '900000000000000001', edit: async (p) => { edits.push(p); return msg; } };
  const channel = { id: '800000000000000001', messages: { fetch: async () => { if (gone) throw Object.assign(new Error('Unknown Message'), { code: 10008 }); return msg; } } };
  return { edits, client: { guilds: { cache: new Map([[G, { id: G }]]) }, channels: { cache: new Map([['800000000000000001', channel]]), fetch: async () => channel } } };
}
const meta = (kind, ref) => ({ guildId: G, kind, ref, channelId: '800000000000000001', messageId: '900000000000000001' });
const settle = async () => { await sleep(30); };

(async () => {
  const db = require('../db'); await db.init();
  const live = require('../bot/utils/liveEdit');

  await test('100 changes in a window: the first edit at once, then exactly one more with the latest state', async () => {
    live._reset(); live._tune({ ms: 200 });
    const seen = []; let state = 0;
    for (let i = 0; i < 100; i++) { state = i; live.schedule('t:1', async () => { seen.push(state); }); }
    await sleep(20);
    assert.strictEqual(seen.length, 1);
    await sleep(260);
    assert.deepStrictEqual(seen, [0, 99]);
  });

  await test('a waiting edit is marked in the base and cleared after it is sent', async () => {
    live._reset(); live._tune({ ms: 150 }); await db.LiveCard.destroy({ where: {} });
    live.schedule('goal:1', async () => {}, meta('goal', 1));
    await sleep(10);
    assert.strictEqual(await db.LiveCard.count(), 0, 'an edit sent at once needs no row');
    live.schedule('goal:1', async () => {}, meta('goal', 1));
    await settle();
    const row = await db.LiveCard.findByPk('goal:1');
    assert.ok(row && row.dirtyAt && row.kind === 'goal' && row.ref === '1' && row.messageId === '900000000000000001');
    await sleep(200);
    const after = await db.LiveCard.findByPk('goal:1');
    assert.ok(after && !after.dirtyAt && after.editedAt, 'clean after the edit');
  });

  await test('a crash with an edit waiting: resume() brings the card up to date through its kind', async () => {
    live._reset(); live._tune({ ms: 10_000 }); await db.LiveCard.destroy({ where: {} });
    live.schedule('goal:2', async () => {}, meta('goal', 2));
    live.schedule('goal:2', async () => {}, meta('goal', 2)); // waits 10 s
    await settle();
    live._reset(); // the process is gone: memory lost, the row stays
    assert.ok((await db.LiveCard.findByPk('goal:2')).dirtyAt);
    const done = [];
    live.register('goal', async (row) => { done.push(row.ref); return true; });
    const { client } = fakeClient();
    assert.strictEqual(await live.resume(client), 1);
    assert.deepStrictEqual(done, ['2']);
    assert.ok(!(await db.LiveCard.findByPk('goal:2')).dirtyAt);
    assert.strictEqual(await live.resume(client), 0, 'nothing twice');
  });

  await test('resume drops: a gone message, an unknown kind, a server without the bot, old clean rows', async () => {
    live._reset(); await db.LiveCard.destroy({ where: {} });
    const old = new Date(Date.now() - 40 * 86400000);
    await db.LiveCard.bulkCreate([
      { key: 'goal:3', ...meta('goal', 3), dirtyAt: new Date() },
      { key: 'mystery:1', ...meta('mystery', 1), dirtyAt: new Date() },
      { key: 'goal:4', ...meta('goal', 4), guildId: '777000000000000099', dirtyAt: new Date() },
      { key: 'goal:5', ...meta('goal', 5), dirtyAt: null, editedAt: old },
      { key: 'goal:6', ...meta('goal', 6), dirtyAt: null, editedAt: new Date() }
    ]);
    live.register('goal', async () => { throw Object.assign(new Error('Unknown Message'), { code: 10008 }); });
    await live.resume(fakeClient().client);
    assert.deepStrictEqual((await db.LiveCard.findAll()).map((r) => r.key), ['goal:6']);
  });

  await test('a deleted message during a live edit drops the card from the registry', async () => {
    live._reset(); live._tune({ ms: 100 }); await db.LiveCard.destroy({ where: {} });
    live.schedule('goal:7', async () => {}, meta('goal', 7));
    live.schedule('goal:7', async () => { throw Object.assign(new Error('Unknown Message'), { code: 10008 }); }, meta('goal', 7));
    await settle();
    assert.ok(await db.LiveCard.findByPk('goal:7'));
    await sleep(150);
    assert.strictEqual(await db.LiveCard.findByPk('goal:7'), null);
  });

  await test('the music panel: tracked while it lives, closed with a note after a restart, forgotten when retired', async () => {
    live._reset(); await db.LiveCard.destroy({ where: {} });
    const { GuildQueue } = require('../bot/modules/music/player');
    const q = Object.create(GuildQueue.prototype); q.guildId = G;
    q.panelMessage = { id: '900000000000000001', channelId: '800000000000000001' };
    await settle();
    assert.ok((await db.LiveCard.findByPk(`player:${G}`))?.dirtyAt);
    q.panelMessage = null;
    await settle();
    assert.strictEqual(await db.LiveCard.findByPk(`player:${G}`), null);
    q.panelMessage = { id: '900000000000000001', channelId: '800000000000000001' };
    await settle();
    live._reset();
    require('../bot/modules/liveCards').registerKinds();
    const f = fakeClient();
    assert.strictEqual(await live.resume(f.client), 1);
    assert.strictEqual(f.edits.length, 1);
    assert.ok(/перезапускался/.test(JSON.stringify(f.edits[0])), 'the note');
    assert.strictEqual(await db.LiveCard.findByPk(`player:${G}`), null);
  });

  await test('a goal card left behind is drawn again from the base; a giveaway too; ended ones are dropped', async () => {
    live._reset(); await db.LiveCard.destroy({ where: {} });
    await db.GuildSettings.findOrCreate({ where: { guildId: G } });
    const goal = await db.EconomyGoal.create({ guildId: G, title: 'Сервер', target: 1000, raised: 700, status: 'open', endsAt: new Date(Date.now() + 86400000), channelId: '800000000000000001', messageId: '900000000000000001', action: 'announce' });
    const gw = await db.Giveaway.create({ guildId: G, channelId: '800000000000000001', messageId: '900000000000000001', prize: 'Роль', winners: 1, endsAt: new Date(Date.now() + 86400000), hostId: '100000000000000001', ended: false });
    const done = await db.Giveaway.create({ guildId: G, channelId: '800000000000000001', messageId: '900000000000000002', prize: 'X', winners: 1, endsAt: new Date(), hostId: '100000000000000001', ended: true });
    await db.LiveCard.bulkCreate([
      { key: `goal:${goal.id}`, ...meta('goal', goal.id), dirtyAt: new Date() },
      { key: `giveaway:${gw.id}`, ...meta('giveaway', gw.id), dirtyAt: new Date() },
      { key: `giveaway:${done.id}`, ...meta('giveaway', done.id), dirtyAt: new Date() }
    ]);
    require('../bot/modules/liveCards').registerKinds();
    const f = fakeClient();
    assert.strictEqual(await live.resume(f.client), 3);
    assert.strictEqual(f.edits.length, 2, 'the ended giveaway is not edited');
    assert.ok(JSON.stringify(f.edits[0]).includes('700'), 'the sum from the base');
    const keys = (await db.LiveCard.findAll()).map((r) => r.key).sort();
    assert.deepStrictEqual(keys, [`giveaway:${gw.id}`, `goal:${goal.id}`].sort());
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  live._reset();
  await db.sequelize.close();
  process.exit(failed ? 1 : 0);
})();
