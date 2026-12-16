// Шина событий (bot/utils/domainEvents.js, этап 1, шаг S1): порядок доставки, ошибка и зависание подписчика, полная
// очередь, неизвестные имена — и что события объявляются в настоящих местах (анти-рейд, тревожный режим, журнал
// наказаний, обращения, голос). Discord заменён заглушками.
process.env.DATABASE_PATH = './data/test_domain_events.sqlite';
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000071'; const U = '100000000000000071'; const M = '100000000000000072';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const db = require('../db'); await db.init();
  const bus = require('../bot/utils/domainEvents');
  const logger = require('../bot/utils/logger');
  const warns = []; logger.warn = (...a) => warns.push(a.join(' '));
  const fresh = () => { bus._reset(); bus._tune(); warns.length = 0; };

  await test('unknown event names: on() throws, emit() refuses and logs once', async () => {
    fresh();
    assert.throws(() => bus.on('ticket.closd', () => {}), /Unknown event/);
    assert.strictEqual(bus.emit('ticket.closd', { guildId: G }), false);
    assert.strictEqual(bus.emit('ticket.closd', { guildId: G }), false);
    assert.strictEqual(warns.length, 1, 'one log line per minute, not per event');
    assert.strictEqual(bus.stats().unknown, 2);
  });

  await test('an event without a server ID is refused', async () => {
    fresh();
    assert.strictEqual(bus.emit('raid.triggered', { reason: 'x' }), false);
    assert.strictEqual(bus.emit('raid.triggered', { guildId: 'abc' }), false);
  });

  await test('emit() returns at once and does not run subscribers in the same tick', async () => {
    fresh();
    let got = 0; bus.on('voice.ended', () => { got++; });
    assert.strictEqual(bus.emit('voice.ended', { guildId: G, userId: U, seconds: 5 }), true);
    assert.strictEqual(got, 0);
    await bus.drain();
    assert.strictEqual(got, 1);
  });

  await test('no subscribers: nothing is queued', async () => {
    fresh();
    for (let i = 0; i < 50; i++) bus.emit('voice.ended', { guildId: G, userId: U, seconds: i });
    assert.strictEqual(bus.stats().queued, 0);
    assert.strictEqual(bus.stats().emitted, 50);
  });

  await test('each subscriber sees the events in the order they were sent, even with slow async work', async () => {
    fresh();
    const a = []; const b = [];
    bus.on('voice.ended', async (e) => { await sleep(e.seconds % 3); a.push(e.seconds); });
    bus.on('voice.ended', (e) => { b.push(e.seconds); });
    for (let i = 0; i < 100; i++) bus.emit('voice.ended', { guildId: G, userId: U, seconds: i });
    await bus.drain();
    const want = [...Array(100).keys()];
    assert.deepStrictEqual(a, want); assert.deepStrictEqual(b, want);
    assert.strictEqual(bus.stats().delivered, 200);
  });

  await test('a failing subscriber (throw or rejected promise) does not stop the others', async () => {
    fresh();
    const seen = [];
    bus.on('raid.triggered', () => { throw new Error('boom'); });
    bus.on('raid.triggered', async () => { throw new Error('async boom'); });
    bus.on('raid.triggered', (e) => { seen.push(e.reason); });
    bus.emit('raid.triggered', { guildId: G, reason: 'r1' }); bus.emit('raid.triggered', { guildId: G, reason: 'r2' });
    await bus.drain();
    assert.deepStrictEqual(seen, ['r1', 'r2']);
    assert.strictEqual(bus.stats().failed, 4);
    assert.ok(warns.some((w) => /boom/.test(w)));
  });

  await test('a hanging subscriber holds up the queue only until the time limit', async () => {
    fresh(); bus._tune({ timeoutMs: 30 });
    const seen = [];
    bus.on('voice.ended', (e) => (e.seconds === 1 ? new Promise(() => {}) : null));
    bus.on('voice.ended', (e) => { seen.push(e.seconds); });
    bus.emit('voice.ended', { guildId: G, userId: U, seconds: 1 }); bus.emit('voice.ended', { guildId: G, userId: U, seconds: 2 });
    const t = Date.now(); await bus.drain();
    assert.deepStrictEqual(seen, [1, 2]);
    assert.ok(Date.now() - t < 1000);
    assert.strictEqual(bus.stats().slow, 1);
  });

  await test('the queue is bounded: past the limit events are dropped and counted', async () => {
    fresh(); bus._tune({ maxQueue: 5 });
    let got = 0; bus.on('voice.ended', () => { got++; });
    const ok = [...Array(8).keys()].map((i) => bus.emit('voice.ended', { guildId: G, userId: U, seconds: i }));
    assert.deepStrictEqual(ok, [true, true, true, true, true, false, false, false]);
    await bus.drain();
    assert.strictEqual(got, 5); assert.strictEqual(bus.stats().dropped, 3);
  });

  await test('the event is read-only, carries its name and time, and unsubscribing works', async () => {
    fresh();
    let ev = null; let n = 0;
    const off = bus.on('ticket.closed', (e) => { ev = e; n++; });
    bus.emit('ticket.closed', { guildId: G, ticketId: 1, number: 7, userId: U, closedBy: null, reason: undefined });
    await bus.drain();
    assert.ok(Object.isFrozen(ev)); assert.strictEqual(ev.name, 'ticket.closed'); assert.ok(ev.at > 0);
    assert.ok(!('reason' in ev), 'undefined fields are left out');
    off(); bus.emit('ticket.closed', { guildId: G, ticketId: 2 }); await bus.drain();
    assert.strictEqual(n, 1);
  });

  await test('an event sent from inside a subscriber is delivered after the current one', async () => {
    fresh();
    const order = [];
    bus.on('raid.triggered', (e) => { order.push('raid'); bus.emit('lockdown.started', { guildId: e.guildId, mode: 'lock' }); });
    bus.on('lockdown.started', () => { order.push('lockdown'); });
    bus.on('raid.triggered', () => { order.push('raid-2'); });
    bus.emit('raid.triggered', { guildId: G, reason: 'x' });
    await bus.drain();
    assert.deepStrictEqual(order, ['raid', 'raid-2', 'lockdown']);
  });

  // ---- the real places that announce events ----
  const sent = [];
  const fakeGuild = () => ({ id: G, client: { user: { id: '100000000000000099' } }, channels: { cache: new Map(), fetch: async () => null }, members: { fetch: async () => null } });

  await test('anti-raid announces raid.triggered once per alarm', async () => {
    fresh(); sent.length = 0; bus.on('raid.triggered', (e) => sent.push(e));
    const ar = require('../bot/modules/antiRaid'); ar._reset();
    const settings = { modConfig: JSON.stringify({ antiRaid: true, raidAction: 'alert' }) };
    assert.strictEqual(await ar.trigger(fakeGuild(), settings, 'волна входов'), true);
    assert.strictEqual(await ar.trigger(fakeGuild(), settings, 'ещё раз'), false, 'the cooldown is kept');
    await bus.drain();
    assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].reason, 'волна входов'); assert.strictEqual(sent[0].guildId, G);
  });

  await test('lockdown start and lift announce their events', async () => {
    fresh(); sent.length = 0; bus.on('lockdown.started', (e) => sent.push(e)); bus.on('lockdown.lifted', (e) => sent.push(e));
    const ld = require('../bot/modules/lockdown');
    const g = fakeGuild();
    assert.ok((await ld.start(g, { mode: 'lock', reason: 'тест', by: M })).ok);
    assert.ok((await ld.lift(g, { by: M })).ok);
    await bus.drain();
    assert.deepStrictEqual(sent.map((e) => e.name), ['lockdown.started', 'lockdown.lifted']);
    assert.strictEqual(sent[0].by, M); assert.strictEqual(sent[0].auto, false);
  });

  await test('a case in the punishment journal announces modcase.created', async () => {
    fresh(); sent.length = 0; bus.on('modcase.created', (e) => sent.push(e));
    const { recordAndAnnounce } = require('../bot/utils/modlog');
    const entry = await recordAndAnnounce(fakeGuild(), { userId: U, moderatorId: M, action: 'warn', reason: 'тест' });
    await bus.drain();
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].caseNumber, entry.caseNumber); assert.strictEqual(sent[0].action, 'warn'); assert.strictEqual(sent[0].moderatorId, M);
  });

  await test('closing a ticket announces ticket.closed once, even when closed twice', async () => {
    fresh(); sent.length = 0; bus.on('ticket.closed', (e) => sent.push(e));
    const t = require('../bot/modules/tickets');
    const ticket = await db.Ticket.create({ guildId: G, channelId: '800000000000000071', userId: U, number: 3, lastActivityAt: new Date() });
    const settings = await require('../bot/modules/leveling').getOrCreateSettings(G);
    await t.closeCore(fakeGuild(), null, ticket, { by: M, reason: 'решено', delayMs: 0, settings });
    await t.closeCore(fakeGuild(), null, ticket, { by: M, reason: 'решено', delayMs: 0, settings });
    await bus.drain();
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].ticketId, ticket.id); assert.strictEqual(sent[0].closedBy, M); assert.strictEqual(sent[0].reason, 'решено');
  });

  await test('leaving voice announces voice.ended with the whole stay, not the last 5-minute window', async () => {
    fresh(); sent.length = 0; bus.on('voice.ended', (e) => sent.push(e));
    const vt = require('../bot/modules/voiceTime');
    const st = (channelId) => ({ channelId, member: { id: U, user: { bot: false } }, guild: { id: G, afkChannelId: null } });
    await vt.trackVoiceState(st(null), st('800000000000000072'));
    vt.sessions.set(`${G}:${U}`, Date.now()); // a flush restarted the counting window …
    const realNow = Date.now; Date.now = () => realNow() + 125_000; // … and the member stays 125 s in all
    try {
      await vt.trackVoiceState(st('800000000000000072'), st(null));
      await vt.trackVoiceState(st('800000000000000072'), st(null)); // a second «left» without a session: nothing
    } finally { Date.now = realNow; }
    await bus.drain();
    assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].userId, U);
    assert.ok(sent[0].seconds >= 125 && sent[0].seconds < 130, String(sent[0].seconds));
  });

  await test('a missed «left voice» found by the flush also ends the stay', async () => {
    fresh(); sent.length = 0; bus.on('voice.ended', (e) => sent.push(e));
    const vt = require('../bot/modules/voiceTime');
    const st = (channelId) => ({ channelId, member: { id: M, user: { bot: false } }, guild: { id: G, afkChannelId: null } });
    await vt.trackVoiceState(st(null), st('800000000000000072'));
    const client = { guilds: { cache: new Map([[G, { voiceStates: { cache: new Map() } }]]) } }; // he is no longer in voice
    await vt.flushAll(client);
    await bus.drain();
    assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].userId, M);
    assert.ok(!vt.sessions.has(`${G}:${M}`));
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  await db.sequelize.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
