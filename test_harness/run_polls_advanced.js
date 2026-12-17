// Advanced polls: the count (weights, handed votes one step only, ranked choice with instant runoff, a full tie), who may vote
// (a role, days on the server), the weight kept at the vote, the ranked ballot step by step (a stale menu), handing the vote
// (not to oneself, not on, cancelled by one's own vote), the result text, the command's checks, the panel and the wiring.
process.env.DATABASE_PATH = './data/test_polls_advanced.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000031'; const COUNCIL = '860000000000000031'; const MEMBERS = '860000000000000032';
const U = (n) => `30000000000000020${n}`;
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const polls = require('../bot/modules/polls');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const s = await getOrCreateSettings(G);
  s.pollConfig = JSON.stringify({ roleWeights: [{ roleId: COUNCIL, weight: 3 }], delegation: true }); await s.save();

  await test('the count: weights, a handed vote counts with the delegate who voted, never on and not when the giver voted', () => {
    const r = polls.tally(2, { a: [0], b: [1], c: [1] }, { weights: { a: 3 } });
    assert.deepStrictEqual(r.counts, [3, 2]); assert.strictEqual(r.total, 5);
    const d = polls.tally(2, { a: [0], b: [1] }, { delegates: { x: 'a', y: 'a', b: 'a', z: 'q' } });
    assert.deepStrictEqual(d.counts, [3, 1], 'x and y count with a; b voted itself; q did not vote');
  });

  await test('ranked choice: the last option drops out until one has more than half; a full tie has no winner', () => {
    // 0: 4 first places, 1: 3, 2: 2 — nobody has more than half (9); 2 drops, its voters go to 1 → 1 wins 5 to 4
    const votes = {}; let k = 0;
    const add = (n, list) => { for (let i = 0; i < n; i++) votes[`v${k++}`] = list; };
    add(4, [0, 1, 2]); add(3, [1, 0, 2]); add(2, [2, 1, 0]);
    const r = polls.tally(3, votes, { ranked: true });
    assert.deepStrictEqual(r.counts, [4, 3, 2]);
    assert.strictEqual(r.winner, 1, 'the runoff winner, not the most first places');
    assert.strictEqual(r.rounds.length, 2); assert.deepStrictEqual(r.rounds[1], [4, 5, null]);
    assert.strictEqual(polls.tally(2, { a: [0, 1], b: [1, 0] }, { ranked: true }).winner, null);
    assert.strictEqual(polls.tally(3, { a: [2] }, { ranked: true }).winner, 2);
  });

  await test('who may vote: a role, days on the server; the weight is the largest of the member\'s roles', () => {
    const member = (roles, days) => ({ roles: { cache: new Set(roles) }, joinedTimestamp: Date.now() - days * 86400000 });
    assert(/ролью/.test(polls.voteRefusal(member([], 100), { roleId: MEMBERS })));
    assert(/через 30 дн/.test(polls.voteRefusal(member([MEMBERS], 3), { roleId: MEMBERS, minDays: 30 })));
    assert.strictEqual(polls.voteRefusal(member([MEMBERS], 40), { roleId: MEMBERS, minDays: 30 }), null);
    assert.strictEqual(polls.weightOf(member([COUNCIL], 1), { roleWeights: [{ roleId: COUNCIL, weight: 3 }, { roleId: MEMBERS, weight: 2 }] }), 3);
    assert.strictEqual(polls.weightOf(member([], 1), { roleWeights: [{ roleId: COUNCIL, weight: 3 }] }), 1);
  });

  const mk = async (rules, options = ['Альфа', 'Бета', 'Гамма']) => db.Poll.create({ guildId: G, channelId: '850000000000000051', messageId: String(Date.now()) + Math.floor(Math.random() * 1000), question: 'Куда едем?',
    options: JSON.stringify(options.map((label, i) => ({ emoji: `${i + 1}️⃣`, label }))), endsAt: new Date(Date.now() + 3600000), anonymous: true, multi: rules.mode === 'ranked', rules: JSON.stringify(rules) });
  const member = (roles = [], days = 100) => ({ roles: { cache: new Set(roles) }, joinedTimestamp: Date.now() - days * 86400000 });
  const press = async (p, user, idx, m = member()) => { const r = []; await polls.handlePollButton({ customId: `${polls.VOTE}${p.id}:${idx}`, user: { id: user }, member: m, reply: async (x) => r.push(x) }); return JSON.stringify(r[0]); };
  const extra = async (customId, user, { values, m = member(), users } = {}) => {
    const r = [];
    await polls.handleExtra({ customId, guildId: G, user: { id: user }, member: m, values, users, reply: async (x) => r.push(x), update: async (x) => r.push(x) });
    return r[0];
  };
  const text = (p) => JSON.stringify(p?.embeds?.[0]?.toJSON?.() || p?.embeds?.[0] || '');

  await test('a weighted poll for one role: refused without it, the weight kept at the vote', async () => {
    const p = await mk({ mode: 'plain', roleId: MEMBERS, weighted: true });
    assert(/ролью/.test(await press(p, U(1), 0, member([]))));
    await press(p, U(1), 0, member([MEMBERS, COUNCIL]));
    await press(p, U(2), 1, member([MEMBERS]));
    await p.reload();
    assert.deepStrictEqual(polls.extraOf(p).weights, { [U(1)]: 3, [U(2)]: 1 });
    const r = polls.tally(3, polls.parseVotes(p), polls.extraOf(p));
    assert.deepStrictEqual(r.counts, [3, 1, 0]);
  });

  await test('the ranked ballot step by step; a stale menu shows the ballot as it is; the last place fills itself', async () => {
    const p = await mk({ mode: 'ranked' });
    const btns = JSON.stringify(polls.voteButtons(p).map((r) => r.toJSON()));
    assert(btns.includes(`poll:x:rank:${p.id}`) && !btns.includes(polls.VOTE), 'one button, no option buttons');
    const start = await extra(`poll:x:rank:${p.id}`, U(3));
    assert(JSON.stringify(start.components).includes(`poll:x:pick:${p.id}:0`));
    await extra(`poll:x:pick:${p.id}:0`, U(3), { values: ['2'] });
    const stale = await extra(`poll:x:pick:${p.id}:0`, U(3), { values: ['1'] }); // an older menu step: starts over
    await p.reload(); assert.deepStrictEqual(polls.parseVotes(p)[U(3)], [1]);
    assert(/Пока так/.test(text(stale)));
    const last = await extra(`poll:x:pick:${p.id}:1`, U(3), { values: ['0'] });
    await p.reload(); assert.deepStrictEqual(polls.parseVotes(p)[U(3)], [1, 0, 2]);
    assert(/сохранён/.test(text(last)) && !last.components.length);
    assert(/не рейтинговое/.test(text(await extra(`poll:x:rank:${(await mk({ mode: 'plain', weighted: true })).id}`, U(3)))));
  });

  await test('handing the vote: not to oneself, not to one who handed theirs, not on; one\'s own vote cancels it', async () => {
    const p = await mk({ mode: 'plain', delegation: true });
    assert(JSON.stringify(polls.voteButtons(p).map((r) => r.toJSON())).includes(`poll:x:dlg:${p.id}`));
    assert(/Себе/.test(text(await extra(`poll:x:dlgto:${p.id}`, U(4), { values: [U(4)] }))));
    assert(/у <@/.test(text(await extra(`poll:x:dlgto:${p.id}`, U(4), { values: [U(5)] }))));
    assert(/сам передал/.test(text(await extra(`poll:x:dlgto:${p.id}`, U(6), { values: [U(4)] }))), 'not to one who handed theirs');
    assert(/дальше нельзя/.test(text(await extra(`poll:x:dlgto:${p.id}`, U(5), { values: [U(6)] }))), 'a delegate cannot hand on');
    await extra(`poll:x:dlgto:${p.id}`, U(7), { values: [U(5)] });
    await press(p, U(5), 1);
    await p.reload();
    assert.deepStrictEqual(polls.tally(3, polls.parseVotes(p), polls.extraOf(p)).counts, [0, 3, 0], 'U5 carries U4 and U7');
    await press(p, U(7), 0);
    await p.reload();
    assert(!polls.extraOf(p).delegates[U(7)], 'voting cancels the handing');
    assert.deepStrictEqual(polls.tally(3, polls.parseVotes(p), polls.extraOf(p)).counts, [1, 2, 0]);
    await extra(`poll:x:undlg:${p.id}`, U(4));
    await p.reload(); assert(!polls.extraOf(p).delegates[U(4)]);
    const off = await mk({ mode: 'plain', weighted: true });
    assert(/не передают/.test(text(await extra(`poll:x:dlg:${off.id}`, U(4)))));
  });

  await test('the result: the runoff winner gets the trophy, the rounds and weights are named', async () => {
    const p = await mk({ mode: 'ranked', weighted: true });
    const e = polls.resultEmbed(p, [4, 3, 2], undefined, { winner: 1, rounds: [[4, 3, 2], [4, 5, null]], delegated: 1 }).toJSON();
    assert(/🏆 2️⃣ Бета/.test(e.description) && !/🏆 1️⃣/.test(e.description));
    assert(/Тур 2/.test(e.description) && /с весом ролей/.test(e.description) && /Переданных голосов: 1/.test(e.description));
  });

  await test('the command: ranked needs three options, weights must be set, delegation can be off, a date is needed', async () => {
    const cmd = require('../bot/commands/utility/poll');
    const run = async (opts, cfg) => {
      if (cfg) { s.pollConfig = JSON.stringify(cfg); await s.save(); }
      const out = [];
      const get = (k) => (opts[k] === undefined ? null : opts[k]);
      await cmd.execute({ guild: { id: G }, guildId: G, user: { id: U(9), username: 'u' }, member: { permissions: { has: () => true } }, channel: { permissionsFor: () => ({ has: () => true }) },
        options: { getString: get, getBoolean: get, getInteger: get, getRole: (k) => (opts[k] ? { id: opts[k] } : null) },
        reply: async (p) => { out.push(p); }, fetchReply: async () => ({ id: '1', channelId: '2', react: async () => {} }), editReply: async () => {} });
      return text(out[0]);
    };
    assert(/хотя бы 3 варианта/.test(await run({ question: 'Q', options: 'A | B', mode: 'ranked', duration: '1h' })));
    assert(/Веса ролей ещё не заданы/.test(await run({ question: 'Q', options: 'A | B', weighted: true, duration: '1h' }, { roleWeights: [], delegation: false })));
    assert(/Передача голосов .* выключена/.test(await run({ question: 'Q', options: 'A | B', delegation: true, duration: '1h' })));
    assert(/должен быть срок/.test(await run({ question: 'Q', options: 'A | B | C', mode: 'ranked' })));
  });

  await test('the panel and the wiring: weights and delegation in the poll settings, the menu routed', () => {
    const mc = require('../bot/utils/moduleConfig');
    const f = mc.fromForm('polls', { _fields: 'roleWeights,delegation', roleWeights_0_roleId: COUNCIL, roleWeights_0_weight: '4', delegation: 'on' });
    const v = f.values || f.value || f;
    assert(JSON.stringify(v).includes(COUNCIL) && JSON.stringify(v).includes('4'));
    const view = fs.readFileSync(path.join(__dirname, '..', 'web', 'views', 'dashboard', 'polls.ejs'), 'utf8');
    assert(view.includes('roleWeights_') && view.includes('name="delegation"'));
    const ic = fs.readFileSync(path.join(__dirname, '..', 'bot', 'events', 'interactionCreate.js'), 'utf8');
    assert(ic.includes("require('../modules/polls').isPollExtra(interaction)"));
  });

  await test('quadratic: k votes cost k²; the budget holds; votes add up per option; the menus and the result note', async () => {
    assert.strictEqual(polls.qvCost([0, 0, 0, 1]), 10);
    const r = polls.tally(3, { a: [0, 0, 0], b: [1, 2], c: [1] }, { quadratic: true, weights: { c: 2 } });
    assert.deepStrictEqual(r.counts, [3, 3, 1]); assert.strictEqual(r.voters, 3);
    const p = await mk({ mode: 'quadratic', credits: 9 });
    let v = await extra(`${polls.EXTRA}qv:${p.id}`, U(7));
    assert(/из 9 кредитов/.test(text(v)), text(v));
    for (let i = 0; i < 4; i++) v = await extra(`${polls.EXTRA}qadd:${p.id}`, U(7), { values: ['0'] }); // 1+3+5 = 9, the 4th is refused
    await p.reload();
    assert.deepStrictEqual(polls.parseVotes(p)[U(7)], [0, 0, 0]);
    assert(!JSON.stringify(v.components.map((c) => c.toJSON())).includes('qadd'), 'nothing left to add');
    v = await extra(`${polls.EXTRA}qdel:${p.id}`, U(7), { values: ['0'] });
    v = await extra(`${polls.EXTRA}qadd:${p.id}`, U(7), { values: ['1'] });
    await p.reload();
    assert.deepStrictEqual(polls.parseVotes(p)[U(7)], [0, 0, 1], 'cost 4 + 1 = 5');
    assert(/Квадратичное/.test(JSON.stringify(polls.resultEmbed(p, [2, 1, 0], undefined, { counts: [2, 1, 0], voters: 1 }).toJSON())));
    assert(/кнопкой под ним/.test(await press(p, U(8), 0)), 'no plain vote buttons on a quadratic poll');
    assert(/не квадратичное/.test(text(await extra(`${polls.EXTRA}qv:${(await mk({ mode: 'ranked' })).id}`, U(7)))));
    assert(JSON.stringify(polls.voteButtons(p).map((x) => x.toJSON())).includes(`${polls.EXTRA}qv:`));
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  await db.sequelize.close();
  process.exit(failed ? 1 : 0);
})();
