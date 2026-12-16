// The staff's work with tickets: handing new tickets to the staff in turn (online first, the turn survives a restart),
// the first answer of someone other than the author, one note when the answer is late (+ the bus event), the ready
// answers (/ticket macro with its autocomplete), /ticket assign, and the panel (the forms, the list, the median).
process.env.DATABASE_PATH = './data/test_ticket_desk.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000002', STAFF = '600000000000000011', SLA_CH = '800000000000000050';
const A = '300000000000000001', B = '300000000000000002', C = '300000000000000003', BOTM = '300000000000000004';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

const staffMember = (id, status, bot = false) => ({ id, user: { id, bot, username: 'staff' + id.slice(-1) }, displayName: 'Staff' + id.slice(-1), presence: status ? { status } : null,
  permissions: { has: () => false }, roles: { cache: new Map([[STAFF, { id: STAFF }]]) } });
function makeWorld() {
  const channels = new Map(); let seq = 900000000000000000n;
  const nextId = () => String(++seq);
  const mkChannel = (id, extra = {}) => {
    const sent = [];
    const ch = { id, guildId: G, sent, type: 0, ...extra, send: async (p) => { const m = { id: nextId(), payload: p }; sent.push(m); return m; },
      delete: async () => { channels.delete(id); }, permissionOverwrites: { edit: async () => {}, delete: async () => {} } };
    channels.set(id, ch); return ch;
  };
  mkChannel(SLA_CH);
  const members = new Map([[A, staffMember(A, 'online')], [B, staffMember(B, 'offline')], [C, staffMember(C, 'idle')], [BOTM, staffMember(BOTM, 'online', true)]]);
  const roles = new Map([[STAFF, { id: STAFF, members }], [G, { id: G }]]);
  const guild = { id: G, name: 'Desk', roles: { everyone: { id: G }, cache: roles },
    channels: { cache: channels, fetch: async (id) => channels.get(id) || null, create: async (o) => mkChannel(nextId(), { name: o.name }) },
    members: { fetch: async (id) => members.get(id) || (id === 'U9' ? { id, user: { id, bot: false }, permissions: { has: () => false }, roles: { cache: new Map() } } : null) } };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[G, guild]]) }, channels: { fetch: async (id) => channels.get(id) || null } };
  guild.client = client;
  return { guild, client, channels, members };
}
function press(world, { customId, user = 'U1', member } = {}) {
  const out = { replies: [] };
  const i = { customId, guild: world.guild, client: world.client, user: { id: user, username: 'Vasya' }, member: member || { id: user, permissions: { has: () => false }, roles: { cache: new Map() } },
    isModalSubmit: () => false, reply: async (p) => { out.replies.push(p); }, deferReply: async () => {}, editReply: async (p) => { out.replies.push(p); }, update: async (p) => { out.replies.push(p); } };
  return { i, out };
}
function slash(world, channelId, member) {
  const out = { replies: [] };
  return { out, i: { guild: world.guild, channelId, member, user: member.user || { id: member.id }, reply: async (p) => { out.replies.push(p); } } };
}
const text = (p) => JSON.stringify(p && p.embeds ? p.embeds.map((e) => (e.toJSON ? e.toJSON() : e)) : p);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const db = require('../db'); await db.init();
  const tickets = require('../bot/modules/tickets');
  const mc = require('../bot/utils/moduleConfig');
  const bus = require('../bot/utils/domainEvents');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const setCfg = async (v, extra = {}) => { const s = await getOrCreateSettings(G); mc.write(s, 'tickets', { ...mc.read(s, 'tickets'), ...v }); Object.assign(s, extra); await s.save(); return s; };
  const world = makeWorld();
  const open = async (user) => { const { i, out } = press(world, { customId: tickets.OPEN, user }); await tickets.handleTicketButton(i); return { out, t: await db.Ticket.findOne({ where: { guildId: G, userId: user, status: 'open' } }) }; };

  await test('settings: the answer time, its channel, the turn and the ready answers are read and checked', async () => {
    const c = mc.read(await getOrCreateSettings(G), 'tickets');
    assert(c.slaMinutes === 0 && c.slaChannelId === null && c.assign === 'off' && Array.isArray(c.macros) && !c.macros.length, JSON.stringify(c));
    const r = mc.fromForm('tickets', { slaMinutes: '30', assign: 'round', macros_0_name: 'привет', macros_0_text: 'Здравствуйте, {user}!', macros_1_name: '', macros_1_text: '' });
    assert(!Object.keys(r.fieldErrors).length && r.values.slaMinutes === 30 && r.values.assign === 'round' && r.values.macros.length === 1, JSON.stringify(r));
    assert(mc.fromForm('tickets', { macros_0_name: '', macros_0_text: 'без названия' }).fieldErrors.macros_0_name, 'a text without a name is an error, not lost silently');
    assert(mc.fromForm('tickets', { slaMinutes: '5000' }).fieldErrors.slaMinutes, 'too long is refused');
  });

  await test('the turn: online staff only, never bots, in the order of ids after the last one — and it goes round', async () => {
    await setCfg({ supportRoles: [STAFF], assign: 'round', maxOpen: 5 }, { ticketsEnabled: true });
    const got = [];
    for (const u of ['U1', 'U2', 'U3']) { const { t } = await open(u); got.push(t.assigneeId); }
    assert.deepStrictEqual(got, [A, C, A], got.join());
    const ch = world.channels.get((await db.Ticket.findOne({ where: { userId: 'U1' } })).channelId);
    const welcome = ch.sent[0].payload;
    assert(welcome.content.includes(`<@${A}>`) && !welcome.content.includes(`<@&${STAFF}>`), welcome.content);
    assert(welcome.allowedMentions.users.includes(A) && !welcome.allowedMentions.roles.length, 'only that person is pinged');
  });

  await test('the turn when nobody is online uses everybody; without the turn the roles are pinged and nobody is set', async () => {
    for (const m of world.members.values()) m.presence = null;
    const { t } = await open('U4');
    assert.strictEqual(t.assigneeId, B, 'after A comes B');
    await setCfg({ assign: 'off' });
    const r = await open('U5');
    assert.strictEqual(r.t.assigneeId, null);
    assert(world.channels.get(r.t.channelId).sent[0].payload.content.includes(`<@&${STAFF}>`));
  });

  await test('the first answer: the author does not count, someone else does; it is written once', async () => {
    const t = await db.Ticket.findOne({ where: { userId: 'U5' } });
    await tickets.noteActivity({ channelId: t.channelId, author: { id: 'U5', bot: false } });
    await t.reload(); assert.strictEqual(t.firstReplyAt, null, 'the author');
    await tickets.noteActivity({ channelId: t.channelId, author: { id: 'BOTX', bot: true } });
    await t.reload(); assert.strictEqual(t.firstReplyAt, null, 'a bot');
    await sleep(10);
    // the author's own check is throttled for 10 s: the staff's message right after it must still count
    const t2 = await db.Ticket.findOne({ where: { userId: 'U4' } });
    await tickets.noteActivity({ channelId: t2.channelId, author: { id: B, bot: false } });
    await t2.reload(); assert(t2.firstReplyAt, 'the staff answered');
    const first = t2.firstReplyAt.getTime();
    await tickets.noteActivity({ channelId: t2.channelId, author: { id: A, bot: false } });
    await t2.reload(); assert.strictEqual(t2.firstReplyAt.getTime(), first, 'kept');
  });

  await test('late answer: one note with the assignee (or the roles), in the chosen channel, and a bus event; then quiet', async () => {
    await setCfg({ slaMinutes: 15, slaChannelId: SLA_CH });
    const late = []; const off = bus.on('ticket.late', (e) => late.push(e));
    const before = world.channels.get(SLA_CH).sent.length;
    const n = await tickets.slaCheck(world.client, Date.now() + 16 * 60_000);
    await bus.drain(); off && off();
    // U1, U2, U3, U5 are open with no answer; U4 was answered
    assert.strictEqual(n, 4);
    const notes = world.channels.get(SLA_CH).sent.slice(before).map((m) => m.payload);
    assert(notes.some((p) => p.content === `<@${A}>`) && notes.some((p) => p.content === `<@&${STAFF}>`), JSON.stringify(notes.map((p) => p.content)));
    assert(text(notes[0]).includes('ждёт ответа') && text(notes[0]).includes('15 мин'), text(notes[0]));
    assert.strictEqual(late.length, 4);
    assert.strictEqual(await tickets.slaCheck(world.client, Date.now() + 60 * 60_000), 0, 'once per ticket');
    assert.strictEqual(await tickets.slaCheck(world.client, Date.now()), 0);
  });

  await test('the bus event is offered to the rules of custom commands', async () => {
    const cc = require('../bot/modules/customCommands');
    assert(cc.EVENT_TRIGGERS && cc.EVENT_TRIGGERS['ticket.late'], 'ticket.late');
    assert(bus.EVENTS['ticket.late']);
  });

  await test('/ticket macro: the staff only, in a ticket; the text is filled; it counts as the first answer; autocomplete', async () => {
    await setCfg({ macros: [{ name: 'Привет', text: 'Здравствуйте, {user}! Обращение №{number}, отвечает {staff}.' }, { name: 'Оплата', text: 'Чек пришлите сюда.' }] });
    const t = await db.Ticket.findOne({ where: { userId: 'U1' } });
    let s = slash(world, t.channelId, { id: 'U1', permissions: { has: () => false }, roles: { cache: new Map() } });
    await tickets.sendMacro(s.i, 'привет');
    assert(text(s.out.replies[0]).includes('только команда'), 'not staff');
    s = slash(world, SLA_CH, world.members.get(A));
    await tickets.sendMacro(s.i, 'привет');
    assert(text(s.out.replies[0]).includes('открытом обращении'), 'not a ticket');
    s = slash(world, t.channelId, world.members.get(A));
    await tickets.sendMacro(s.i, 'нет такого');
    assert(text(s.out.replies[0]).includes('нет'), 'unknown');
    s = slash(world, t.channelId, world.members.get(A));
    await tickets.sendMacro(s.i, ' привет ');
    assert.strictEqual(s.out.replies[0].content, `Здравствуйте, <@U1>! Обращение №${String(t.number).padStart(4, '0')}, отвечает StaffA`.replace('StaffA', 'Staff1') + '.');
    await t.reload(); assert(t.firstReplyAt, 'answered');
    const ch = await tickets.macroChoices(G, 'пла');
    assert.deepStrictEqual(ch, [{ name: 'Оплата', value: 'Оплата' }]);
    assert.strictEqual((await tickets.macroChoices(G, '')).length, 2);
  });

  await test('/ticket assign: staff to staff only; the ticket keeps the new person', async () => {
    const t = await db.Ticket.findOne({ where: { userId: 'U2' } });
    let s = slash(world, t.channelId, world.members.get(A));
    await tickets.assignTicket(s.i, { id: 'U9', bot: false });
    assert(text(s.out.replies[0]).includes('только участнику команды'), 'not staff');
    s = slash(world, t.channelId, world.members.get(A));
    await tickets.assignTicket(s.i, { id: B, bot: false });
    await t.reload(); assert.strictEqual(t.assigneeId, B);
    assert(text(s.out.replies[0]).includes(`<@${B}>`));
  });

  await test('the command has macro (with autocomplete) and assign', async () => {
    const cmd = require('../bot/commands/utility/ticket');
    const subs = cmd.data.toJSON().options;
    assert(subs.find((o) => o.name === 'macro').options[0].autocomplete === true);
    assert(subs.find((o) => o.name === 'assign') && typeof cmd.autocomplete === 'function');
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: 'ADMIN' }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async (ids) => Object.fromEntries(ids.map((id) => [id, { name: id === A ? 'Анна' : id }])), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: SLA_CH, name: 'команда', type: 0 }],
    getGuildRoles: async () => [{ id: STAFF, name: 'Поддержка', position: 2 }]
  });
  stub('botBridge.js', { getClient: () => world.client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((q, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/tickets')); app.use((e, q, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: the staff form and the ready answers are on the page; saving them keeps the other settings', async () => {
    const html = await (await fetch(base + '/tickets')).text();
    for (const s of ['name="assign"', 'name="slaMinutes"', 'name="slaChannelId"', 'macros_0_name', 'macros___i___name', 'value="Оплата"']) assert(html.includes(s), s);
    let r = await post('/tickets/settings', { _fields: 'assign,slaMinutes,slaChannelId', assign: 'round', slaMinutes: '45', slaChannelId: '' });
    assert.strictEqual(r.status, 302);
    let c = mc.read(await getOrCreateSettings(G), 'tickets');
    assert(c.assign === 'round' && c.slaMinutes === 45 && c.slaChannelId === null && c.macros.length === 2 && c.supportRoles[0] === STAFF, JSON.stringify(c));
    r = await post('/tickets/settings', { _fields: 'macros', macros_0_name: 'Один', macros_0_text: 'Текст', macros_1_name: '', macros_1_text: '' });
    c = mc.read(await getOrCreateSettings(G), 'tickets');
    assert(c.macros.length === 1 && c.macros[0].name === 'Один' && c.slaMinutes === 45, JSON.stringify(c));
  });

  await test('panel: the list shows who is on a ticket and when it was answered; the median of the first answer is real', async () => {
    let html = await (await fetch(base + '/tickets-list')).text();
    assert(html.includes('Занимается') && html.includes('Анна') && html.includes('ответ через') && html.includes('ответа ещё нет'), 'the list');
    assert(html.includes('до первого ответа (медиана за 30 дней, обращений: 2)'), 'the median over the 2 answered (U4 by the staff, U1 by a macro)');
    await db.Ticket.update({ firstReplyAt: null }, { where: { guildId: G } });
    html = await (await fetch(base + '/tickets-list')).text();
    assert(html.includes('ответов команды за 30 дней пока нет'), 'no answers — no number');
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
