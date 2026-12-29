// «Живые» карточки (bot/utils/liveEdit.js, этап 1, шаг S3): не больше одной правки в окно, последняя правка показывает
// свежее состояние, итоговая правка сразу, удалённое сообщение снимается с учёта, при остановке запланированное уходит;
// сбор на общую цель правит карточку через ограничитель. Discord заменён заглушками.
process.env.DATABASE_PATH = './data/test_live_edit.sqlite';
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const live = require('../bot/utils/liveEdit');
  const logger = require('../bot/utils/logger'); logger.warn = () => {};

  await test('the window is 10 seconds (DEC-11)', async () => { assert.strictEqual(live.EVERY_MS, 10_000); });

  await test('100 changes within the window: the first edit goes at once, the rest merge into ONE edit with the latest state', async () => {
    live._reset(); live._tune({ ms: 80 });
    let state = 0; const shown = [];
    for (let i = 1; i <= 100; i++) { state = i; live.schedule('c1', async () => { shown.push(state); }); }
    await sleep(5);
    assert.deepStrictEqual(shown, [1]);
    await sleep(120);
    assert.deepStrictEqual(shown, [1, 100], 'one more edit, with the latest number');
    assert.strictEqual(live.stats().merged, 98);
  });

  await test('two cards have their own windows', async () => {
    live._reset(); live._tune({ ms: 80 });
    const shown = [];
    live.schedule('a', async () => shown.push('a')); live.schedule('b', async () => shown.push('b'));
    await sleep(5);
    assert.deepStrictEqual(shown.sort(), ['a', 'b']);
  });

  await test('a change during a slow edit is not lost: it goes after it, within the window', async () => {
    live._reset(); live._tune({ ms: 60 });
    const shown = [];
    live.schedule('s', async () => { await sleep(30); shown.push(1); });
    await sleep(5);
    live.schedule('s', async () => shown.push(2));
    await sleep(150);
    assert.deepStrictEqual(shown, [1, 2]);
  });

  await test('now(): a final state goes at once and the planned edit is dropped', async () => {
    live._reset(); live._tune({ ms: 200 });
    const shown = [];
    live.schedule('f', async () => shown.push('first'));
    live.schedule('f', async () => shown.push('stale'));
    await live.now('f', async () => shown.push('final'));
    await sleep(260);
    assert.deepStrictEqual(shown, ['first', 'final']);
  });

  await test('a deleted message (10008) takes the card off; other errors are counted, not thrown', async () => {
    live._reset(); live._tune({ ms: 10 });
    live.schedule('g', async () => { throw Object.assign(new Error('Unknown Message'), { code: 10008 }); });
    live.schedule('e', async () => { throw new Error('Missing Access'); });
    await sleep(5);
    const st = live.stats();
    assert.strictEqual(st.gone, 1); assert.strictEqual(st.failed, 1); assert.strictEqual(st.cards, 1);
  });

  await test('forget(): nothing planned is sent after it', async () => {
    live._reset(); live._tune({ ms: 50 });
    const shown = [];
    live.schedule('x', async () => shown.push(1)); live.schedule('x', async () => shown.push(2));
    live.forget('x');
    await sleep(90);
    assert.deepStrictEqual(shown, [1]);
  });

  await test('a clean stop sends the planned edits at once', async () => {
    live._reset(); live._tune({ ms: 60_000 });
    const shown = [];
    live.schedule('p', async () => shown.push(1)); live.schedule('p', async () => shown.push(2));
    await sleep(5);
    assert.strictEqual(live.pending(), 1);
    await require('../bot/utils/scheduler').stopAll();
    assert.deepStrictEqual(shown, [1, 2]);
    assert.strictEqual(live.pending(), 0);
  });

  await test('a goal card: many contributions — few edits, the last shows the full sum; the end is shown at once', async () => {
    live._reset();
    const db = require('../db'); await db.init();
    const G = '777000000000000081';
    const edits = [];
    const msg = { edit: async (p) => { edits.push(JSON.stringify(p)); return msg; } };
    const channel = { messages: { fetch: async () => msg } };
    require('../web/botBridge').getClient = () => ({ channels: { cache: new Map([['800000000000000081', channel]]), fetch: async () => channel } });
    await db.GuildSettings.findOrCreate({ where: { guildId: G } });
    const goal = await db.EconomyGoal.create({ guildId: G, title: 'Цель', target: 600, raised: 0, status: 'open', endsAt: new Date(Date.now() + 86400000), channelId: '800000000000000081', messageId: '900000000000000081', action: 'none' });
    const wallet = require('../bot/modules/wallet');
    for (let i = 0; i < 8; i++) await wallet.credit(G, `10000000000000008${i}`, 'balance', 100);
    const goals = require('../bot/modules/econ/goals');
    // Keep the production window. SQLite latency must not advance the card clock.
    const { timers } = require('node:test').mock;
    const waitForEdit = async count => {
      for (let i = 0; i < 500 && edits.length < count; i++) await require('node:timers/promises').setTimeout(10);
      assert.strictEqual(edits.length, count);
    };
    timers.enable({ apis: ['Date'], now: Date.now() });
    try {
      for (let i = 0; i < 8; i++) assert.ok((await goals.contribute(G, goal.id, `10000000000000008${i}`, 50)).ok);
      await waitForEdit(1);
      timers.tick(live.EVERY_MS - 1);
      assert.strictEqual(edits.length, 1);
      timers.tick(1);
      await live.flushAll();
      await waitForEdit(2);
      assert.ok(edits[1].includes('400'), 'the last edit shows the whole sum (400)');
      timers.tick(live.EVERY_MS);
      // the goal is reached: the end is shown at once, past the window
      const before = edits.length;
      for (let i = 0; i < 3; i++) assert.ok((await goals.contribute(G, goal.id, `10000000000000008${i}`, 50)).ok);
      await waitForEdit(before + 1);
      const last = await goals.contribute(G, goal.id, '100000000000000083', 50);
      assert.ok(last.ok);
      assert.strictEqual((await db.EconomyGoal.findByPk(goal.id)).status, 'done');
      assert.strictEqual(edits.length, before + 2, 'the end goes at once');
      timers.tick(live.EVERY_MS);
      await live.flushAll();
      assert.strictEqual(edits.length, before + 2, 'no stale edit after the end');
    } finally {
      timers.reset();
      await db.sequelize.close();
    }
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
