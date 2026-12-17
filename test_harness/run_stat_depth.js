// Deeper statistics: newcomers by week (only shares that can already be told), channels (different people a day, the
// share of replies, the larger count kept after a restart), the staff's work (no automoderation, no bot; who answered
// first in a ticket), the export (CSV for Excel, JSON) and the panel tabs; nothing is counted while the module is off.
process.env.DATABASE_PATH = './data/test_stat_depth.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000011', OFF = '777000000000000012', BOT = '999000000000000001';
const MOD = '300000000000000021', HELPER = '300000000000000022';
const CH1 = '810000000000000011', CH2 = '810000000000000012', TICKET_CH = '810000000000000013';
const DAY = 86400000;
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const ss = require('../bot/modules/serverStats');
  const sd = require('../bot/modules/statDepth');
  await db.GuildSettings.findOrCreate({ where: { guildId: G } });
  await db.GuildSettings.findOrCreate({ where: { guildId: OFF }, defaults: { guildId: OFF, serverStatsEnabled: false } });
  const guild = { id: G, memberCount: 10 }; const off = { id: OFF, memberCount: 3 };
  const msg = (g, uid, channelId, extra = {}) => ({ guild: g, author: { id: uid, bot: false }, channelId, channel: { isThread: () => false }, ...extra });
  const settle = async () => { await new Promise((r) => setTimeout(r, 30)); await ss.flushAll(); };

  await test('channels: messages, different people and replies of a day; a thread counts for its parent; bots are left out', async () => {
    for (const u of ['u1', 'u2', 'u3']) ss.onMessage(msg(guild, u, CH1));
    ss.onMessage(msg(guild, 'u1', CH1, { reference: { messageId: '1' } }));
    ss.onMessage(msg(guild, 'u4', 'thread1', { channel: { isThread: () => true, parentId: CH1 } }));
    ss.onMessage(msg(guild, 'u1', CH2));
    ss.onMessage({ ...msg(guild, 'b', CH1), author: { id: 'b', bot: true } });
    await settle();
    const day = ss.dayKey(new Date(), G);
    const r1 = await db.GuildChannelDay.findOne({ where: { guildId: G, day, channelId: CH1 } });
    assert(r1 && r1.messages === 5 && r1.authors === 4 && r1.replies === 1, JSON.stringify(r1?.get()));
    ss.onMessage(msg(guild, 'u1', CH1)); ss.onMessage(msg(guild, 'u5', CH1));
    await settle();
    await r1.reload();
    assert(r1.messages === 7 && r1.authors === 5, 'added, the people of the day grow: ' + JSON.stringify(r1.get()));
  });

  await test('after a restart the day is counted anew and the larger number of people is kept', async () => {
    sd._state.channels.clear();
    ss.onMessage(msg(guild, 'u9', CH1));
    await settle();
    const r1 = await db.GuildChannelDay.findOne({ where: { guildId: G, day: ss.dayKey(new Date(), G), channelId: CH1 } });
    assert(r1.messages === 8 && r1.authors === 5, JSON.stringify(r1.get()));
  });

  await test('the module off: no channel days, no arrivals', async () => {
    ss.onMessage(msg(off, 'x', CH1)); ss.onJoin({ guild: off, id: 'x', user: { bot: false } });
    await settle();
    assert.strictEqual(await db.GuildChannelDay.count({ where: { guildId: OFF } }), 0);
    assert.strictEqual(await db.MemberJoin.count({ where: { guildId: OFF } }), 0);
  });

  await test('newcomers: arrival, first message, leaving; a return is a new arrival; bots are not newcomers', async () => {
    ss.onJoin({ guild, id: 'n1', user: { bot: false } }); ss.onJoin({ guild, id: 'n2', user: { bot: false } }); ss.onJoin({ guild, id: 'bot1', user: { bot: true } });
    await settle();
    ss.onMessage(msg(guild, 'n1', CH1)); ss.onMessage(msg(guild, 'n1', CH1));
    ss.onLeave({ guild, id: 'n2', user: { bot: false } });
    await settle();
    ss.onJoin({ guild, id: 'n2', user: { bot: false } });
    await settle();
    const rows = await db.MemberJoin.findAll({ where: { guildId: G }, order: [['id', 'ASC']], raw: true });
    assert.strictEqual(rows.length, 3);
    assert(rows[0].userId === 'n1' && rows[0].firstMessageAt && !rows[0].leftAt, 'n1 wrote');
    assert(rows[1].userId === 'n2' && rows[1].leftAt && !rows[1].firstMessageAt, 'n2 left');
    assert(rows[2].userId === 'n2' && !rows[2].leftAt, 'n2 came back: a new row');
  });

  await test('after a restart newcomers who have not written are watched again', async () => {
    sd._state.awaiting.clear();
    const s = require('../bot/modules/statDepth');
    // load() runs once a process; here the state is read again by hand
    const rows = await db.MemberJoin.findAll({ where: { firstMessageAt: null, leftAt: null }, raw: true });
    rows.forEach((r) => s._watch(r.guildId, r.userId, r.joinedAt));
    ss.onMessage(msg(guild, 'n2', CH2));
    await settle();
    const r = await db.MemberJoin.findOne({ where: { guildId: G, userId: 'n2', leftAt: null } });
    assert(r.firstMessageAt, 'the first message after a restart');
  });

  await test('a newcomer silent longer than 30 days is forgotten: memory does not grow, a late first message is not counted', async () => {
    const s = require('../bot/modules/statDepth');
    s._state.awaiting.clear();
    const old = Date.now() - 31 * 86400000;
    s._watch('g-old', 'quiet', old); s._watch('g-old', 'late', old); s._watch('g-new', 'fresh');
    const before = s._state.events.length;
    s.noteMessage({ guild: { id: 'g-old' }, author: { id: 'late' }, channelId: null, channel: {} }, '2026-12-17');
    assert.strictEqual(s._state.events.length, before, 'a first message after 30 days is not a «first message»');
    s._sweep();
    assert(!s._state.awaiting.has('g-old') && s._state.awaiting.get('g-new').has('fresh'), 'only the fresh newcomer stays');
    s._state.awaiting.clear();
  });
  await test('cohorts: shares only when every newcomer of the week has been here long enough; leaving within 7 days counts', async () => {
    const now = Date.now();
    await db.MemberJoin.destroy({ where: { guildId: G } });
    const old = now - 40 * DAY;
    await db.MemberJoin.bulkCreate([
      { guildId: G, userId: 'a', joinedAt: new Date(old), firstMessageAt: new Date(old + DAY) },
      { guildId: G, userId: 'b', joinedAt: new Date(old), leftAt: new Date(old + 2 * DAY) },
      { guildId: G, userId: 'c', joinedAt: new Date(old), firstMessageAt: new Date(old + 10 * DAY), leftAt: new Date(old + 20 * DAY) },
      { guildId: G, userId: 'd', joinedAt: new Date(old) },
      { guildId: G, userId: 'e', joinedAt: new Date(now - 2 * DAY), firstMessageAt: new Date(now - DAY) }
    ]);
    const c = await sd.cohorts(G, 8, now);
    const oldWeek = c.weeks.find((w) => w.joined === 4); const fresh = c.weeks.find((w) => w.joined === 1);
    assert(oldWeek && fresh, JSON.stringify(c.weeks));
    assert(oldWeek.wrote === 25 && oldWeek.stayed7 === 75 && oldWeek.stayed30 === 50, JSON.stringify(oldWeek));
    assert(fresh.wrote === null && fresh.stayed7 === null && fresh.stayed30 === null && fresh.wroteSoFar === 100, 'too early to tell: ' + JSON.stringify(fresh));
    assert(c.since && sd.weekOf('2026-12-16') === '2026-12-14' && sd.weekOf('2026-12-14') === '2026-12-14');
  });

  // CH1: 8 messages of the first tests and 2 of the newcomer n1; one reply
  await test('channel vitality: people a day, replies, the kind', async () => {
    const v = await sd.channelVitality(G, 30);
    const c1 = v.channels.find((c) => c.channelId === CH1);
    assert(c1 && c1.messages === 10 && c1.people === 5 && c1.replyShare === 10 && c1.kind === 'quiet', JSON.stringify(c1));
    assert(sd.kindOf(4, 20, 100) === 'talk' && sd.kindOf(1, 0, 100) === 'solo' && sd.kindOf(2, 5, 100) === 'mixed' && sd.kindOf(9, 90, 5) === 'quiet');
  });

  await test('the staff: cases without automoderation and the bot, first answers in tickets, closed tickets with ratings', async () => {
    await db.ModLog.bulkCreate([
      { guildId: G, userId: 'x', moderatorId: MOD, action: 'warn' }, { guildId: G, userId: 'x', moderatorId: MOD, action: 'warn' },
      { guildId: G, userId: 'y', moderatorId: MOD, action: 'ban' }, { guildId: G, userId: 'y', moderatorId: BOT, action: 'mute' },
      { guildId: G, userId: 'z', moderatorId: BOT, action: 'automod' }, { guildId: G, userId: 'z', moderatorId: HELPER, action: 'automod' }
    ]);
    const t = await db.Ticket.create({ guildId: G, channelId: TICKET_CH, userId: 'x', number: 1, status: 'open', createdAt: new Date(Date.now() - 30 * 60000) });
    const t2 = await db.Ticket.create({ guildId: G, channelId: '810000000000000014', userId: 'x', number: 4, status: 'open' });
    const tickets = require('../bot/modules/tickets');
    await tickets.loadOpenChannels();
    await tickets.noteActivity({ channelId: t2.channelId, author: { id: 'x', bot: false } }); // the author: not an answer
    await t2.reload(); assert(!t2.firstReplyAt && !t2.firstReplyBy, 'the author is not the first answer');
    await tickets.noteActivity({ channelId: TICKET_CH, author: { id: HELPER, bot: false } });
    await t.reload();
    assert.strictEqual(t.firstReplyBy, HELPER);
    await db.Ticket.create({ guildId: G, channelId: '1', userId: 'q', number: 2, status: 'closed', closedBy: HELPER, closedAt: new Date(), rating: 4 });
    await db.Ticket.create({ guildId: G, channelId: '2', userId: 'q', number: 3, status: 'closed', closedBy: HELPER, closedAt: new Date(), rating: 5 });
    const w = await sd.staff(G, 30, BOT);
    const mod = w.people.find((p) => p.userId === MOD); const helper = w.people.find((p) => p.userId === HELPER);
    assert(mod.cases === 3 && mod.byAction.warn === 2 && mod.firstReplies === 0, JSON.stringify(mod));
    assert(helper.cases === 0 && helper.firstReplies === 1 && helper.closed === 2 && helper.rating === 4.5 && helper.medianReply >= 29, JSON.stringify(helper));
    assert(!w.people.find((p) => p.userId === BOT), 'the bot is not staff');
    assert(w.firstRepliesSince, 'since when first answers are known');
  });

  await test('export: CSV with the Excel mark and quoting, JSON rows; only sums and staff, never single members', async () => {
    assert.strictEqual(sd.csv(['a', 'b'], [['x,y', 'q"']]), '﻿a,b\r\n"x,y","q"""\r\n');
    const days = await sd.exportRows(G, 'days', 7);
    assert(days.cols[0] === 'day' && days.rows.length === 7, JSON.stringify(days.cols));
    const coh = await sd.exportRows(G, 'cohorts', 56);
    assert(coh.cols.includes('stayed7DaysPercent') && !JSON.stringify(coh.rows).includes('"a"'), 'no member IDs in cohorts');
    const st = await sd.exportRows(G, 'staff', 30, BOT);
    assert(st.rows.some((r) => r[0] === HELPER));
    assert.strictEqual(await sd.exportRows(G, 'nope', 30), null);
  });

  await test('prune: arrivals after 180 days and channel days after 90 go', async () => {
    const now = Date.now();
    await db.MemberJoin.create({ guildId: G, userId: 'old', joinedAt: new Date(now - 200 * DAY) });
    await db.GuildChannelDay.create({ guildId: G, day: new Date(now - 100 * DAY).toISOString().slice(0, 10), channelId: CH2, messages: 1, authors: 1 });
    await sd.prune(now);
    assert(!(await db.MemberJoin.findOne({ where: { userId: 'old' } })) && !(await db.GuildChannelDay.findOne({ where: { channelId: CH2, messages: 1, authors: 1, replies: 0, day: new Date(now - 100 * DAY).toISOString().slice(0, 10) } })));
    assert(await db.MemberJoin.count({ where: { guildId: G } }), 'the recent ones stay');
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: 'ADMIN' }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async (ids) => Object.fromEntries(ids.map((id) => [id, { name: id === HELPER ? 'Помощник' : 'Модератор' }])), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: CH1, name: 'общий', type: 0 }], getGuildRoles: async () => []
  });
  stub('botBridge.js', { getClient: () => ({ user: { id: BOT }, guilds: { cache: new Map() } }), settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use((q, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 10); s.locals.fmtNum = (n) => String(n); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/serverStats')); app.use((e, q, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;

  await test('panel: the retention and channels tab, the staff tab', async () => {
    let r = await fetch(base + '/server-stats-depth?days=30'); let html = await r.text();
    assert.strictEqual(r.status, 200, html.slice(0, 400));
    for (const x of ['Новички по неделям', '#общий', 'Мало сообщений', 'kind=cohorts', 'kind=channels', 'kind=days']) assert(html.includes(x), x);
    r = await fetch(base + '/server-stats-staff?days=30'); html = await r.text();
    assert.strictEqual(r.status, 200, html.slice(0, 400));
    for (const x of ['Помощник', 'Модератор', '2 предупреждений', '4,5 (2)', 'kind=staff']) assert(html.includes(x), x);
  });

  await test('panel: the export downloads a file; an unknown kind falls back to the days', async () => {
    let r = await fetch(base + '/server-stats-export?kind=staff&format=csv&days=30');
    assert(/text\/csv/.test(r.headers.get('content-type')) && /attachment; filename="stats-staff-/.test(r.headers.get('content-disposition')));
    const body = await r.text();
    assert(body.startsWith('userId,') || body.startsWith('﻿userId,'), body.slice(0, 40));
    r = await fetch(base + '/server-stats-export?kind=cohorts&format=json');
    const j = await r.json();
    assert(j.kind === 'cohorts' && Array.isArray(j.columns) && Array.isArray(j.rows));
    r = await fetch(base + '/server-stats-export?kind=../../etc&format=xml');
    assert(/text\/csv/.test(r.headers.get('content-type')) && /stats-days-/.test(r.headers.get('content-disposition')));
  });

  await test('panel: the tabs belong to the statistics and the access rule covers them', async () => {
    const M = require('../web/modules');
    for (const p of ['server-stats-depth', 'server-stats-staff']) assert(M.moduleOfPage(p), p);
    const { scopeFor } = require('../web/utils/access');
    for (const p of ['/server-stats-depth', '/server-stats-staff', '/server-stats-export']) assert.deepStrictEqual([].concat(scopeFor('GET', p)), ['settings.core'], p);
  });

  server.close();
  await ss.stopServerStats?.().catch?.(() => {});
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
