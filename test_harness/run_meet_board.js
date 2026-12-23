// Finding a common time (/meet) and Kanban cards in forum posts (/board): laying out the slots in the server's zone
// (past ones left out, wrong input refused), the limits, marking times day by day in a private message, the best times
// on the card, choosing the final time (only the author or «Управлять событиями»), the announcement, the reminder 15
// minutes before, closing polls whose times passed, pruning; a card in a post, «Взять в работу», «На проверку»,
// «Следить», the stage list and who may use it, the forum tags following the stage, the missing tags added, a card in
// every new post of a chosen forum, the rule event; the wiring; the panel page.
process.env.DATABASE_PATH = './data/test_meet_board.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const G = '777000000000000016', ADMIN = '300000000000000069', CH = '850000000000000011', FORUM = '850000000000000012', OTHER_FORUM = '850000000000000013';
const U = ['300000000000000061', '300000000000000062', '300000000000000063', '300000000000000064'];
const R_BOARD = '650000000000000011';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

function makeWorld() {
  const channels = new Map(); const members = new Map(); let seq = 0;
  const guild = { id: G, name: 'Тест' };
  const mkChannel = (id, extra = {}) => {
    const sent = []; const msgs = new Map();
    const ch = { id, guildId: G, guild, sent, name: 'канал', ...extra,
      send: async (p) => { sent.push(p); const m = { id: String(900000000000000000n + BigInt(++seq)), payload: p, edit: async (x) => { m.payload = x; m.edited = (m.edited || 0) + 1; }, pin: async () => { m.pinned = true; }, delete: async () => { msgs.delete(m.id); } }; msgs.set(m.id, m); return m; },
      messages: { fetch: async (mid) => msgs.get(mid) || null }, msgs };
    channels.set(id, ch); return ch;
  };
  const member = (id, perms = [], roleIds = []) => {
    const m = { id, guild, user: { id, bot: false }, permissions: { has: (p) => perms.includes(p) }, roles: { cache: { has: (r) => roleIds.includes(r) } } };
    members.set(id, m); return m;
  };
  guild.channels = { cache: channels };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[G, guild]]) }, channels: { cache: channels, fetch: async (id) => channels.get(id) || null } };
  return { guild, client, channels, members, mkChannel, member };
}
const text = (p) => JSON.stringify(p && p.embeds ? p.embeds.map((e) => (e.toJSON ? e.toJSON() : e)) : p);
const comps = (p) => (p.components || []).flatMap((r) => (r.toJSON ? r.toJSON() : r).components);

(async () => {
  const db = require('../db'); await db.init();
  const meet = require('../bot/modules/meetPlanner');
  const board = require('../bot/modules/forumBoard');
  const live = require('../bot/utils/liveEdit');
  const bus = require('../bot/utils/domainEvents');
  const mc = require('../bot/utils/moduleConfig');
  const { wallClock } = require('../bot/modules/scheduledMessages');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const setCfg = async (v) => { const s = await getOrCreateSettings(G); mc.write(s, 'coord', { ...mc.read(s, 'coord'), ...v }); await s.save(); };
  { const s = await getOrCreateSettings(G); s.timezone = 'Europe/Moscow'; await s.save(); }
  const w = makeWorld();
  const ch = w.mkChannel(CH, { name: 'планы' });
  w.member(ADMIN, [P.ManageGuild, P.ManageEvents, P.ManageThreads, P.ManageChannels]);
  U.forEach((id) => w.member(id));
  w.member(U[3], [], [R_BOARD]);
  const events = []; bus.on('meet.chosen', (e) => { events.push(['meet', e]); }); bus.on('board.moved', (e) => { events.push(['board', e]); });

  const ZONE = 'Europe/Moscow';
  // a fixed «now»: 10:00 in Moscow, so that the slots of today from 18 o'clock are all ahead
  const today = wallClock(Date.now(), ZONE);
  const NOW = require('../bot/modules/scheduledMessages').zonedToUtc(today.y, today.m, today.d, 10, 0, ZONE);
  // the polls made through /meet start tomorrow, so the test does not depend on the hour it runs at
  const tw = wallClock(Date.now() + 86400000, ZONE);
  const TOMORROW = `${String(tw.d).padStart(2, '0')}.${String(tw.m).padStart(2, '0')}`;

  await test('slots: every step from «с» to «до» on each day, in the server zone; past ones left out; wrong input refused', async () => {
    const s = meet.layout({ days: 3, from: 18, to: 22, step: 60, zone: ZONE, now: NOW });
    assert.strictEqual(s.length, 12);
    const first = wallClock(s[0], ZONE); assert(first.h === 18 && first.mi === 0 && first.d === today.d, JSON.stringify(first));
    assert.strictEqual(wallClock(s[11], ZONE).h, 21);
    const late = meet.layout({ days: 1, from: 8, to: 12, step: 30, zone: ZONE, now: NOW + 30 * 60000 });
    assert.strictEqual(late.length, 2, 'only 11:00 and 11:30 are ahead');
    for (const [o, re] of [[{ days: 8 }, /Дней/], [{ step: 45 }, /Шаг/], [{ from: 20, to: 20 }, /меньше/], [{ from: 0, to: 24, step: 30 }, /больше 25/], [{ start: '31.02' }, /нет/], [{ start: 'завтра' }, /ДД\.ММ/], [{ days: 1, from: 1, to: 2 }, /прошли/]]) {
      assert.throws(() => meet.layout({ days: 3, from: 18, to: 22, step: 60, zone: ZONE, now: NOW, ...o }), (e) => e instanceof meet.MeetError && re.test(e.message), JSON.stringify(o));
    }
    const nextYear = meet.layout({ days: 1, from: 18, to: 19, step: 60, zone: ZONE, now: NOW, start: `${String(today.d).padStart(2, '0')}.${String(today.m).padStart(2, '0')}` });
    assert.strictEqual(nextYear.length, 1, 'today, not next year');
  });

  const run = async (userId, fn, extra = {}) => {
    const out = [];
    const i = { guild: w.guild, client: w.client, channel: extra.channel || ch, user: { id: userId }, member: w.members.get(userId), ...extra,
      reply: async (p) => { out.push(['reply', p]); }, update: async (p) => { out.push(['update', p]); } };
    await fn(i);
    return { kind: out[0]?.[0], p: out[0]?.[1], t: text(out[0]?.[1]) };
  };
  let poll;
  await test('/meet create: the card with buttons; a member may run 3 at once, the server — as set in the panel', async () => {
    const r = await run(U[0], (i) => meet.create(i, { title: 'Рейд  в пятницу', days: 3, from: 18, to: 22, step: 60, start: TOMORROW }));
    assert(/Подбор времени начат/.test(r.t), r.t);
    poll = await db.MeetPoll.findOne({ where: { guildId: G } });
    assert(poll.title === 'Рейд в пятницу' && poll.zone === ZONE && poll.messageId && poll.status === 'open');
    const card = ch.msgs.get(poll.messageId).payload;
    assert.deepStrictEqual(comps(card).map((b) => b.label), ['Отметить время', 'Выбрать время', 'Закрыть']);
    assert(comps(card)[1].disabled, 'nothing to choose yet');
    assert(/Отметились: \*\*0\*\*/.test(text(card)));
    for (let k = 0; k < 2; k++) await run(U[0], (i) => meet.create(i, { title: `Ещё ${k}`, days: 1, from: 20, to: 22, step: 60, start: TOMORROW }));
    let r2 = await run(U[0], (i) => meet.create(i, { title: 'Четвёртый', days: 1, from: 20, to: 22, step: 60, start: TOMORROW }));
    assert(/уже идёт 3/.test(r2.t), r2.t);
    await setCfg({ meetMaxOpen: 3 });
    r2 = await run(U[1], (i) => meet.create(i, { title: 'Другой', days: 1, from: 20, to: 22, step: 60, start: TOMORROW }));
    assert(/На сервере уже идёт 3/.test(r2.t), r2.t);
    await setCfg({ meetMaxOpen: 20 });
    const bad = await run(U[1], (i) => meet.create(i, { title: 'Шаг', days: 1, from: 20, to: 22, step: 45, start: TOMORROW }));
    assert(/Шаг/.test(bad.t) && (await db.MeetPoll.count()) === 3, 'refused before anything is saved');
  });

  const press = (userId, customId, values) => run(userId, (i) => meet.handleComponent(i), { customId, values });
  await test('marking: a private message with days and times; the other days are kept; the card shows the best times', async () => {
    let r = await press(U[1], `meet:open:${poll.id}`);
    assert.strictEqual(r.kind, 'reply'); assert(r.p.flags, 'only they see it');
    const [daySel, timeSel] = comps(r.p);
    assert.strictEqual(daySel.options.length, 3);
    assert.deepStrictEqual(timeSel.options.map((o) => o.label), ['18:00', '19:00', '20:00', '21:00']);
    const days = meet.daysOf(poll);
    r = await press(U[1], `meet:pick:${poll.id}:${days[0].key}`, ['1', '2']);
    assert.strictEqual(r.kind, 'update');
    r = await press(U[1], `meet:day:${poll.id}`, [days[1].key]);
    assert(/Сейчас отмечено: 2/.test(r.p.content) && comps(r.p)[0].options[0].label.includes('отмечено 2'));
    await press(U[1], `meet:pick:${poll.id}:${days[1].key}`, ['4']);
    await press(U[1], `meet:pick:${poll.id}:${days[0].key}`, ['2']);
    const v = await db.MeetVote.findOne({ where: { pollId: poll.id, userId: U[1] } });
    assert.deepStrictEqual(JSON.parse(v.slots), [2, 4], 'day one replaced, day two kept');
    await press(U[2], `meet:pick:${poll.id}:${days[0].key}`, ['2', '3']);
    await press(U[3], `meet:pick:${poll.id}:${days[1].key}`, ['5', '99']);
    const t = await meet.tally(poll);
    assert.strictEqual(t.voters, 3);
    assert.deepStrictEqual(t.best.map((x) => [x.i, x.users.length]), [[2, 2], [3, 1], [4, 1], [5, 1]], 'more people first, then earlier; a wrong index dropped');
    const card = await meet.card(poll);
    assert(text(card).includes(`<t:${Math.floor(JSON.parse(poll.slots)[2] / 1000)}:F>`) && /2 из 3/.test(text(card)));
    assert(!comps(card)[1].disabled);
  });

  await test('choosing: only the author or «Управлять событиями»; the announcement to those who can; the event; reminder', async () => {
    let r = await press(U[2], `meet:choose:${poll.id}`);
    assert(/только автор/.test(r.t), r.t);
    r = await press(U[0], `meet:choose:${poll.id}`);
    const opts = comps(r.p)[0].options;
    assert(opts.length === 4 && /2 из 3/.test(opts[0].label) && opts[0].value === '2', JSON.stringify(opts[0]));
    const before = ch.sent.length;
    r = await press(ADMIN, `meet:final:${poll.id}`, ['2']);
    assert(/Время выбрано/.test(r.t), r.t);
    await poll.reload();
    assert(poll.status === 'chosen' && Number(poll.chosen) === JSON.parse(poll.slots)[2]);
    const note = ch.sent[before];
    assert(note.content.includes(`<@${U[1]}>`) && note.content.includes(`<@${U[2]}>`) && note.allowedMentions.users.length === 2, note.content);
    assert(events.some(([k, e]) => k === 'meet' && e.pollId === poll.id && e.count === 2 && e.userId === ADMIN));
    assert(/Выбрано время/.test(text(ch.msgs.get(poll.messageId).payload)) && !comps(ch.msgs.get(poll.messageId).payload).length, 'the card has no buttons now');
    r = await press(U[1], `meet:open:${poll.id}`);
    assert(/закрыт/.test(r.t));
    const n = ch.sent.length;
    await meet.tick(w.client, Number(poll.chosen) - 20 * 60000);
    assert.strictEqual(ch.sent.length, n, 'not yet');
    await meet.tick(w.client, Number(poll.chosen) - 10 * 60000);
    assert(/Напоминание/.test(ch.sent[n].content) && ch.sent[n].content.includes(`<@${U[2]}>`));
    await meet.tick(w.client, Number(poll.chosen) - 5 * 60000);
    assert.strictEqual(ch.sent.length, n + 1, 'reminded once');
  });

  await test('polls whose times all passed close by themselves; «Закрыть»; old ones pruned with their marks', async () => {
    const others = await db.MeetPoll.findAll({ where: { guildId: G, status: 'open' } });
    assert.strictEqual(others.length, 2);
    let r = await press(U[1], `meet:close:${others[0].id}`);
    assert(/только автор/.test(r.t));
    r = await press(U[0], `meet:close:${others[0].id}`);
    assert(/закрыт/.test(r.t)); await others[0].reload(); assert.strictEqual(others[0].status, 'closed');
    await meet.tick(w.client, Math.max(...JSON.parse(others[1].slots)) + 60000);
    await others[1].reload(); assert.strictEqual(others[1].status, 'closed');
    assert.strictEqual(await meet.prune(Date.now() + 29 * 86400000), 0);
    assert.strictEqual(await meet.prune(Date.now() + 40 * 86400000), 3);
    assert.strictEqual(await db.MeetVote.count(), 0);
  });

  // ---- the board ----
  const mkForum = (id, tags) => {
    const f = w.mkChannel(id, { name: 'идеи', type: ChannelType.GuildForum, availableTags: tags.map((name, k) => ({ id: `${id}${k}`, name })) });
    f.setAvailableTags = async (list) => { f.availableTags = list.map((t, k) => ({ id: t.id || `${id}n${k}`, name: t.name })); };
    return f;
  };
  const forum = mkForum(FORUM, ['Баг', 'В работе', 'Готово']);
  const mkPost = (id, ownerId, parent = forum) => w.mkChannel(id, { name: 'Тёмная тема', parentId: parent.id, parent, ownerId, type: ChannelType.PublicThread, appliedTags: [`${parent.id}0`], setAppliedTags: async function (ids) { this.appliedTags = ids; } });
  const post = mkPost('860000000000000001', U[0]);
  const bpress = (userId, customId, values, channel = post) => run(userId, (i) => board.handleComponent(i), { customId, values, channel });
  let card;
  await test('/board card: only the post author, moderators or the chosen roles; one card per post; it is pinned', async () => {
    let r = await run(U[1], (i) => board.command(i, 'card', {}), { channel: post });
    assert(/Карточку ставит/.test(r.t), r.t);
    r = await run(U[0], (i) => board.command(i, 'card', { title: null }), { channel: post });
    assert(/поставлена/.test(r.t), r.t);
    card = await db.BoardCard.findOne({ where: { channelId: post.id } });
    assert(card.title === 'Тёмная тема' && card.stage === 'review' && card.parentId === FORUM && JSON.parse(card.watchers)[0] === U[0]);
    const msg = post.msgs.get(card.messageId);
    assert(msg.pinned && /На рассмотрении/.test(text(msg.payload)));
    assert.deepStrictEqual(comps(msg.payload).map((b) => b.label || b.placeholder), ['Взять в работу', 'На проверку', 'Следить', 'Сменить этап']);
    r = await run(ADMIN, (i) => board.command(i, 'card', {}), { channel: post });
    assert(/уже есть карточка/.test(r.t));
  });

  await test('«Взять в работу», «На проверку», «Следить»: stage, assignee, tag of the forum, followers told', async () => {
    let r = await bpress(U[2], `brd:watch:${card.id}`);
    assert(/следите/.test(r.t));
    r = await bpress(U[1], `brd:take:${card.id}`);
    assert(/Задача ваша/.test(r.t), r.t);
    await card.reload();
    assert(card.stage === 'doing' && card.assigneeId === U[1]);
    assert.deepStrictEqual(post.appliedTags, [`${FORUM}0`, `${FORUM}1`], 'the «Баг» tag stays, «В работе» added');
    const note = post.sent[post.sent.length - 1];
    assert(/На рассмотрении → \*\*В работе\*\*/.test(note.content) && note.content.includes(`<@${U[2]}>`) && note.content.includes(`<@${U[0]}>`) && !note.allowedMentions.users.includes(U[1]), note.content);
    assert(/Исполнитель:\*\* <@/.test(text(post.msgs.get(card.messageId).payload)));
    r = await bpress(U[2], `brd:take:${card.id}`);
    assert(/уже взял/.test(r.t));
    r = await bpress(U[2], `brd:check:${card.id}`);
    assert(/отправляет исполнитель/.test(r.t));
    r = await bpress(U[1], `brd:check:${card.id}`);
    await card.reload(); assert.strictEqual(card.stage, 'check');
    assert.deepStrictEqual(post.appliedTags, [`${FORUM}0`], 'no tag «На проверке» in the forum: the old stage tag is taken off');
    r = await bpress(U[2], `brd:watch:${card.id}`);
    assert(/больше не следите/.test(r.t) && !JSON.parse((await card.reload()).watchers).includes(U[2]));
    assert(events.some(([k, e]) => k === 'board' && e.cardId === card.id && e.to === 'check' && e.from === 'doing'));
  });

  await test('the stage list: the post author, «Управлять ветками», the roles from the panel; done gets the tag', async () => {
    let r = await bpress(U[2], `brd:stage:${card.id}`, ['done']);
    assert(/Этап меняют/.test(r.t));
    r = await bpress(U[3], `brd:stage:${card.id}`, ['done']);
    assert(/Этап меняют/.test(r.t), 'the role is not chosen yet');
    await setCfg({ boardRoles: [R_BOARD] });
    r = await bpress(U[3], `brd:stage:${card.id}`, ['done']);
    assert(/Готово/.test(r.t), r.t);
    await card.reload(); assert(card.stage === 'done' && card.finishedAt);
    assert.deepStrictEqual(post.appliedTags, [`${FORUM}0`, `${FORUM}2`]);
    const p = post.msgs.get(card.messageId).payload;
    assert(comps(p)[0].disabled && comps(p)[1].disabled, 'closed: no taking');
    r = await bpress(U[0], `brd:stage:${card.id}`, ['planned']);
    await card.reload(); assert(card.stage === 'planned' && !card.finishedAt, 'the post author may reopen');
    r = await bpress(ADMIN, `brd:stage:${card.id}`, ['nope']);
    assert(/Такого этапа нет/.test(r.t));
  });

  await test('/board setup adds the missing stage tags; a full forum refused; new posts of a chosen forum get a card', async () => {
    let r = await run(U[1], (i) => board.command(i, 'setup', { forum }));
    assert(/Управлять каналами/.test(r.t));
    r = await run(ADMIN, (i) => board.command(i, 'setup', { forum }));
    assert(/На рассмотрении, В планах, На проверке, Отклонено/.test(r.t), r.t);
    assert.strictEqual(forum.availableTags.length, 7);
    r = await run(ADMIN, (i) => board.command(i, 'setup', { forum }));
    assert(/уже есть/.test(r.t));
    const full = mkForum(OTHER_FORUM, Array.from({ length: 18 }, (_, k) => `Тег ${k}`));
    r = await run(ADMIN, (i) => board.command(i, 'setup', { forum: full }));
    assert(/нет места/.test(r.t), r.t);
    await setCfg({ boardForums: [FORUM] });
    const p2 = mkPost('860000000000000002', U[2]);
    const p3 = mkPost('860000000000000003', U[2], full);
    await Promise.all([board.onThreadCreate(p2, true), board.onThreadCreate(p3, true), board.onThreadCreate(mkPost('860000000000000004', U[2]), false)]);
    const c2 = await db.BoardCard.findOne({ where: { channelId: p2.id } });
    assert(c2 && c2.createdBy === U[2] && c2.stage === 'review');
    assert(p2.appliedTags.includes(forum.availableTags.find((t) => t.name === 'На рассмотрении').id), 'the tag of the first stage');
    assert(!(await db.BoardCard.findOne({ where: { channelId: p3.id } })), 'not a chosen forum');
    assert.strictEqual(await db.BoardCard.count(), 2, 'an old post (not newly created) is left alone');
  });

  await test('wiring: buttons routed, the job, live cards, rule events, the slash commands, the post hook', async () => {
    const ic = fs.readFileSync('bot/events/interactionCreate.js', 'utf8');
    assert(ic.includes('isMeetComponent') && ic.includes('isBoardComponent'));
    assert(fs.readFileSync('bot/events/ready.js', 'utf8').includes("require('../modules/meetPlanner').start(client)"));
    assert(fs.readFileSync('bot/modules/liveCards.js', 'utf8').includes("live.register('meet'"));
    const cc = require('../bot/modules/customCommands');
    for (const e of ['meet.chosen', 'board.moved']) assert(cc.EVENT_TRIGGERS[e] && bus.EVENTS[e], e);
    const ev = require('../bot/events/boardEvents.js'); assert.strictEqual(ev.name, 'threadCreate');
    const m = require('../bot/commands/utility/meet.js').data.toJSON();
    assert.deepStrictEqual(m.options[0].options.map((o) => o.name), ['title', 'days', 'from', 'to', 'step', 'start']);
    const b = require('../bot/commands/utility/board.js').data.toJSON();
    assert.deepStrictEqual(b.options.map((o) => o.name), ['card', 'reward', 'setup']);
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: ADMIN }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: CH, name: 'планы', type: 0 }, { id: FORUM, name: 'идеи', type: 15 }],
    getGuildRoles: async () => [{ id: R_BOARD, name: 'Кураторы', position: 1, managed: false }]
  });
  stub('botBridge.js', { getClient: () => w.client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((rq, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/coordination')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const send = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: settings, polls with «close», the board by stage, moving and deleting a card', async () => {
    const r0 = await run(U[0], (i) => meet.create(i, { title: 'Созвон', days: 1, from: 20, to: 23, step: 60, start: TOMORROW }));
    assert(/начат/.test(r0.t), r0.t);
    const open = await db.MeetPoll.findOne({ where: { guildId: G, status: 'open' } });
    let res = await fetch(base + '/groups-meet'); let html = await res.text();
    assert.strictEqual(res.status, 200, html.slice(0, 600));
    for (const x of ['name="meetMaxOpen"', 'name="boardForums"', 'name="boardRoles"', 'Созвон', `/groups-meet/poll/${open.id}/close`, 'Тёмная тема', 'В планах', `/groups-meet/card/${card.id}/stage`, 'data-confirm', 'board-dot st-done']) assert(html.includes(x), x);
    let r = await send('/groups-meet/settings', { _fields: 'meetMaxOpen,boardForums', meetMaxOpen: '7' });
    assert(/saved=1/.test(r.headers.get('location')));
    const c = mc.read(await getOrCreateSettings(G), 'coord');
    assert(c.meetMaxOpen === 7 && c.boardForums.length === 0 && c.boardRoles[0] === R_BOARD, JSON.stringify(c));
    r = await send('/groups-meet/settings', { _fields: 'meetMaxOpen', meetMaxOpen: '999' });
    assert(/err=meetMaxOpen/.test(r.headers.get('location')));
    await send(`/groups-meet/poll/${open.id}/close`, {});
    await open.reload(); assert.strictEqual(open.status, 'closed');
    await send(`/groups-meet/card/${card.id}/stage`, { stage: 'declined' });
    await card.reload(); assert.strictEqual(card.stage, 'declined');
    assert(/В планах → \*\*Отклонено\*\* \(<@300000000000000069>\)/.test(post.sent[post.sent.length - 1].content));
    await send(`/groups-meet/card/${card.id}/stage`, { stage: 'drop table' });
    await card.reload(); assert.strictEqual(card.stage, 'declined');
    r = await send(`/groups-meet/card/${card.id}/delete`, {});
    assert(/deleted=1/.test(r.headers.get('location')) && !(await db.BoardCard.findByPk(card.id)) && !post.msgs.has(card.messageId));
  });

  await test('panel: the page is part of «Сбор групп и очереди»; the rights — groups.manage; old finished cards pruned', async () => {
    const M = require('../web/modules');
    const m = M.moduleOfPage('groups-meet'); assert.strictEqual(m?.key || m, 'groups');
    const acc = require('../web/utils/access');
    assert.deepStrictEqual(acc.scopeFor('POST', '/groups-meet/card/3/stage'), ['groups.manage']);
    const c2 = await db.BoardCard.findOne();
    c2.stage = 'done'; c2.finishedAt = new Date(Date.now() - 200 * 86400000); await c2.save();
    assert.strictEqual(await board.prune(w.client), 0, 'the post is still there');
    w.channels.delete(c2.channelId);
    assert.strictEqual(await board.prune(w.client), 1);
  });

  server.close();
  live._reset?.();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
