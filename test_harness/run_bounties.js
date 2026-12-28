// The task board: the checks when a task is published (section off, the reward, the date, the limit, too little money), the
// reward held at once, taking (not one's own), the thread, handing in, rework, accepting (the reward minus the treasury tax,
// the «thank you» in the usefulness rating, the event), disputes (only a moderator who is not a side), cancelling, the clock
// (an open task past its date goes back, an unanswered hand-in is accepted), the passport count, the panel and the wiring.
process.env.DATABASE_PATH = './data/test_bounties.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000021'; const AUTHOR = '300000000000000101'; const WORKER = '300000000000000102'; const MOD = '300000000000000103'; const OTHER = '300000000000000104';
const CH = '850000000000000041';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const bounties = require('../bot/modules/bounties');
  const ledger = require('../bot/modules/econ/ledger');
  const bus = require('../bot/utils/domainEvents');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const done = []; bus.on('bounty.done', (e) => { done.push(e); });

  const s0 = await getOrCreateSettings(G);
  s0.economyMode = 'custom'; s0.economyFeatures = JSON.stringify({ bounties: true, treasury: true }); s0.currencyName = 'монет';
  s0.economyParams = JSON.stringify({ treasury: { dealTax: 10 } }); await s0.save();
  const balance = async (id) => Number((await db.MemberProfile.findOne({ where: { guildId: G, userId: id } }))?.balance || 0);
  const treasury = async () => Number((await db.GuildSettings.findOne({ where: { guildId: G }, attributes: ['treasury'], raw: true })).treasury || 0);
  await ledger.give(G, AUTHOR, 'balance', 1000, 'admin');

  const sent = []; const threadMsgs = [];
  const thread = { id: '850000000000000042', send: async (p) => { threadMsgs.push(p); } };
  const message = { id: '990000000000000011', edit: async () => {}, startThread: async () => thread };
  const channel = { id: CH, send: async (p) => { sent.push(p); return message; }, messages: { fetch: async () => message }, permissionsFor: () => ({ has: () => true }), isThread: () => false };
  const client = { channels: { cache: new Map([[CH, channel], [thread.id, thread]]), fetch: async (id) => (id === thread.id ? thread : channel) } };
  const text = (p) => JSON.stringify(p?.embeds?.[0]?.toJSON?.() || p?.embeds?.[0] || '') + (p?.content || '');
  const publish = async (opts, user = AUTHOR) => {
    const out = [];
    await bounties.create({ guild: { id: G }, channel, client, user: { id: user }, reply: async (p) => { out.push(p); } }, opts);
    return text(out[0]);
  };
  const mod = { permissions: { has: () => true } }; const plain = { permissions: { has: () => false } };
  const click = async (act, id, userId, member = plain) => {
    const out = [];
    await bounties.handleComponent({ customId: `bty:${act}:${id}`, guildId: G, client, message, member, user: { id: userId, bot: false },
      reply: async (p) => { out.push({ error: text(p) }); }, update: async (p) => { out.push({ card: p }); } });
    return out[0] || {};
  };
  const row = (id) => db.Bounty.findByPk(id);
  const hold = (id) => db.EconomyHold.findOne({ where: { toId: `bty:${id}` } });
  const base = { title: 'Нарисовать баннер', reward: 200, days: 3 };

  await test('publishing: the section off, the reward, the date, too little money', async () => {
    const s = await getOrCreateSettings(G); s.economyFeatures = JSON.stringify({ treasury: true }); await s.save();
    assert(/выключена/.test(await publish(base)));
    s.economyFeatures = JSON.stringify({ bounties: true, treasury: true }); await s.save();
    assert(/Награда — от 10/.test(await publish({ ...base, reward: 5 })), 'the minimum reward');
    assert(/Срок — от 1 до 14/.test(await publish({ ...base, days: 30 })), 'the longest date');
    assert(/Не хватает монет/.test(await publish({ ...base, reward: 5000 })));
    assert.strictEqual(await db.Bounty.count(), 0, 'nothing is left of a refused task');
    assert.strictEqual(await balance(AUTHOR), 1000);
  });

  let id;
  await test('a task holds its reward at once; its card has «Взять задачу»', async () => {
    assert(/опубликована/.test(await publish(base)));
    const b = await db.Bounty.findOne({ order: [['id', 'DESC']] }); id = b.id;
    assert.strictEqual(b.messageId, message.id);
    assert.strictEqual(await balance(AUTHOR), 800, 'the reward is taken from the author');
    assert.strictEqual((await hold(id)).status, 'bounty');
    assert(JSON.stringify(sent[0].components).includes(`bty:take:${id}`));
  });

  await test('taking: not one\'s own task; the worker gets a thread; only the worker hands in or gives up', async () => {
    assert(/Свою задачу/.test((await click('take', id, AUTHOR)).error));
    assert((await click('take', id, WORKER)).card);
    const b = await row(id);
    assert.strictEqual(b.status, 'taken'); assert.strictEqual(b.workerId, WORKER); assert.strictEqual(b.threadId, thread.id);
    assert(/взял\(а\) задачу/.test(threadMsgs[0].content));
    assert(/Задачу уже взяли/.test((await click('take', id, OTHER)).error));
    assert(/только исполнитель/.test((await click('submit', id, OTHER)).error));
    assert(/только её автор/.test((await click('cancel', id, WORKER)).error));
    assert(/только после срока/.test((await click('release', id, AUTHOR)).error), 'the author frees the worker only after the date');
  });

  await test('handing in, rework, handing in again; the author is told in the thread', async () => {
    await click('submit', id, WORKER);
    assert.strictEqual((await row(id)).status, 'review');
    assert(/работа сдана/.test(threadMsgs.at(-1).content));
    assert(/только автор/.test((await click('accept', id, WORKER)).error), 'the worker cannot accept their own work');
    await click('rework', id, AUTHOR);
    assert.strictEqual((await row(id)).status, 'taken');
    await click('submit', id, WORKER);
  });

  await test('accepting pays the worker minus the treasury tax, thanks them in the rating and sends the event', async () => {
    const card = (await click('accept', id, AUTHOR)).card;
    assert(/Принята и оплачена/.test(text(card)));
    assert(/Награда 200, налог 10%: 20.*Исполнителю начислено 180/.test(text(card)), text(card));
    assert.strictEqual(await balance(WORKER), 180, '200 minus 10 % tax');
    assert.strictEqual(await treasury(), 20);
    assert.strictEqual((await hold(id)).status, 'paid');
    const k = await db.Kudos.findOne({ where: { messageId: `bty:${id}` } });
    assert(k && k.category === 'task' && k.toId === WORKER && k.fromId === AUTHOR);
    const sum = await require('../bot/modules/kudos').summary(G, WORKER);
    assert(sum.rating > 0 && sum.skills.some((x) => x.key === 'task'), 'the usefulness rating and the skill');
    assert(done.some((e) => e.bountyId === id && e.userId === WORKER && e.reward === 200));
    assert(/уже в другом|не сдали/.test((await click('accept', id, AUTHOR)).error), 'paid once');
    assert.strictEqual(await balance(WORKER), 180);
    assert.deepStrictEqual(await bounties.portfolio(G, WORKER), { done: 1, earned: 200 });
  });

  await test('the «thank you» kind of the task board is not in the menu and cannot be sent by hand', async () => {
    const k = require('../bot/modules/kudos');
    assert(k.CATEGORIES.find((c) => c.key === 'task').menu === false);
    await assert.rejects(() => k.give(G, { id: OTHER }, { id: WORKER }, { messageId: '1', category: 'task' }), /Такого вида/);
  });

  await test('a dispute: only after handing in, decided only by a moderator who is not a side', async () => {
    await publish({ ...base, title: 'Перевести гайд', reward: 100 });
    const b = await db.Bounty.findOne({ order: [['id', 'DESC']] });
    await click('take', b.id, WORKER);
    assert(/когда работа сдана/.test((await click('dispute', b.id, AUTHOR)).error));
    await click('submit', b.id, WORKER);
    await click('dispute', b.id, AUTHOR);
    assert.strictEqual((await row(b.id)).status, 'disputed');
    assert(/решает модератор/.test((await click('toWorker', b.id, OTHER)).error));
    assert(/в своей задаче/.test((await click('toWorker', b.id, AUTHOR, mod)).error));
    const before = await balance(AUTHOR);
    await click('toAuthor', b.id, MOD, mod);
    assert.strictEqual((await row(b.id)).status, 'cancelled');
    assert.strictEqual(await balance(AUTHOR), before + 100, 'the reward is back with the author');
  });

  await test('cancelling an open task and the panel\'s cancel give the reward back', async () => {
    await publish({ ...base, title: 'Собрать пак', reward: 50 });
    const b = await db.Bounty.findOne({ order: [['id', 'DESC']] });
    const before = await balance(AUTHOR);
    await click('cancel', b.id, AUTHOR);
    assert.strictEqual(await balance(AUTHOR), before + 50);
    await publish({ ...base, title: 'Ещё задача', reward: 40 });
    const c = await db.Bounty.findOne({ order: [['id', 'DESC']] });
    await click('take', c.id, WORKER);
    assert.strictEqual(await bounties.cancelByAdmin(client, G, c.id), true);
    assert.strictEqual(await balance(AUTHOR), before + 50, 'the 40 came back as well');
    assert.strictEqual(await bounties.cancelByAdmin(client, G, c.id), false, 'once');
  });

  await test('the clock: an open task past its date goes back, an unanswered hand-in is accepted; the limit per author', async () => {
    await publish({ ...base, title: 'Просрочка', reward: 30, days: 1 });
    const late = await db.Bounty.findOne({ order: [['id', 'DESC']] });
    await publish({ ...base, title: 'Молчание', reward: 30, days: 1 });
    const silent = await db.Bounty.findOne({ order: [['id', 'DESC']] });
    await click('take', silent.id, WORKER); await click('submit', silent.id, WORKER);
    await publish({ ...base, title: 'Третья', reward: 30 });
    assert(/это предел \(3\)/.test(await publish({ ...base, title: 'Четвёртая', reward: 30 })), 'three live tasks per author');
    const before = await balance(WORKER);
    await bounties.tick(client, Date.now() + 4 * 86400000);
    assert.strictEqual((await row(late.id)).status, 'expired');
    assert.strictEqual((await row(silent.id)).status, 'done');
    assert.strictEqual(await balance(WORKER), before + 27);
  });

  await test('the passport counts accepted tasks; the panel lists tasks with a cancel button', async () => {
    const d = await require('../bot/modules/passport').gather(G, WORKER, {});
    assert(d.tasks.done >= 2, 'board cards + accepted tasks');
    const ejs = require('ejs');
    const view = path.join(__dirname, '..', 'web', 'views', 'dashboard', 'economy-deals.ejs');
    const src = fs.readFileSync(view, 'utf8');
    assert(src.includes('/economy-deals/bounty/') && src.includes("on.includes('bounties')"));
    assert(typeof ejs.compile === 'function');
  });

  await test('the wiring: the command, the buttons, the clock, the economy section, the event, the ledger', () => {
    const cmd = require('../bot/commands/economy/bounty');
    assert.strictEqual(cmd.data.name, 'bounty');
    const ic = fs.readFileSync(path.join(__dirname, '..', 'bot', 'events', 'interactionCreate.js'), 'utf8');
    assert(ic.includes("require('../modules/bounties').isBountyComponent(interaction)"));
    assert(fs.readFileSync(path.join(__dirname, '..', 'bot', 'events', 'ready.js'), 'utf8').includes("require('../modules/bounties').start(client)"));
    assert(require('../bot/modules/econ/config').FEATURES.some((f) => f.key === 'bounties'));
    assert(require('../bot/utils/domainEvents').EVENTS['bounty.done']);
    assert(require('../bot/modules/customCommands').EVENT_TRIGGERS['bounty.done']);
    assert(require('../bot/modules/econ/ledger').KIND_LABELS.bounty_in);
    assert(require('../web/modules').PAGE_NEEDS['economy-deals'].includes('bounties'));
  });

  await test('board: payment can only be released once by the author', async () => {
    const board = require('../bot/modules/forumBoard');
    const card = await db.BoardCard.create({ guildId:G, channelId:CH, title:'Test', stage:'doing', createdBy:AUTHOR, assigneeId:WORKER });
    await ledger.give(G,AUTHOR,'balance',100,'admin');
    const input = { guildId:G, channelId:CH, authorId:AUTHOR, title:card.title, reward:100, days:1, board:card };
    const job = await bounties.open(input);
    await assert.rejects(bounties.open(input));
    await assert.rejects(board.moveTo(client,card,'done',OTHER));
    const start = await balance(WORKER);
    await board.moveTo(client,card,'done',AUTHOR);
    assert.strictEqual((await job.reload()).status,'done');
    const paid = await balance(WORKER);
    assert(paid > start);
    await board.moveTo(client,card,'done',AUTHOR);
    assert.strictEqual(await balance(WORKER), paid);
  });
  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  await db.sequelize.close();
  process.exit(failed ? 1 : 0);
})();
