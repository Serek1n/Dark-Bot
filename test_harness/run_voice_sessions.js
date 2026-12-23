// Interactive voice: the panel in a new room's chat, groups (split, moves through the queue, gathering back when the time
// is up, rooms someone could not leave), the focus timer (phases, mutes only of those it muted, taken off at the break,
// at the stop and when the member moves or comes back after a restart), questions of a stage (one at a time, the queue
// limit, the buttons for the stage's moderators), the commands and the panel tab.
process.env.DATABASE_PATH = './data/test_voice_sessions.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { ChannelType } = require('discord.js');
const G = '777000000000000011', OWNER = '300000000000000021', MOD = '300000000000000029';
const ROOM = '820000000000000001', STAGE = '820000000000000002', QUEUE = '820000000000000003';
const PEOPLE = ['300000000000000022', '300000000000000023', '300000000000000024', '300000000000000025', '300000000000000026'];
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

function makeWorld() {
  const channels = new Map(); const members = new Map(); let seq = 0; const log = [];
  const guild = { id: G };
  const mkChannel = (id, extra = {}) => {
    const sent = []; const msgs = new Map();
    const ch = { id, guildId: G, guild, sent, type: ChannelType.GuildVoice, name: 'Комната', parentId: null, ...extra,
      send: async (p) => { sent.push(p); const m = { id: String(++seq), payload: p, edit: async (x) => { m.payload = x; m.edits = (m.edits || 0) + 1; } }; msgs.set(m.id, m); return m; },
      messages: { fetch: async (mid) => msgs.get(mid) || null }, msgs,
      delete: async () => { channels.delete(id); ch.deleted = true; },
      permissionOverwrites: { cache: new Map([[G, { id: G, type: 0, allow: 0n, deny: 0n }]]) } };
    Object.defineProperty(ch, 'members', { get: () => new Map([...members].filter(([, m]) => m.voice.channelId === id)) });
    channels.set(id, ch); return ch;
  };
  const member = (id, extra = {}) => {
    const m = { id, guild, user: { id, bot: false }, permissions: { has: () => false }, ...extra };
    m.voice = { channelId: null, serverMute: false, suppress: true,
      get channel() { return channels.get(m.voice.channelId) || null; },
      setChannel: async (ch) => { if (m.stuck) throw new Error('Missing Permissions'); log.push(['move', id, ch.id]); m.voice.channelId = ch.id; },
      setMute: async (v) => { if (!m.voice.channelId) throw new Error('Target user is not connected to voice.'); log.push(['mute', id, v]); m.voice.serverMute = v; },
      setSuppressed: async (v) => { m.voice.suppress = v; } };
    members.set(id, m); return m;
  };
  guild.channels = { cache: channels, create: async (o) => mkChannel(String(900000000000000000n + BigInt(++seq)), { name: o.name, type: o.type, parentId: o.parent || null }) };
  guild.members = { cache: members, fetch: async (id) => members.get(id) || null };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[G, guild]]) } };
  return { guild, client, channels, members, mkChannel, member, log };
}
const text = (p) => JSON.stringify(p && p.embeds ? p.embeds.map((e) => (e.toJSON ? e.toJSON() : e)) : p);

(async () => {
  const db = require('../db'); await db.init();
  const vs = require('../bot/modules/voiceSessions'); vs._gap(0);
  const mc = require('../bot/utils/moduleConfig');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const setCfg = async (v) => { const s = await getOrCreateSettings(G); mc.write(s, 'voiceplus', { ...mc.read(s, 'voiceplus'), ...v }); await s.save(); };
  const w = makeWorld();
  const room = w.mkChannel(ROOM, { name: 'Комната' });
  const owner = w.member(OWNER); owner.voice.channelId = ROOM;
  const people = PEOPLE.map((id) => { const m = w.member(id); m.voice.channelId = ROOM; return m; });
  const ctx = { guild: w.guild, channel: room, rec: { ownerId: OWNER } };

  await test('settings: the defaults and the limits (at most 8 groups)', async () => {
    const c = mc.read(await getOrCreateSettings(G), 'voiceplus');
    assert(c.roomPanel === true && c.breakoutMax === 8 && c.breakoutMinutes === 15 && c.focusMute === false && c.stagePending === 50, JSON.stringify(c));
    assert(mc.fromForm('voiceplus', { breakoutMax: '9' }).fieldErrors.breakoutMax, 'more than 8 is refused');
    assert(mc.fromForm('voiceplus', { breakoutMinutes: '0' }).fieldErrors.breakoutMinutes);
  });

  await test('room panel: posted into the chat of a new room, not when the server turned it off', async () => {
    const ch = w.mkChannel('820000000000000099');
    assert.strictEqual(await vs.postRoomPanel(ch, await getOrCreateSettings(G)), true);
    assert(ch.sent.length === 1 && ch.sent[0].components, 'the buttons of the panel');
    await setCfg({ roomPanel: false });
    assert.strictEqual(await vs.postRoomPanel(ch, await getOrCreateSettings(G)), false);
    assert.strictEqual(ch.sent.length, 1);
    await setCfg({ roomPanel: true });
    const tr = fs.readFileSync('bot/modules/tempRooms.js', 'utf8');
    assert(tr.includes("require('./voiceSessions').postRoomPanel(channel, settings)"), 'called when a room is made');
  });

  await test('split: even groups, everyone once', async () => {
    const g = vs.split([1, 2, 3, 4, 5, 6, 7], 3);
    assert.deepStrictEqual(g.map((x) => x.length).sort(), [2, 2, 3]);
    assert.deepStrictEqual(g.flat().sort(), [1, 2, 3, 4, 5, 6, 7]);
  });

  let session;
  await test('groups: refused above the server limit and when there are not enough people; the owner stays', async () => {
    await setCfg({ breakoutMax: 3 });
    await assert.rejects(vs.startBreakout(ctx, 4), (e) => e instanceof vs.SessionError && /от 2 до 3/.test(e.message));
    await assert.rejects(vs.startBreakout(ctx, 3, 5).then(() => vs.startBreakout(ctx, 2)), /уже разделена/);
    session = await db.VoiceSession.findOne({ where: { channelId: ROOM, kind: 'breakout' } });
    const rooms = JSON.parse(session.data).rooms;
    assert.strictEqual(rooms.length, 3);
    assert(rooms.every((id) => /группа \d/.test(w.channels.get(id).name)), 'named after the room');
    assert.strictEqual(owner.voice.channelId, ROOM, 'the owner stays');
    assert(people.every((m) => rooms.includes(m.voice.channelId)), 'everyone else is in a group');
    const per = rooms.map((id) => people.filter((m) => m.voice.channelId === id).length).sort();
    assert.deepStrictEqual(per, [1, 2, 2]);
    assert(/Все вернутся сюда/.test(room.sent.map((p) => p.content).join(' ')));
    assert(!(await db.TempVoiceChannel.findOne({ where: { channelId: rooms[0] } })), 'not temporary rooms of their own');
  });

  await test('groups: when the time is up everyone is moved back; a room someone could not leave waits', async () => {
    const rooms = JSON.parse(session.data).rooms;
    people[0].stuck = true;
    const stuckRoom = people[0].voice.channelId;
    await vs.tick(w.client, Date.now() + 6 * 60000);
    assert(people.slice(1).every((m) => m.voice.channelId === ROOM), 'moved back');
    assert(rooms.filter((id) => id !== stuckRoom).every((id) => !w.channels.has(id)), 'empty group rooms deleted');
    assert(w.channels.has(stuckRoom), 'the room with someone in it stays');
    session = await db.VoiceSession.findByPk(session.id);
    assert(session && session.status === 'closing' && JSON.parse(session.data).rooms.length === 1);
    people[0].stuck = false;
    await vs.tick(w.client, Date.now() + 2 * 60000);
    assert(!(await db.VoiceSession.findByPk(session.id)) && !w.channels.has(stuckRoom) && people[0].voice.channelId === ROOM);
  });

  await test('groups: /voice gather ends them early; nothing to gather is said plainly', async () => {
    await setCfg({ breakoutMax: 8 });
    await vs.startBreakout(ctx, 2, 30);
    assert.strictEqual(await vs.gatherNow(ctx), 'Все вернулись, комнаты групп удалены.');
    assert(people.every((m) => m.voice.channelId === ROOM));
    await assert.rejects(vs.gatherNow(ctx), /не разделена/);
  });

  await test('focus: silence needs the server setting; it mutes only those not muted by someone else', async () => {
    await assert.rejects(vs.startFocus(ctx, 25, 5, 2, true), /веб-панели/);
    await setCfg({ focusMute: true });
    people[1].voice.serverMute = true; // muted by a moderator
    const msg = await vs.startFocus(ctx, 25, 5, 2, true);
    assert(/2 × \(25 мин работы \+ 5 мин перерыва\)/.test(msg), msg);
    session = await db.VoiceSession.findOne({ where: { channelId: ROOM, kind: 'focus' } });
    const d = JSON.parse(session.data);
    assert(!d.muted.includes(people[1].id) && d.muted.includes(people[0].id) && d.muted.includes(OWNER), JSON.stringify(d.muted));
    assert.strictEqual(await db.VoiceUnmute.count(), d.muted.length, 'written down before muting');
    assert(vs.isPending(G, people[0].id) && !vs.isPending(G, people[1].id));
    assert(session.messageId, 'the card in the room chat');
    await assert.rejects(vs.startFocus(ctx, 25, 5, 2), /уже идёт/);
  });

  await test('focus: a member who leaves the room is unmuted; coming back into the work keeps them muted', async () => {
    const other = w.mkChannel('820000000000000077');
    const m = people[2];
    const old = { id: m.id, channelId: ROOM, guild: w.guild, member: m };
    m.voice.channelId = other.id;
    await vs.onVoiceState(old, { id: m.id, channelId: other.id, guild: w.guild, member: m });
    assert.strictEqual(m.voice.serverMute, false, 'unmuted in another channel');
    assert(!vs.isPending(G, m.id) && !(await db.VoiceUnmute.findOne({ where: { userId: m.id } })));
    // a muted member comes back to the room during the work
    const n = people[3];
    n.voice.channelId = null;
    await vs.onVoiceState({ id: n.id, channelId: ROOM, guild: w.guild, member: n }, { id: n.id, channelId: null, guild: w.guild, member: n });
    assert(vs.isPending(G, n.id), 'left voice: Discord cannot unmute now, the note stays');
    n.voice.channelId = ROOM;
    await vs.onVoiceState({ id: n.id, channelId: null, guild: w.guild, member: n }, { id: n.id, channelId: ROOM, guild: w.guild, member: n });
    assert(n.voice.serverMute === true && vs.isPending(G, n.id), 'still in the work: stays muted');
    m.voice.channelId = ROOM;
  });

  await test('focus: the break unmutes, the next round mutes again, the end unmutes everyone', async () => {
    await vs.tick(w.client, Date.now() + 26 * 60000);
    session = await db.VoiceSession.findByPk(session.id);
    assert.strictEqual(JSON.parse(session.data).phase, 'rest');
    assert(people.filter((m) => m !== people[1]).every((m) => m.voice.serverMute === false), 'the break');
    assert.strictEqual(people[1].voice.serverMute, true, 'the moderator’s mute is left alone');
    assert.strictEqual(await db.VoiceUnmute.count(), 0);
    await vs.tick(w.client, Date.now() + 32 * 60000);
    session = await db.VoiceSession.findByPk(session.id);
    const d = JSON.parse(session.data);
    assert(d.phase === 'work' && d.round === 2 && people[0].voice.serverMute === true);
    await vs.tick(w.client, Date.now() + 60 * 60000);
    assert(!(await db.VoiceSession.findByPk(session.id)), 'done after the last round');
    assert(people.filter((m) => m !== people[1]).every((m) => m.voice.serverMute === false) && (await db.VoiceUnmute.count()) === 0);
    assert(/закончен/.test(room.sent.map((p) => p.content || '').join(' ')));
  });

  await test('focus: /voice focus-stop and a restart — the mute is taken off when the member next joins voice', async () => {
    await vs.startFocus(ctx, 25, 5, 4, true);
    const m = people[4];
    m.voice.channelId = null; // left voice while muted
    assert.strictEqual(await vs.stopFocus(ctx), 'Таймер остановлен, микрофоны включены.');
    assert(m.voice.serverMute === true && (await db.VoiceUnmute.findOne({ where: { userId: m.id } })), 'kept until they come back');
    await vs.loadUnmutes(); // as after a restart
    m.voice.channelId = '820000000000000077';
    await vs.onVoiceState({ id: m.id, channelId: null, guild: w.guild, member: m }, { id: m.id, channelId: m.voice.channelId, guild: w.guild, member: m });
    assert(m.voice.serverMute === false && (await db.VoiceUnmute.count()) === 0);
    await assert.rejects(vs.stopFocus(ctx), /не идёт/);
    m.voice.channelId = ROOM;
  });

  // ---- questions of a stage ----
  const stage = w.mkChannel(STAGE, { type: ChannelType.GuildStageVoice, name: 'Сцена', permissionsFor: (mem) => ({ has: () => mem.id === MOD }) });
  const queue = w.mkChannel(QUEUE, { type: ChannelType.GuildText, name: 'ведущие' });
  const mod = w.member(MOD); mod.voice.channelId = STAGE;
  const slash = (userId, extra = {}) => { const out = []; const i = { guild: w.guild, user: { id: userId }, member: w.members.get(userId), customId: extra.customId,
    reply: async (p) => { out.push(p); }, update: async (p) => { out.push(p); i.updated = p; } }; return { i, out }; };

  let q;
  await test('stage: only a listener of a stage can ask; one question at a time; the card goes to the chosen channel', async () => {
    let { i, out } = slash(PEOPLE[0]);
    await vs.ask(i, 'Как дела?');
    assert(/зайдите в неё/.test(text(out[0])), text(out[0]));
    people[0].voice.channelId = STAGE; people[1].voice.channelId = STAGE;
    await setCfg({ stageQueueChannelId: QUEUE, stagePending: 1 });
    ({ i, out } = slash(PEOPLE[0]));
    await vs.ask(i, '  Когда   следующий   стрим?  ');
    assert(/отправлен/.test(text(out[0])), text(out[0]));
    q = await db.StageQuestion.findOne({ where: { userId: PEOPLE[0] } });
    assert(q.text === 'Когда следующий стрим?' && q.cardChannelId === QUEUE && queue.sent.length === 1);
    ({ i, out } = slash(PEOPLE[0]));
    await vs.ask(i, 'Ещё вопрос');
    assert(/ещё ждёт/.test(text(out[0])));
    ({ i, out } = slash(PEOPLE[1]));
    await vs.ask(i, 'И у меня вопрос');
    assert(/очень много/.test(text(out[0])), 'the queue limit');
  });

  await test('stage: the buttons are for the stage’s moderators; "invite" lets the author speak', async () => {
    let { i, out } = slash(PEOPLE[1], { customId: `${vs.Q}speak:${q.id}` });
    assert(vs.isStageButton(i));
    await vs.handleStageButton(i);
    assert(/ведущие сцены/.test(text(out[0])));
    ({ i, out } = slash(MOD, { customId: `${vs.Q}speak:${q.id}` }));
    await vs.handleStageButton(i);
    assert(i.updated && people[0].voice.suppress === false, 'speaking');
    assert.strictEqual((await db.StageQuestion.findByPk(q.id)).status, 'speaking');
    ({ i, out } = slash(MOD, { customId: `${vs.Q}answered:${q.id}` }));
    await vs.handleStageButton(i);
    const r = await db.StageQuestion.findByPk(q.id);
    assert(r.status === 'answered' && r.decidedBy === MOD);
    const ic = fs.readFileSync('bot/events/interactionCreate.js', 'utf8');
    assert(ic.includes('isStageButton'), 'routed from interactions');
  });

  await test('stage: /stage questions for moderators only; questions older than 7 days are dropped', async () => {
    let { i, out } = slash(PEOPLE[1]);
    await vs.listQuestions(i);
    assert(/ведущие сцены/.test(text(out[0])));
    const q2 = await db.StageQuestion.create({ guildId: G, channelId: STAGE, userId: PEOPLE[1], text: 'Старый вопрос' });
    ({ i, out } = slash(MOD));
    await vs.listQuestions(i);
    assert(text(out[0]).includes('Старый вопрос'));
    await vs.pruneQuestions(Date.now() + 8 * 86400000);
    assert(!(await db.StageQuestion.findByPk(q2.id)));
  });

  await test('commands: /voice has the new actions behind the owner permissions; /stage exists', async () => {
    const voice = require('../bot/commands/voice/voice.js').data.toJSON();
    const subs = voice.options.map((o) => o.name);
    for (const s of ['breakout', 'gather', 'focus', 'focus-stop']) assert(subs.includes(s), s);
    const stg = require('../bot/commands/voice/stage.js').data.toJSON();
    assert.deepStrictEqual(stg.options.map((o) => o.name), ['notes', 'privacy', 'ask', 'questions']);
    const vr = require('../bot/modules/voiceRoom');
    const s = await getOrCreateSettings(G);
    assert(vr.ownerMay(s, 'gather', owner) === vr.ownerMay(s, 'breakout', owner));
    assert(vr.ownerPerms(s).breakout !== undefined && vr.ownerPerms(s).focus !== undefined, 'switchable in the panel');
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: 'ADMIN' }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async (ids) => Object.fromEntries(ids.map((id) => [id, { name: 'Участник' }])), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: ROOM, name: 'Комната', type: 2 }, { id: STAGE, name: 'Сцена', type: 13 }, { id: QUEUE, name: 'ведущие', type: 0 }],
    getGuildRoles: async () => []
  });
  stub('botBridge.js', { getClient: () => w.client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((rq, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/tempVoice')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: settings, the sessions running now with "end", the questions with "remove"', async () => {
    await vs.startBreakout(ctx, 2, 30);
    const s = await db.VoiceSession.findOne({ where: { channelId: ROOM } });
    people[1].voice.channelId = STAGE;
    const q3 = await db.StageQuestion.create({ guildId: G, channelId: STAGE, userId: PEOPLE[1], text: 'Вопрос из панели' });
    let html = await (await fetch(base + '/temp-voice-sessions')).text();
    for (const x of ['name="roomPanel"', 'name="breakoutMax"', 'name="focusMute"', 'name="stageQueueChannelId"', 'Группы: 2', `/temp-voice/sessions/${s.id}/end`, 'Вопрос из панели', `/temp-voice/questions/${q3.id}/remove`, 'data-confirm']) assert(html.includes(x), x);
    let r = await post('/temp-voice/voiceplus', { _fields: 'breakoutMax', breakoutMax: '12' });
    assert(/err=breakoutMax/.test(r.headers.get('location')));
    r = await post('/temp-voice/voiceplus', { _fields: 'roomPanel,breakoutMax,breakoutMinutes,focusMute', breakoutMax: '4', breakoutMinutes: '20' });
    const c = mc.read(await getOrCreateSettings(G), 'voiceplus');
    assert(c.breakoutMax === 4 && c.roomPanel === false && c.focusMute === false && c.stageQueueChannelId === QUEUE, JSON.stringify(c));
    await post(`/temp-voice/sessions/${s.id}/end`, {});
    assert(!(await db.VoiceSession.findByPk(s.id)) && people.filter((m) => m.voice.channelId !== STAGE).every((m) => m.voice.channelId === ROOM), 'gathered from the panel');
    await post(`/temp-voice/questions/${q3.id}/remove`, {});
    const r3 = await db.StageQuestion.findByPk(q3.id);
    assert(r3.status === 'removed' && r3.decidedBy === 'ADMIN');
    html = await (await fetch(base + '/temp-voice-sessions')).text();
    assert(html.includes('ни одна комната не разделена') && html.includes('Вопросов нет'));
  });

  await test('panel: the tab is in the module, the access rule covers it, actions have names in the room log', async () => {
    const M = require('../web/modules');
    assert(M.moduleOfPage('temp-voice-sessions'), 'belongs to a module');
    assert(fs.readFileSync('web/utils/access.js', 'utf8').includes('temp-voice-sessions'));
    assert(fs.readFileSync('web/views/dashboard/temp-voice-stats.ejs', 'utf8').includes("breakout: 'Разделена на группы'"));
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
