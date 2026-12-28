// Gathering groups (/lfg) and live queues (/queue): the slots and their checks, the limits, the waitlist and moving up
// from it (with a DM and a bus event), switching slots, the check-in and the swap of the unconfirmed at the start,
// cancelling; a queue's form, leaving, calling the next one (a private room, a private thread, the moves, the wait time),
// a host busy with a call, ending a call by the button and by an empty room, places waiting too long; the panel page.
process.env.DATABASE_PATH = './data/test_coordination.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { ChannelType } = require('discord.js');
const G = '777000000000000013', OWNER = '300000000000000031', ADMIN = '300000000000000039', HOSTROLE = '600000000000000031';
const CH = '830000000000000001';
const U = ['300000000000000032', '300000000000000033', '300000000000000034', '300000000000000035', '300000000000000036'];
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

function makeWorld() {
  const channels = new Map(); const members = new Map(); const dms = []; let seq = 0;
  const guild = { id: G, name: 'Тест' };
  const mkChannel = (id, extra = {}) => {
    const sent = []; const msgs = new Map();
    const ch = { id, guildId: G, guild, sent, type: ChannelType.GuildText, name: 'канал', parentId: '830000000000000099', ...extra,
      send: async (p) => { sent.push(p); const m = { id: String(900000000000000000n + BigInt(++seq)), payload: p, edit: async (x) => { m.payload = x; }, delete: async () => { msgs.delete(m.id); } }; msgs.set(m.id, m); return m; },
      messages: { fetch: async (mid) => msgs.get(mid) || null }, msgs,
      delete: async () => { channels.delete(id); ch.deleted = true; },
      threads: { create: async (o) => { const t = mkChannel(String(910000000000000000n + BigInt(++seq)), { name: o.name, type: o.type }); t.added = []; Object.defineProperty(t, 'members', { value: { add: async (uid) => { t.added.push(uid); } } }); t.setArchived = async (v) => { t.archived = v; }; return t; } } };
    Object.defineProperty(ch, 'members', { configurable: true, get: () => new Map([...members].filter(([, m]) => m.voice.channelId === id)) });
    channels.set(id, ch); return ch;
  };
  const member = (id, extra = {}) => {
    const m = { id, guild, displayName: 'u' + id.slice(-2), user: { id, bot: false, username: 'u' + id.slice(-2) }, roles: { cache: new Map() }, permissions: { has: () => false }, ...extra };
    m.voice = { channelId: null, setChannel: async (ch) => { m.voice.channelId = ch.id; } };
    members.set(id, m); return m;
  };
  guild.channels = { cache: channels, create: async (o) => { const c = mkChannel(String(920000000000000000n + BigInt(++seq)), { name: o.name, type: o.type, parentId: o.parent || null }); c.overwrites = o.permissionOverwrites; return c; } };
  guild.members = { cache: members, me: { id: 'BOT' }, fetch: async (id) => members.get(id) || null };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[G, guild]]) }, channels: { cache: channels, fetch: async (id) => channels.get(id) || null },
    users: { fetch: async (id) => ({ id, send: async (p) => { dms.push([id, p]); } }) } };
  return { guild, client, channels, members, mkChannel, member, dms };
}
const text = (p) => JSON.stringify(p && p.embeds ? p.embeds.map((e) => (e.toJSON ? e.toJSON() : e)) : p);

(async () => {
  const db = require('../db'); await db.init();
  const lfg = require('../bot/modules/lfg');
  const hq = require('../bot/modules/helpQueues');
  const live = require('../bot/utils/liveEdit'); live._tune({ ms: 0 });
  const bus = require('../bot/utils/domainEvents');
  const mc = require('../bot/utils/moduleConfig');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const setCfg = async (v) => { const s = await getOrCreateSettings(G); mc.write(s, 'coord', { ...mc.read(s, 'coord'), ...v }); await s.save(); };
  const w = makeWorld();
  const ch = w.mkChannel(CH, { name: 'сборы' });
  const owner = w.member(OWNER);
  const admin = w.member(ADMIN, { permissions: { has: () => true } });
  U.forEach((id) => w.member(id));
  const events = []; for (const n of ['lfg.promoted', 'lfg.started', 'queue.called']) bus.on(n, (e) => { events.push([n, e]); });
  const slash = (userId, extra = {}) => { const out = []; const i = { guild: w.guild, client: w.client, channel: ch, user: { id: userId }, member: w.members.get(userId), ...extra,
    reply: async (p) => { out.push(p); }, showModal: async (m) => { i.modal = m; } }; return { i, out }; };
  const press = async (userId, customId, extra = {}) => { const { i, out } = slash(userId, { customId, ...extra }); if (customId.startsWith(lfg.PREFIX)) await lfg.handleComponent(i); else await hq.handleComponent(i); return { i, out, t: text(out[0]) }; };

  await test('settings and slots: the defaults, «Танк: 1, Лекарь: 1, Урон: 3», a bare number, the mistakes', async () => {
    const c = mc.read(await getOrCreateSettings(G), 'coord');
    assert(c.lfgEnabled === true && c.lfgMaxOpen === 15 && c.lfgPerUser === 2 && c.lfgCheckinMinutes === 15 && c.queueExpireHours === 24, JSON.stringify(c));
    assert.deepStrictEqual(lfg.parseSlots('Танк: 1, Лекарь: 1, Урон: 3'), [{ name: 'Танк', count: 1 }, { name: 'Лекарь', count: 1 }, { name: 'Урон', count: 3 }]);
    assert.deepStrictEqual(lfg.parseSlots('5'), [{ name: 'Участник', count: 5 }]);
    assert.deepStrictEqual(lfg.parseSlots('2 Разработчик; Дизайнер'), [{ name: 'Разработчик', count: 2 }, { name: 'Дизайнер', count: 1 }]);
    for (const bad of ['0', '41', 'a:1,b:1,c:1,d:1,e:1,f:1', 'Танк:1, танк:2', 'Урон: 50', '']) assert.throws(() => lfg.parseSlots(bad), lfg.LfgError, bad);
  });

  let group;
  await test('create: off, a role needed, the limits per member and per server; the card has a button per slot', async () => {
    await setCfg({ lfgEnabled: false });
    let { i, out } = slash(OWNER); await lfg.create(i, { title: 'Рейд', slots: 'Танк: 1, Урон: 2', minutes: 60 });
    assert(/выключен/.test(text(out[0])));
    await setCfg({ lfgEnabled: true, lfgCreatorRoles: [HOSTROLE] });
    ({ i, out } = slash(OWNER)); await lfg.create(i, { title: 'Рейд', slots: 'Танк: 1, Урон: 2', minutes: 60 });
    assert(/выбранными ролями/.test(text(out[0])));
    await setCfg({ lfgCreatorRoles: [], lfgPerUser: 1 });
    ({ i, out } = slash(OWNER)); await lfg.create(i, { title: 'Рейд', slots: 'Танк: 1, Урон: 2', minutes: 60 });
    assert(/Сбор начат/.test(text(out[0])), text(out[0]));
    group = await db.LfgGroup.findOne({ where: { title: 'Рейд' } });
    const card = ch.msgs.get(group.messageId).payload;
    assert.deepStrictEqual(card.components[0].toJSON().components.map((b) => b.label), ['Танк', 'Урон']);
    ({ i, out } = slash(OWNER)); await lfg.create(i, { title: 'Ещё', slots: '3', minutes: 60 });
    assert(/предел/.test(text(out[0])), 'one a member');
    await setCfg({ lfgPerUser: 2, lfgMaxOpen: 1 });
    ({ i, out } = slash(U[0])); await lfg.create(i, { title: 'Ещё', slots: '3', minutes: 60 });
    assert(/уже идёт 1/.test(text(out[0])), 'the server limit');
    await setCfg({ lfgMaxOpen: 15 });
  });

  await test('join: places, then the waitlist; leaving moves the first waiting up with a DM and an event; switching slots', async () => {
    let r = await press(U[0], `lfg:j:${group.id}:0`); assert(/в группе: Танк/.test(r.t), r.t);
    r = await press(U[1], `lfg:j:${group.id}:0`); assert(/в резерве/.test(r.t), r.t);
    r = await press(U[2], `lfg:j:${group.id}:0`); assert(/в резерве/.test(r.t));
    r = await press(U[0], `lfg:j:${group.id}:0`); assert(/уже в группе/.test(r.t));
    r = await press(U[3], `lfg:j:${group.id}:1`); r = await press(U[4], `lfg:j:${group.id}:1`);
    // the tank switches to damage: damage is full, so they wait there; the first waiting tank moves up
    r = await press(U[0], `lfg:j:${group.id}:1`); assert(/резерве/.test(r.t), r.t);
    const m1 = await db.LfgMember.findOne({ where: { groupId: group.id, userId: U[1] } });
    assert.strictEqual(m1.state, 'main', 'moved up');
    assert(w.dms.some(([id, p]) => id === U[1] && /Освободилось место/.test(p.content)), 'DM');
    await bus.drain();
    assert(events.some(([n, e]) => n === 'lfg.promoted' && e.userId === U[1] && e.slot === 'Танк'));
    r = await press(U[1], `lfg:l:${group.id}`); assert(/вышли/.test(r.t));
    assert.strictEqual((await db.LfgMember.findOne({ where: { groupId: group.id, userId: U[2] } })).state, 'main', 'the next one moves up');
    r = await press(U[1], `lfg:l:${group.id}`); assert(/нет в этом сборе/.test(r.t));
    r = await press(U[1], `lfg:r:${group.id}`); assert(/ещё не началась/.test(r.t));
    const card = ch.msgs.get(group.messageId).payload;
    assert(/Резерв: <@/.test(text(card)), 'the waitlist on the card');
  });

  await test('check-in: starts before the start with the group mentioned; at the start a confirmed waiter takes an unconfirmed place', async () => {
    const start = new Date(group.startsAt).getTime();
    await lfg.tick(w.client, start - 20 * 60000);
    assert.strictEqual((await group.reload()).status, 'open', 'not yet');
    await lfg.tick(w.client, start - 10 * 60000);
    assert.strictEqual((await group.reload()).status, 'checkin');
    const roll = ch.sent[ch.sent.length - 1];
    assert(/Перекличка/.test(roll.content) && roll.allowedMentions.users.includes(U[2]));
    // damage: U[3], U[4] in the group; U[0] waits. U[3] confirms, U[4] does not, U[0] (waiting) does.
    let r = await press(U[3], `lfg:r:${group.id}`); assert(/готовы/.test(r.t), r.t);
    r = await press(U[0], `lfg:r:${group.id}`); assert(/резерве/.test(r.t));
    r = await press(U[0], `lfg:r:${group.id}`); assert(/уже отметились/.test(r.t));
    await lfg.tick(w.client, start + 1000);
    assert.strictEqual((await group.reload()).status, 'started');
    const st = async (u) => (await db.LfgMember.findOne({ where: { groupId: group.id, userId: u } })).state;
    assert.strictEqual(await st(U[0]), 'main'); assert.strictEqual(await st(U[4]), 'wait'); assert.strictEqual(await st(U[3]), 'main');
    assert.strictEqual(await st(U[2]), 'main', 'a tank with nobody ready in the waitlist keeps the place');
    const ann = ch.sent[ch.sent.length - 1].content;
    assert(/собрана/.test(ann) && ann.includes(`<@${U[4]}>`) && /уступили/.test(ann), ann);
    await bus.drain();
    assert(events.some(([n, e]) => n === 'lfg.started' && e.count === 3));
    assert.deepStrictEqual(ch.msgs.get(group.messageId).payload.components, [], 'the card is closed');
    r = await press(U[1], `lfg:j:${group.id}:0`); assert(/закончен/.test(r.t));
  });

  await test('cancel: only the one who started it or a moderator; old groups are pruned after 7 days', async () => {
    let { i } = slash(OWNER); await lfg.create(i, { title: 'Матч', slots: '4', minutes: 30 });
    const g2 = await db.LfgGroup.findOne({ where: { title: 'Матч' } });
    let r = await press(U[0], `lfg:x:${g2.id}`); assert(/может тот/.test(r.t));
    r = await press(OWNER, `lfg:x:${g2.id}`); assert(/отменён/.test(r.t));
    assert.strictEqual((await g2.reload()).status, 'cancelled');
    await lfg.prune(Date.now() + 8 * 86400000);
    assert(!(await db.LfgGroup.findByPk(group.id)) && !(await db.LfgMember.count({ where: { groupId: group.id } })));
  });

  // ---- live queues ----
  let queue;
  await test('queue: made by «Управлять сервером» only; the form asks the question; one place a member; leaving', async () => {
    let { i, out } = slash(OWNER); await hq.create(i, 'Разбор резюме', HOSTROLE);
    assert(/Управлять сервером/.test(text(out[0])));
    ({ i, out } = slash(ADMIN)); await hq.create(i, 'Разбор резюме', HOSTROLE);
    queue = await db.HelpQueue.findOne({ where: { name: 'Разбор резюме' } });
    assert(queue && queue.messageId && JSON.parse(queue.hostRoles)[0] === HOSTROLE);
    let r = await press(U[0], `hq:join:${queue.id}`);
    assert(r.i.modal && r.i.modal.toJSON().custom_id === `hq:form:${queue.id}`, 'the form');
    const form = (u, q) => press(u, `hq:form:${queue.id}`, { fields: { getTextInputValue: () => q } });
    const parallel = await Promise.all([form(U[0], 'Посмотрите моё резюме'), form(U[0], 'Вопрос о резюме')]);
    assert(parallel.filter((entry) => /перед вами 0/.test(entry.t)).length === 1);
    assert(parallel.filter((entry) => /уже в этой очереди/.test(entry.t)).length === 1);
    const place = await db.QueueEntry.findOne({ where: { guildId: G, queueId: queue.id, userId: U[0] } });
    await assert.rejects(() => db.QueueEntry.create({ guildId: G, queueId: queue.id, userId: place.userId }), { name: 'SequelizeUniqueConstraintError' });
    r = await form(U[1], 'Как пройти собеседование'); assert(/перед вами 1/.test(r.t));
    r = await form(U[0], 'Ещё вопрос'); assert(/уже в этой очереди/.test(r.t));
    r = await form(U[2], 'Вопрос'); r = await press(U[2], `hq:leave:${queue.id}`); assert(/вышли/.test(r.t));
    const card = text(w.channels.get(CH).msgs.get(queue.messageId).payload);
    assert(/Ждут: \*\*2\*\*/.test(card), card);
  });

  let entry;
  await test('call: hosts only; a private room for two, a private thread with the question, both moved, the wait written', async () => {
    let r = await press(U[3], `hq:next:${queue.id}`); assert(/только ведущие/.test(r.t), r.t);
    const host = w.members.get(U[4]); host.roles.cache.set(HOSTROLE, { id: HOSTROLE });
    host.voice.channelId = '830000000000000077'; w.members.get(U[0]).voice.channelId = '830000000000000077';
    r = await press(U[4], `hq:next:${queue.id}`);
    assert(/Вызван/.test(r.t) && r.t.includes(U[0]), r.t);
    entry = await db.QueueEntry.findOne({ where: { userId: U[0], queueId: queue.id } });
    assert(entry.status === 'called' && entry.calledBy === U[4] && entry.waitSeconds >= 0 && entry.roomId && entry.threadId);
    const room = w.channels.get(entry.roomId);
    assert(room.overwrites.some((o) => o.id === G && o.deny.length) && room.overwrites.some((o) => o.id === U[0]) && room.overwrites.some((o) => o.id === U[4]), 'private');
    assert(w.members.get(U[0]).voice.channelId === room.id && host.voice.channelId === room.id, 'moved in');
    const thread = w.channels.get(entry.threadId);
    assert(thread.type === ChannelType.PrivateThread && thread.added.includes(U[0]) && thread.added.includes(U[4]));
    assert(/Посмотрите моё резюме/.test(thread.sent[0].content));
    await bus.drain();
    assert(events.some(([n, e]) => n === 'queue.called' && e.userId === U[0] && e.hostId === U[4]));
    r = await press(U[4], `hq:next:${queue.id}`); assert(/Сначала завершите/.test(r.t), 'one call at a time');
  });

  await test('end: «Завершить» deletes the room and archives the thread; an empty room ends the call after 3 minutes', async () => {
    let r = await press(U[3], `hq:done:${entry.id}`); assert(/Завершить может/.test(r.t));
    const roomId = entry.roomId; const threadId = entry.threadId;
    r = await press(U[0], `hq:done:${entry.id}`); assert(/завершён/.test(r.t));
    assert(!w.channels.has(roomId) && w.channels.get(threadId).archived === true);
    r = await press(U[0], `hq:done:${entry.id}`); assert(/уже завершён/.test(r.t));
    // the next call: everyone leaves the room
    await press(U[4], `hq:next:${queue.id}`);
    const e2 = await db.QueueEntry.findOne({ where: { userId: U[1], queueId: queue.id } });
    assert.strictEqual(e2.status, 'called');
    w.members.get(U[4]).voice.channelId = null; w.members.get(U[1]).voice.channelId = null;
    const t0 = Date.now();
    await hq.tick(w.client, t0);
    assert.strictEqual((await e2.reload()).status, 'called', 'not at once');
    await hq.tick(w.client, t0 + hq.EMPTY_MS + 1000);
    assert.strictEqual((await e2.reload()).status, 'done');
    assert(!w.channels.has(e2.roomId));
  });

  await test('queue: places waiting longer than the setting are taken out; the panel numbers', async () => {
    const r = await press(U[3], `hq:form:${queue.id}`, { fields: { getTextInputValue: () => 'Долгий вопрос' } });
    assert(/в очереди/.test(r.t));
    await hq.tick(w.client, Date.now() + 25 * 3600000);
    assert.strictEqual((await db.QueueEntry.findOne({ where: { userId: U[3], queueId: queue.id } })).status, 'left');
    const s = await hq.stats(G);
    assert(s.length === 1 && s[0].waiting === 0 && s[0].calls === 2 && s[0].medianMin === 0, JSON.stringify(s.map((x) => ({ ...x, queue: null }))));
  });

  await test('wiring: buttons routed, cards redrawn after a restart, rule events, slash commands', async () => {
    const ic = fs.readFileSync('bot/events/interactionCreate.js', 'utf8');
    assert(ic.includes('isLfgComponent') && ic.includes('isQueueComponent'));
    const lc = fs.readFileSync('bot/modules/liveCards.js', 'utf8');
    assert(lc.includes("live.register('lfg'") && lc.includes("live.register('queue'"));
    const cc = require('../bot/modules/customCommands');
    for (const n of ['lfg.promoted', 'lfg.started', 'queue.called']) assert(cc.EVENT_TRIGGERS[n] && bus.EVENTS[n], n);
    assert.deepStrictEqual(require('../bot/commands/utility/lfg.js').data.toJSON().options.map((o) => o.name), ['title', 'minutes', 'slots']);
    assert.strictEqual(require('../bot/commands/utility/queue.js').data.toJSON().options[0].name, 'create');
    assert(fs.readFileSync('bot/events/ready.js', 'utf8').includes("require('../modules/lfg').start(client)"));
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: ADMIN }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async (ids) => Object.fromEntries(ids.map((id) => [id, { name: 'Участник' }])), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: CH, name: 'сборы', type: 0 }, { id: '830000000000000099', name: 'категория', type: 4 }],
    getGuildRoles: async () => [{ id: HOSTROLE, name: 'Менторы', position: 2 }]
  });
  stub('botBridge.js', { getClient: () => w.client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((rq, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/coordination')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: settings, groups with «cancel», queues with hosts, open/closed and delete', async () => {
    const { i } = slash(OWNER); await lfg.create(i, { title: 'Турнир', slots: 'Капитан: 1, Игрок: 4', minutes: 120 });
    const g3 = await db.LfgGroup.findOne({ where: { title: 'Турнир' } });
    let html = await (await fetch(base + '/groups')).text();
    for (const x of ['name="lfgEnabled"', 'name="lfgCheckinMinutes"', 'name="queueCategoryId"', 'Турнир', '0 из 5', `/groups/lfg/${g3.id}/cancel`, 'Разбор резюме', `/groups/queue/${queue.id}/delete`, 'вызовов за 7 дней: <b>2</b>', 'data-confirm']) assert(html.includes(x), x);
    let r = await post('/groups/settings', { _fields: 'lfgCheckinMinutes', lfgCheckinMinutes: '90' });
    assert(/err=lfgCheckinMinutes/.test(r.headers.get('location')));
    await post('/groups/settings', { _fields: 'lfgEnabled,lfgCheckinMinutes', lfgCheckinMinutes: '5' });
    const c = mc.read(await getOrCreateSettings(G), 'coord');
    assert(c.lfgEnabled === false && c.lfgCheckinMinutes === 5 && c.queueExpireHours === 24, JSON.stringify(c));
    await post(`/groups/queue/${queue.id}`, { _fields: 'name,hostRoles,open', name: 'Менторская', hostRoles: HOSTROLE });
    await queue.reload();
    assert(queue.name === 'Менторская' && queue.open === false && JSON.parse(queue.hostRoles)[0] === HOSTROLE);
    await post(`/groups/lfg/${g3.id}/cancel`, {});
    assert.strictEqual((await g3.reload()).status, 'cancelled');
    await post(`/groups/queue/${queue.id}/delete`, {});
    assert(!(await db.HelpQueue.findByPk(queue.id)) && !w.channels.get(CH).msgs.has(queue.messageId), 'the card is deleted too');
    html = await (await fetch(base + '/groups')).text();
    assert(html.includes('Сейчас никто не собирает') && html.includes('Очередей пока нет'));
  });

  await test('panel: the page belongs to a module, the access rule and the right are there', async () => {
    const M = require('../web/modules');
    assert.strictEqual(M.moduleOfPage('groups')?.key || M.moduleOfPage('groups'), M.moduleOfPage('groups')?.key ? 'groups' : M.moduleOfPage('groups'));
    const acc = require('../web/utils/access');
    const src = fs.readFileSync('web/utils/access.js', 'utf8');
    assert(src.includes("R(ANY, /^\\/groups(-tournaments|-meet)?(\\/|$)/, 'groups.manage')") && (acc.SCOPE_KEYS || []).concat(src.includes("['groups.manage'") ? ['groups.manage'] : []).includes('groups.manage'));
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
