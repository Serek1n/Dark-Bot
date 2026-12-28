// Свои команды на событиях бота (bot/modules/customCommands.js, вид «event»): правило срабатывает на событие шины
// (bot/utils/domainEvents.js); участник — тот, с кем это случилось; {event.*} в ответе; тревоги без участника — в канал;
// условия, перезарядка и лимит сервера работают как у остальных правил; цепочка не длиннее трёх шагов; панель.
process.env.DATABASE_PATH = './data/test_cc_events.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000094'; const U = '200000000000000011'; const BOT = '100000000000000079';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

function fakeClient() {
  const sent = [];
  const chan = (id) => ({ id, name: 'c' + id, send: async (p) => { sent.push({ to: id, p }); return { id: '1' }; } });
  const channels = new Map([['300000000000000001', chan('300000000000000001')], ['300000000000000002', chan('300000000000000002')]]);
  const roles = new Map([['400000000000000001', { id: '400000000000000001', name: 'Спасибо', permissions: { has: () => false }, position: 1 }]]);
  const guild = { id: G, ownerId: '1', channels: { cache: channels }, roles: { cache: roles }, iconURL: () => null };
  const user = { id: U, username: 'u', bot: false, send: async (p) => { sent.push({ to: 'dm', p }); }, displayAvatarURL: () => null };
  const member = { id: U, user, guild, displayName: 'U', permissions: { has: () => false }, roles: { highest: { position: 3 }, cache: new Map(), add: async (r) => { member.roles.cache.set(r.id || r, r); }, remove: async () => {} } };
  const botUser = { id: BOT, username: 'bot', bot: true };
  guild.members = { me: { id: BOT, user: botUser, permissions: { has: () => true }, roles: { highest: { position: 10 } } }, fetch: async (id) => (id === U ? member : null) };
  guild.client = { user: botUser };
  return { client: { user: botUser, guilds: { cache: new Map([[G, guild]]) } }, guild, member, sent };
}

(async () => {
  const db = require('../db'); await db.init();
  const cc = require('../bot/modules/customCommands');
  const bus = require('../bot/utils/domainEvents');
  const settings = await require('../bot/modules/leveling').getOrCreateSettings(G);
  settings.customCommandsEnabled = true; await settings.save();
  const rule = (key, actions, extra = {}) => db.CustomCommand.create({ guildId: G, createdBy: U, updatedBy: U, trigger: cc.storedTrigger('event', key, Math.random().toString(36).slice(2)), kind: 'event', response: extra.response || '', conditionsJson: JSON.stringify(extra.conditions || {}), actionsJson: JSON.stringify(actions), cooldownSec: extra.cooldownSec ?? 0, enabled: true });
  const clean = async () => { await db.CustomCommand.destroy({ where: {} }); cc._reset(); bus._reset(); };

  await test('a ticket is opened: the answer goes into the ticket channel with its number, the author gets a role', async () => {
    await clean(); const f = fakeClient();
    await rule('ticket.opened', { reply: true, giveRole: '400000000000000001' }, { response: 'Обращение №{event.number} открыто' });
    const n = await cc.onEvent({ name: 'ticket.opened', guildId: G, userId: U, channelId: '300000000000000002', number: 7, depth: 0 }, f.client);
    assert.strictEqual(n, 1);
    assert.strictEqual(f.sent[0].to, '300000000000000002');
    assert.strictEqual(f.sent[0].p.content, 'Обращение №7 открыто');
    assert.ok(f.member.roles.cache.has('400000000000000001'));
  });

  await test('an event without a member (an alarm) answers in the chosen channel; without a channel it fails and is in the history', async () => {
    await clean(); const f = fakeClient();
    await rule('raid.triggered', { reply: true, channelId: '300000000000000001' }, { response: 'Тревога: {event.reason}' });
    assert.strictEqual(await cc.onEvent({ name: 'raid.triggered', guildId: G, reason: 'много входов', depth: 0 }, f.client), 1);
    assert.deepStrictEqual(f.sent.map((x) => [x.to, x.p.content]), [['300000000000000001', 'Тревога: много входов']]);
    await clean(); const f2 = fakeClient();
    await rule('lockdown.lifted', { reply: true }, { response: 'Снято' });
    await cc.onEvent({ name: 'lockdown.lifted', guildId: G, restored: 3, depth: 0 }, f2.client);
    assert.strictEqual(f2.sent.length, 0, 'no channel and no member: nothing is sent');
  });

  await test('the member is the one it happened to; gone members and bots start nothing; conditions hold', async () => {
    await clean(); const f = fakeClient();
    await rule('voice.ended', { reply: true }, { response: 'Ты был в голосе {event.minutes} мин.', conditions: { roles: ['400000000000000001'] } });
    assert.strictEqual(await cc.onEvent({ name: 'voice.ended', guildId: G, userId: U, seconds: 600, depth: 0 }, f.client), 0, 'no role yet');
    f.member.roles.cache.set('400000000000000001', {});
    assert.strictEqual(await cc.onEvent({ name: 'voice.ended', guildId: G, userId: U, seconds: 600, depth: 0 }, f.client), 1);
    assert.deepStrictEqual(f.sent.map((x) => [x.to, x.p.content]), [['dm', 'Ты был в голосе 10 мин.']]);
    assert.strictEqual(await cc.onEvent({ name: 'voice.ended', guildId: G, userId: '200000000000000099', seconds: 60, depth: 0 }, f.client), 0);
  });

  await test('rewards go to the participant and never to the bot during memberless events', async () => {
    await clean(); const f = fakeClient();
    const channelId = '300000000000000001';
    await rule('lfg.started', { reply: true, channelId, xp: 12, coins: 25 }, { response: 'Группа собрана' });
    await rule('ticket.opened', { reply: false, xp: 12, coins: 25 });
    await cc.onEvent({ name: 'lfg.started', guildId: G }, f.client);
    assert.strictEqual(f.sent[0].p.content, 'Группа собрана');
    assert.strictEqual(await db.MemberProfile.findOne({ where: { guildId: G, userId: BOT } }), null);
    await cc.onEvent({ name: 'ticket.opened', guildId: G, userId: U }, f.client);
    const profile = await db.MemberProfile.findOne({ where: { guildId: G, userId: U } });
    assert.strictEqual(profile.xp, 12);
    assert.strictEqual(profile.balance, 25);
  });

  await test('the module off, the rule off, an unknown event: nothing', async () => {
    await clean(); const f = fakeClient();
    const r = await rule('modcase.created', { reply: true, channelId: '300000000000000001' }, { response: 'Дело #{event.case}' });
    settings.customCommandsEnabled = false; await settings.save();
    assert.strictEqual(await cc.onEvent({ name: 'modcase.created', guildId: G, userId: U, caseNumber: 5, depth: 0 }, f.client), 0);
    settings.customCommandsEnabled = true; await settings.save();
    await r.update({ enabled: false });
    assert.strictEqual(await cc.onEvent({ name: 'modcase.created', guildId: G, userId: U, caseNumber: 5, depth: 0 }, f.client), 0);
    assert.strictEqual(await cc.onEvent({ name: 'no.such', guildId: G, depth: 0 }, f.client), 0);
  });

  await test('the chain depth: events caused by a rule carry the depth, at 3 the rules stop', async () => {
    await clean(); const f = fakeClient();
    await rule('modcase.created', { reply: true, channelId: '300000000000000001' }, { response: 'Дело #{event.case}' });
    assert.strictEqual(await cc.onEvent({ name: 'modcase.created', guildId: G, userId: U, caseNumber: 1, depth: 2 }, f.client), 1);
    assert.strictEqual(await cc.onEvent({ name: 'modcase.created', guildId: G, userId: U, caseNumber: 2, depth: 3 }, f.client), 0);
    // what a rule's actions emit is one step deeper
    const seen = [];
    bus.on('lockdown.started', (e) => { seen.push(e.depth); });
    await bus.withDepth(2, async () => { await new Promise((r) => setTimeout(r, 5)); bus.emit('lockdown.started', { guildId: G, mode: 'lock' }); });
    bus.emit('lockdown.started', { guildId: G, mode: 'lock' });
    await bus.drain();
    assert.deepStrictEqual(seen, [2, 0]);
    assert.strictEqual(bus.MAX_DEPTH, 3);
  });

  await test('through the bus: subscribe once, the rules run on emit, the cooldown holds', async () => {
    await clean(); const f = fakeClient();
    await rule('ticket.closed', { reply: true, channelId: '300000000000000001' }, { response: 'Закрыто №{event.number}', cooldownSec: 60 });
    cc.subscribe(f.client); cc.subscribe(f.client);
    bus.emit('ticket.closed', { guildId: G, userId: U, number: 3, ticketId: 1 });
    bus.emit('ticket.closed', { guildId: G, userId: U, number: 4, ticketId: 2 });
    await bus.drain(); await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(f.sent.map((x) => x.p.content), ['Закрыто №3'], 'the second one is in the cooldown');
    await require('../bot/modules/automationRuns').flush();
    const runs = await db.AutomationRun.findAll({ where: { guildId: G } });
    assert.ok(runs.some((r) => r.ruleKind === 'event' && r.outcome === 'ok'));
  });

  await test('panel: an event rule is saved and listed', async () => {
    await clean();
    const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
    stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
    stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: U }; q.access = { full: true, scopes: new Set() }; n(); } });
    stub('discordApi.js', { getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [{ id: '300000000000000001', name: 'общий', type: 0 }], getGuildRoles: async () => [],
      getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: { get: async () => ({ data: [] }) } });
    const express = require('express');
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use((q, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => String(d); n(); });
    require('../web/modules');
    app.use('/dashboard', require('../web/routes/dashboard/customCommands'));
    const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
    try {
      const post = (pairs) => fetch(`${base}/custom-commands`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(pairs).toString() });
      let r = await post([['kind', 'event'], ['eventKey', 'nope'], ['act_reply', 'on'], ['response', 'x']]);
      assert.ok(/invalid=1/.test(r.headers.get('location')));
      r = await post([['kind', 'event'], ['eventKey', 'ticket.opened'], ['act_reply', 'on'], ['response', 'Привет, №{event.number}'], ['act_thread', 'on'], ['cond_channels', '300000000000000001']]);
      assert.ok(/saved=1/.test(r.headers.get('location')), r.headers.get('location'));
      const [row] = await db.CustomCommand.findAll({ where: { guildId: G } });
      const n = cc.normalize(row.get({ plain: true }));
      assert.ok(n.kind === 'event' && n.key === 'ticket.opened' && n.actions.thread === false);
      assert.deepStrictEqual(JSON.parse(row.conditionsJson).channels, []);
      assert.deepStrictEqual(cc.normalize({ ...row.get({ plain: true }), conditionsJson: '{"channels":["300000000000000001"]}' }).conditions.channels, []);
      const page = await (await fetch(`${base}/custom-commands`)).text();
      assert.ok(/value="event"/.test(page) && /Открыто обращение/.test(page) && /name="eventKey"/.test(page));
      assert(page.includes('Эта ветка выполняется сразу.'));
    } finally { server.close(); }
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  await db.sequelize.close();
  process.exit(failed ? 1 : 0);
})();
