// Batched voice writes: same results as one-by-one, nothing lost under concurrency.
process.env.DATABASE_PATH = './data/test_batch.sqlite';
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
(async () => {
  const db = require('../db'); await db.init();
  const L = require('../bot/modules/leveling');
  const vt = require('../bot/modules/voiceTime');
  const ledger = require('../bot/modules/econ/ledger');
  const { withLocks } = require('../bot/utils/lock');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const G = 'b1';
  const prof = (u) => db.MemberProfile.findOne({ where: { guildId: G, userId: u } });
  const s = await L.getOrCreateSettings(G); await s.update({ voiceCoinsPerMinute: 3, crystalsPerLevel: 2 });

  await test('batch grant: new members are created, existing ones updated, same numbers as one-by-one', async () => {
    await db.MemberProfile.create({ guildId: G, userId: 'old', xp: 95, chatXp: 95, balance: 7 });
    const r = await L.grantVoiceXpBatch(G, ['old', 'new1', 'new2', 'old'], 10);
    assert(r.size === 3, 'duplicates collapse: ' + r.size);
    const old = await prof('old'), n1 = await prof('new1');
    assert(Number(old.xp) === 105 && Number(old.voiceXp) === 10 && Number(old.chatXp) === 95 && Number(old.balance) === 10, `old ${old.xp}/${old.voiceXp}/${old.balance}`);
    assert(old.level === 1 && Number(old.crystals) === 2 && r.get('old').leveledUp, 'level up pays crystals');
    assert(Number(n1.xp) === 10 && Number(n1.balance) === 3 && n1.level === 0, 'new member');
    assert((await db.MemberProfile.count({ where: { guildId: G } })) === 3, 'no duplicate rows');
    const single = await L.grantVoiceXp(G, 'old', 10);
    assert(Number(single.profile.xp) === 115, 'single path agrees');
  });
  await test('200 voice members: different rewards settle in five statements and match the journal', async () => {
    const ids = Array.from({ length: 200 }, (_, i) => `batch-${i}`);
    await db.MemberProfile.bulkCreate(ids.slice(100).map((userId) => ({ guildId: G, userId, xp: 95, chatXp: 95 })));
    const queries = [];
    const logging = db.sequelize.options.logging;
    let results;
    try {
      db.sequelize.options.logging = (sql) => queries.push(sql);
      results = await L.grantVoiceXpBatch(G, ids, 170);
    } finally {
      db.sequelize.options.logging = logging;
    }
    const profiles = await db.MemberProfile.findAll({ where: { guildId: G, userId: ids }, raw: true });
    const journal = await db.sequelize.query('SELECT userId, kind, amount FROM economy_earn WHERE guildId = ? AND userId IN (?)', {
      replacements: [G, ids], type: require('sequelize').QueryTypes.SELECT
    });
    const amounts = new Map(journal.map((row) => [`${row.kind}:${row.userId}`, Number(row.amount)]));
    const statements = queries.filter((sql) => /member_profiles|economy_earn/.test(sql));
    assert(statements.length === 5, `expected five data statements, got ${statements.length}`);
    assert(profiles.length === 200 && results.size === 200 && amounts.size === 400, 'all members and journal entries');
    for (const profile of profiles) {
      const { userId, level, crystals, balance } = profile;
      const result = results.get(userId);
      const expectedLevel = profile.chatXp ? 2 : 1;
      assert(level === expectedLevel && result.levels.total === level && result.leveledUp, `common level for ${userId}`);
      assert(crystals === 2 * level && result.crystals === crystals && result.profile.crystals === crystals &&
        amounts.get(`level:${userId}`) === crystals, `crystal award for ${userId}`);
      assert(balance === 3 && amounts.get(`voice:${userId}`) === balance, `voice coins for ${userId}`);
    }
  });
  await test('a journal error rolls back the batch and the next attempt pays once', async () => {
    const userId = 'retry';
    const earnAmounts = ledger.earnAmounts;
    let failed = false;
    try {
      ledger.earnAmounts = async () => { throw new Error('test journal failure'); };
      await L.grantVoiceXpBatch(G, [userId], 100);
    } catch (error) {
      assert(error.message === 'test journal failure', error.message);
      failed = true;
    } finally {
      ledger.earnAmounts = earnAmounts;
    }
    assert(failed && !(await prof(userId)) && !(await ledger.history(G, userId)).length, 'XP, balance and journal roll back');
    await L.grantVoiceXpBatch(G, [userId], 100);
    const profile = await prof(userId);
    assert(profile.xp === 100 && profile.balance === 3 && profile.crystals === 2, 'one successful award');
  });
  await test('flushAll: adds to existing totals, creates missing profiles, restarts the window', async () => {
    await db.MemberProfile.update({ voiceSeconds: 100 }, { where: { guildId: G, userId: 'old' } });
    vt.sessions.set(`${G}:old`, Date.now() - 60000); vt.sessions.set(`${G}:fresh`, Date.now() - 30000);
    await vt.flushAll();
    assert(Number((await prof('old')).voiceSeconds) === 160, 'old ' + (await prof('old')).voiceSeconds);
    assert(Number((await prof('fresh')).voiceSeconds) === 30, 'fresh');
    await vt.flushAll();
    assert(Number((await prof('old')).voiceSeconds) < 165, 'window restarted, not counted twice');
    vt.sessions.clear();
  });
  await test('message XP and the voice batch at the same moment: nothing is lost', async () => {
    await s.update({ xpPerMessageMin: 5, xpPerMessageMax: 5, xpCooldownSeconds: 0, chatCoinsPerMessage: 0 });
    await db.MemberProfile.update({ xp: 75, chatXp: 75, voiceXp: 0, level: 0, lastXpAt: null }, { where: { guildId: G, userId: 'new1' } });
    await Promise.all([L.grantVoiceXpBatch(G, ['new1', 'x', 'y'], 10), L.grantMessageXp(G, 'new1'), L.grantVoiceXpBatch(G, ['new1'], 10), L.grantMessageXp(G, 'new1')]);
    const p = await prof('new1');
    assert(Number(p.xp) === 105 && Number(p.voiceXp) === 20 && Number(p.chatXp) === 85, `${p.xp}/${p.voiceXp}/${p.chatXp}`);
    const earned = await ledger.history(G, 'new1');
    assert(p.level === 1 && p.crystals === 2 && earned.find((row) => row.kind === 'level')?.amount === 2, 'one reward at the level threshold');
  });
  await test('withLocks: overlapping key sets never deadlock and run one after another', async () => {
    const order = [];
    await Promise.all([
      withLocks(['a', 'b'], async () => { order.push('1s'); await new Promise((r) => setTimeout(r, 20)); order.push('1e'); }),
      withLocks(['b', 'a'], async () => { order.push('2s'); await new Promise((r) => setTimeout(r, 5)); order.push('2e'); }),
      withLocks(['c'], async () => order.push('3'))
    ]);
    assert(order.join() === '1s,3,1e,2s,2e' || order.join() === '3,1s,1e,2s,2e' || order.indexOf('1e') < order.indexOf('2s'), order.join());
  });
  results.forEach((r) => console.log(r.ok ? '✅' : '❌', r.l, r.ok ? '' : '\n   ' + r.e));
  console.log(`\nИтого: ${results.filter((r) => r.ok).length}/${results.length} прошли успешно`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
