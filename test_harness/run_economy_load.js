// The economy under load (P3-3): a thousand operations at once — DARK Coins (wallet + journal with operation keys) and the
// coins of a server (balance + economy_tx, transfers with the treasury's tax). After it: every balance equals the sum of
// its journal, no balance is below zero, no operation key is written twice, nothing appears or disappears.
process.env.DATABASE_PATH = './data/test_economy_load.sqlite';
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

(async () => {
  const db = require('../db'); await db.init();
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  let seed = 42; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; }; // the same run every time
  const USERS = Array.from({ length: 50 }, (_, i) => `7000000000000${String(10000 + i)}`);
  const N = 1000;

  await test(`DARK Coins: ${N} grants, charges and repeated keys at once — balances equal the journal, keys unique`, async () => {
    const coins = require('../bot/modules/darkCoins');
    for (const u of USERS) await coins.move(u, 100, { kind: 'grant', opKey: `seed:${u}` });
    const ops = [];
    for (let i = 0; i < N; i++) {
      const u = USERS[rnd(USERS.length)];
      const delta = rnd(3) === 0 ? -(1 + rnd(60)) : 1 + rnd(40); // a third are charges, some of them more than the wallet has
      const key = rnd(10) === 0 && i > 0 ? `load:${i - 1}` : `load:${i}`; // every tenth repeats the previous key (a double click)
      ops.push({ u, delta, key });
    }
    const t0 = Date.now();
    const out = await Promise.allSettled(ops.map((o) => coins.move(o.u, o.delta, { kind: o.delta > 0 ? 'grant' : 'promo', opKey: o.key })));
    const ms = Date.now() - t0;
    const errors = out.filter((r) => r.status === 'rejected');
    assert(errors.every((r) => /Недостаточно/.test(r.reason.message)), 'only «not enough»: ' + errors.map((r) => r.reason.message).find((m) => !/Недостаточно/.test(m)));
    const keys = await db.sequelize.query('SELECT opKey, COUNT(*) AS n FROM dark_coin_tx GROUP BY opKey HAVING n > 1', { type: 'SELECT' });
    assert(keys.length === 0, 'a key written twice: ' + JSON.stringify(keys[0]));
    const dups = out.filter((r) => r.status === 'fulfilled' && r.value.duplicate).length;
    const distinct = new Set(ops.map((o) => o.key)).size;
    const written = await db.DarkCoinTx.count({ where: { kind: ['grant', 'promo'], opKey: { [require('sequelize').Op.like]: 'load:%' } } });
    assert(written + errors.length >= distinct && written <= distinct, `written ${written}, distinct ${distinct}`);
    assert(dups >= N - distinct - errors.length, `repeats noticed: ${dups}`);
    const sums = await db.sequelize.query('SELECT userId, SUM(amount) AS s, COUNT(*) AS n FROM dark_coin_tx GROUP BY userId', { type: 'SELECT' });
    const wallets = await db.DarkWallet.findAll({ raw: true });
    assert(wallets.length === USERS.length, 'wallets');
    for (const w of wallets) {
      const s = sums.find((x) => x.userId === w.userId);
      assert(Number(w.balance) >= 0, 'below zero: ' + w.userId);
      assert(Number(s.s) === Number(w.balance), `${w.userId}: journal ${s.s}, balance ${w.balance}`);
      const last = await db.DarkCoinTx.findOne({ where: { userId: w.userId }, order: [['id', 'DESC']], raw: true });
      assert(Number(last.balanceAfter) === Number(w.balance), `${w.userId}: last balanceAfter ${last.balanceAfter}, balance ${w.balance}`);
    }
    console.log(`   DARK Coins: ${N} operations in ${ms} ms, ${errors.length} refused for lack of coins, ${dups} repeats written once`);
  });

  await test(`server coins: ${N} transfers with a tax and grants at once — balances equal economy_tx, nothing lost`, async () => {
    const ledger = require('../bot/modules/econ/ledger');
    const G = '800000000000009001';
    await db.GuildSettings.findOrCreate({ where: { guildId: G }, defaults: { guildId: G } });
    for (const u of USERS) await ledger.give(G, u, 'balance', 200, 'admin');
    const ops = [];
    for (let i = 0; i < N; i++) {
      const from = USERS[rnd(USERS.length)]; let to = USERS[rnd(USERS.length)]; if (to === from) to = USERS[(USERS.indexOf(from) + 1) % USERS.length];
      ops.push(rnd(5) === 0 ? { give: true, to, n: 1 + rnd(20) } : { from, to, n: 1 + rnd(80), tax: rnd(4) === 0 ? 1 + rnd(5) : 0 });
    }
    const t0 = Date.now();
    const out = await Promise.allSettled(ops.map((o) => (o.give ? ledger.give(G, o.to, 'balance', o.n, 'admin') : ledger.move(G, o.from, o.to, 'balance', o.n, { tax: o.tax }))));
    const ms = Date.now() - t0;
    const failed = out.filter((r) => r.status === 'rejected');
    assert(!failed.length, 'errors: ' + failed.map((r) => r.reason.message).slice(0, 2).join(' | '));
    const refused = out.filter((r, i) => !ops[i].give && r.value && r.value.ok === false).length;
    const profiles = await db.MemberProfile.findAll({ where: { guildId: G }, raw: true });
    const sums = await db.sequelize.query("SELECT userId, SUM(amount) AS s FROM economy_tx WHERE guildId = ? AND currency = 'coins' GROUP BY userId", { replacements: [G], type: 'SELECT' });
    for (const p of profiles) {
      assert(Number(p.balance) >= 0, 'below zero: ' + p.userId);
      const s = Number(sums.find((x) => x.userId === p.userId)?.s || 0);
      assert(s === Number(p.balance), `${p.userId}: journal ${s}, balance ${p.balance}`);
    }
    const treasury = await ledger.treasuryOf(G);
    const given = 200 * USERS.length + ops.filter((o) => o.give).reduce((a, o) => a + o.n, 0);
    const total = profiles.reduce((a, p) => a + Number(p.balance), 0);
    assert(total + treasury === given, `given ${given}, now ${total} + treasury ${treasury}`);
    console.log(`   server coins: ${N} operations in ${ms} ms, ${refused} transfers refused for lack of coins, treasury ${treasury}`);
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
