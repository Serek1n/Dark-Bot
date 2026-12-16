// Interactive voice: what a temporary room can do besides its settings (bot/modules/voiceRoom.js).
//   - The control panel in the room's own chat, posted when the room is made (setting roomPanel).
//   - Groups: the owner splits the people of the room into 2–8 rooms for a while (/voice breakout); when the time is up
//     or the owner says so (/voice gather), everyone is moved back and the group rooms are deleted. Moves go one by one
//     through a queue per server (DEC-11, COL-04: at most 8 rooms at once).
//   - Focus timer: work and break in rounds (/voice focus), a card in the room's chat that changes with the phase; the
//     owner may mute the room during work. A server mute stays on a member wherever they go, so whom the timer muted is
//     written down first, and the mute is taken off at the break, at the end, when they move to another channel or the
//     next time they join voice.
//   - Questions of a stage: the audience asks with /stage ask, the stage's moderators get a card with buttons: invite to
//     speak, answered, remove.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');
const mc = require('../utils/moduleConfig');
const { getOrCreateSettings } = require('./leveling');

const P = PermissionFlagsBits;
const MOVE_GAP_MS = 300; // between two moves of one server
const QUESTION_KEEP_DAYS = 7;
const Q = 'stq:'; // stq:<action>:<id>
const config = (settings) => mc.read(settings, 'voiceplus');
const parse = (t) => { try { return JSON.parse(t || '{}') || {}; } catch { return {}; } };
const humans = (channel) => [...(channel?.members?.values?.() || [])].filter((m) => !m.user?.bot);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let gap = MOVE_GAP_MS;

class SessionError extends Error {}
const fail = (text) => { throw new SessionError(text); };

/** Moves members one after another (one queue per server); returns how many were moved. */
function moveAll(guild, moves) {
  return withLock(`voicemove:${guild.id}`, async () => {
    let n = 0;
    for (const [member, channel] of moves) {
      if (!member?.voice?.channelId || member.voice.channelId === channel.id) continue;
      const ok = await member.voice.setChannel(channel, 'Группы комнаты').then(() => true).catch((err) => { logger.warn(`Move of ${member.id} failed: ${err.message}`); return false; });
      if (ok) n++;
      if (gap) await sleep(gap);
    }
    return n;
  });
}

// ---------------------------------------------------------------- the panel in the room's chat
/** Posts the control panel into the chat of a room that was just made (when the server wants it). Never throws. */
async function postRoomPanel(channel, settings) {
  if (!config(settings).roomPanel || !channel?.send) return false;
  const room = require('./voiceRoom');
  const payload = room.panelPayload({ lang: require('../../i18n').langOf(channel.guild.id), look: await require('./appearance').forGuild(channel.guild.id).catch(() => null) });
  return channel.send(payload).then(() => true).catch((err) => { logger.warn(`Room panel in ${channel.id}: ${err.message}`); return false; });
}

// ---------------------------------------------------------------- groups
const overwritesOf = (channel) => [...(channel.permissionOverwrites?.cache?.values?.() || [])].map((o) => ({ id: o.id, type: o.type, allow: o.allow, deny: o.deny }));

/** Splits the people of the room (all but the owner, who stays) into `count` groups, evenly, in a random order. */
function split(members, count) {
  const list = [...members];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  const groups = Array.from({ length: count }, () => []);
  list.forEach((m, i) => groups[i % count].push(m));
  return groups;
}

async function startBreakout(ctx, count, minutes) {
  const { guild, channel, rec } = ctx;
  const cfg = config(await getOrCreateSettings(guild.id));
  if (count < 2 || count > cfg.breakoutMax) fail(`Групп может быть от 2 до ${cfg.breakoutMax}.`);
  const mins = Math.min(180, Math.max(1, minutes || cfg.breakoutMinutes));
  return withLock(`voicesession:${channel.id}`, async () => {
    if (await db.VoiceSession.findOne({ where: { channelId: channel.id, kind: 'breakout' } })) fail('Комната уже разделена на группы. Собрать всех: `/voice gather`.');
    const people = humans(channel).filter((m) => m.id !== rec.ownerId);
    if (people.length < count) fail(`В комнате ${people.length} чел. кроме вас — на ${count} групп не хватит.`);
    const rooms = [];
    try {
      for (let i = 0; i < count; i++) {
        rooms.push(await guild.channels.create({
          name: `${channel.name} · группа ${i + 1}`.slice(0, 100), type: ChannelType.GuildVoice, parent: channel.parentId || undefined,
          permissionOverwrites: overwritesOf(channel), reason: 'Группы комнаты'
        }));
      }
    } catch (err) {
      for (const r of rooms) await r.delete('Группы не удалось создать').catch(() => {});
      logger.warn(`Breakout rooms in ${guild.id}: ${err.message}`);
      fail('Не удалось создать комнаты групп. Боту нужны права «Управлять каналами» и «Перемещать участников».');
    }
    const endsAt = new Date(Date.now() + mins * 60000);
    const session = await db.VoiceSession.create({ guildId: guild.id, kind: 'breakout', channelId: channel.id, ownerId: rec.ownerId, endsAt, data: JSON.stringify({ rooms: rooms.map((r) => r.id), minutes: mins }) });
    const groups = split(people, count);
    const moved = await moveAll(guild, groups.flatMap((g, i) => g.map((m) => [m, rooms[i]])));
    await channel.send?.({ content: `Комната разделена на ${count} групп(ы) на ${mins} мин. Все вернутся сюда <t:${Math.floor(endsAt / 1000)}:R>. Собрать раньше: \`/voice gather\`.`, allowedMentions: { parse: [] } }).catch(() => {});
    return { session, rooms, moved, text: `Готово: ${count} групп(ы), перенесено ${moved} чел. Через ${mins} мин бот соберёт всех обратно.` };
  });
}

/** Moves everyone back and deletes the group rooms. A room someone could not leave stays until it is empty. */
async function gather(guild, session, why = 'Время групп вышло') {
  const data = parse(session.data);
  const host = guild.channels.cache.get(session.channelId) || null;
  const rooms = (data.rooms || []).map((id) => guild.channels.cache.get(id)).filter(Boolean);
  if (host) await moveAll(guild, rooms.flatMap((r) => humans(r).map((m) => [m, host])));
  const left = [];
  for (const r of rooms) {
    if (humans(r).length) { left.push(r.id); continue; } // nowhere to move them (the main room is gone) or the move failed
    await r.delete(why).catch((err) => { if (!require('../utils/discordErrors').isGone(err)) left.push(r.id); });
  }
  if (left.length) { session.status = 'closing'; session.data = JSON.stringify({ ...data, rooms: left }); session.endsAt = new Date(Date.now() + 60000); await session.save(); }
  else await session.destroy();
  if (host && session.status !== 'closing') await host.send?.({ content: 'Все группы собраны обратно.', allowedMentions: { parse: [] } }).catch(() => {});
  return { left: left.length };
}

async function gatherNow(ctx) {
  const session = await db.VoiceSession.findOne({ where: { channelId: ctx.channel.id, kind: 'breakout' } });
  if (!session) fail('Комната сейчас не разделена на группы.');
  const r = await withLock(`voicesession:${ctx.channel.id}`, () => gather(ctx.guild, session, 'Владелец собрал группы'));
  return r.left ? 'Собрал, кого смог. Комнаты групп, в которых кто-то остался, удалятся, когда опустеют.' : 'Все вернулись, комнаты групп удалены.';
}

// ---------------------------------------------------------------- the focus timer
const pendingUnmute = new Map(); // guildId -> Set of userIds the timer muted and has not unmuted yet

async function loadUnmutes() {
  const rows = await db.VoiceUnmute.findAll({ raw: true }).catch(() => []);
  pendingUnmute.clear();
  for (const r of rows) { if (!pendingUnmute.has(r.guildId)) pendingUnmute.set(r.guildId, new Set()); pendingUnmute.get(r.guildId).add(r.userId); }
}
const isPending = (guildId, userId) => Boolean(pendingUnmute.get(guildId)?.has(userId));

async function muteFor(member) {
  const g = member.guild.id;
  if (member.voice?.serverMute) return false; // muted by someone else: the timer does not take it over
  await db.VoiceUnmute.findOrCreate({ where: { guildId: g, userId: member.id }, defaults: { guildId: g, userId: member.id } });
  if (!pendingUnmute.has(g)) pendingUnmute.set(g, new Set());
  pendingUnmute.get(g).add(member.id);
  return member.voice.setMute(true, 'Фокус-таймер: работа').then(() => true).catch(() => false);
}
/** Takes the timer's mute off when the member is in voice; the note stays when they are not (Discord can't unmute then). */
async function unmuteFor(member) {
  const g = member.guild.id;
  if (!isPending(g, member.id)) return false;
  if (!member.voice?.channelId) return false;
  const ok = await member.voice.setMute(false, 'Фокус-таймер: конец работы').then(() => true).catch((err) => require('../utils/discordErrors').isGone?.(err) || false);
  if (ok || !member.voice.serverMute) {
    pendingUnmute.get(g)?.delete(member.id);
    await db.VoiceUnmute.destroy({ where: { guildId: g, userId: member.id } });
  }
  return ok;
}
async function unmuteRoom(guild, channel, session) {
  const data = parse(session.data);
  for (const id of data.muted || []) {
    const m = channel?.members?.get?.(id) || guild.members.cache.get(id);
    if (m) await unmuteFor(m);
  }
  data.muted = [];
  session.data = JSON.stringify(data);
}

/** A voice state change: a member the timer muted moved or came back — the mute goes. Cheap for everyone else. */
async function onVoiceState(oldState, newState) {
  const g = (newState.guild || oldState.guild)?.id;
  if (!g || !isPending(g, newState.id) || !newState.channelId) return;
  const focus = oldState.channelId === newState.channelId ? null : await db.VoiceSession.findOne({ where: { channelId: newState.channelId, kind: 'focus' } });
  const data = focus ? parse(focus.data) : null;
  if (focus && data.phase === 'work' && (data.muted || []).includes(newState.id)) return; // came back into the work: stays muted
  await unmuteFor(newState.member).catch(() => {});
}

function focusCard(session) {
  const d = parse(session.data);
  const phase = d.phase === 'work' ? 'Работа' : d.phase === 'rest' ? 'Перерыв' : 'Закончено';
  const e = new EmbedBuilder().setColor(d.phase === 'work' ? 0x9a93ff : 0x3ba55d).setTitle(`Фокус-таймер · ${phase}`);
  const lines = [`Круг ${Math.min(d.round, d.rounds)} из ${d.rounds} · работа ${d.work} мин, перерыв ${d.rest} мин`];
  if (d.phase !== 'done') lines.push(`${d.phase === 'work' ? 'Перерыв' : 'Работа'} <t:${Math.floor(new Date(session.endsAt).getTime() / 1000)}:R>`);
  if (d.mute && d.phase === 'work') lines.push('Во время работы микрофоны выключены — их включат в перерыв или когда вы выйдете.');
  lines.push('Остановить: `/voice focus-stop`');
  return e.setDescription(lines.join('\n'));
}
async function showCard(guild, session) {
  const channel = guild.channels.cache.get(session.channelId);
  if (!channel?.send) return;
  const edit = async () => {
    const msg = session.messageId ? await channel.messages?.fetch?.(session.messageId).catch(() => null) : null;
    if (msg) await msg.edit({ embeds: [focusCard(session)] });
    else { const m = await channel.send({ embeds: [focusCard(session)] }); session.messageId = m.id; await session.save(); }
  };
  await require('../utils/liveEdit').now(`focus:${session.id}`, edit).catch(() => {});
}

async function startFocus(ctx, work, rest, rounds, mute) {
  const { guild, channel, rec } = ctx;
  const cfg = config(await getOrCreateSettings(guild.id));
  if (mute && !cfg.focusMute) fail('Выключать микрофоны таймером на этом сервере нельзя — это включают в веб-панели.');
  return withLock(`voicesession:${channel.id}`, async () => {
    if (await db.VoiceSession.findOne({ where: { channelId: channel.id, kind: 'focus' } })) fail('Таймер в этой комнате уже идёт. Остановить: `/voice focus-stop`.');
    const session = await db.VoiceSession.create({
      guildId: guild.id, kind: 'focus', channelId: channel.id, ownerId: rec.ownerId, endsAt: new Date(Date.now() + work * 60000),
      data: JSON.stringify({ work, rest, rounds, round: 1, phase: 'work', mute: Boolean(mute), muted: [] })
    });
    if (mute) await muteRoom(guild, channel, session);
    await session.save();
    await showCard(guild, session);
    return `Таймер запущен: ${rounds} × (${work} мин работы + ${rest} мин перерыва).`;
  });
}
async function muteRoom(guild, channel, session) {
  const d = parse(session.data);
  const muted = [];
  for (const m of humans(channel)) if (await muteFor(m).catch(() => false)) muted.push(m.id);
  d.muted = muted;
  session.data = JSON.stringify(d);
}

/** The next phase of a timer whose phase is over. */
async function advance(guild, session, now = Date.now()) {
  const channel = guild.channels.cache.get(session.channelId);
  if (!channel) { await unmuteRoom(guild, null, session); await session.destroy(); return 'gone'; }
  const d = parse(session.data);
  if (d.phase === 'work') {
    await unmuteRoom(guild, channel, session);
    const last = d.round >= d.rounds;
    const nd = { ...parse(session.data), phase: last ? 'done' : 'rest' };
    session.data = JSON.stringify(nd);
    if (last) { await showCard(guild, session); await channel.send?.({ content: 'Фокус-таймер закончен. Отличная работа!', allowedMentions: { parse: [] } }).catch(() => {}); await session.destroy(); return 'done'; }
    session.endsAt = new Date(now + d.rest * 60000);
    await channel.send?.({ content: `Перерыв ${d.rest} мин.`, allowedMentions: { parse: [] } }).catch(() => {});
  } else {
    const nd = { ...d, phase: 'work', round: d.round + 1 };
    session.data = JSON.stringify(nd);
    session.endsAt = new Date(now + d.work * 60000);
    if (d.mute) await muteRoom(guild, channel, session);
    await channel.send?.({ content: `Круг ${nd.round} из ${d.rounds}: работа ${d.work} мин.`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  await session.save();
  await showCard(guild, session);
  return parse(session.data).phase;
}

async function finishFocus(guild, session) {
  const channel = guild.channels.cache.get(session.channelId) || null;
  await unmuteRoom(guild, channel, session);
  session.data = JSON.stringify({ ...parse(session.data), phase: 'done' });
  if (channel) await showCard(guild, session);
  await session.destroy();
}
async function stopFocus(ctx) {
  const session = await db.VoiceSession.findOne({ where: { channelId: ctx.channel.id, kind: 'focus' } });
  if (!session) fail('В этой комнате таймер не идёт.');
  return withLock(`voicesession:${ctx.channel.id}`, async () => {
    await finishFocus(ctx.guild, session);
    return 'Таймер остановлен, микрофоны включены.';
  });
}
/** Ends a session from the web panel: groups are gathered, a timer is stopped and its mutes are taken off. */
async function endSession(guild, session) {
  return withLock(`voicesession:${session.channelId}`, async () => {
    if (!(await session.reload().then(() => true).catch(() => false))) return false;
    if (session.kind === 'breakout') await gather(guild, session, 'Группы собраны из веб-панели');
    else await finishFocus(guild, session);
    return true;
  });
}

/** Every 15 s: groups whose time is up are gathered, timers whose phase is over go on. */
async function tick(client, now = Date.now()) {
  const due = await db.VoiceSession.findAll({ where: { endsAt: { [Op.lte]: new Date(now) } }, limit: 50 });
  for (const s of due) {
    const guild = client.guilds.cache.get(s.guildId);
    if (!guild) continue;
    await withLock(`voicesession:${s.channelId}`, async () => {
      await s.reload().catch(() => null);
      if (!s.endsAt || new Date(s.endsAt).getTime() > now) return;
      if (s.kind === 'breakout') await gather(guild, s);
      else await advance(guild, s, now);
    }).catch((err) => logger.warn(`Voice session ${s.id}: ${err.message}`));
  }
}

// ---------------------------------------------------------------- questions of a stage
const isStageMod = (member, channel) => Boolean(member && (member.permissions?.has?.(P.ManageChannels) || channel?.permissionsFor?.(member)?.has?.(P.MuteMembers)));

function questionCard(q) {
  const state = { pending: 'Ждёт ответа', speaking: 'Приглашён на сцену', answered: 'Ответили', removed: 'Убран' }[q.status];
  const e = new EmbedBuilder().setColor(q.status === 'pending' ? 0x9a93ff : 0x5c5f66).setTitle(`Вопрос со сцены · ${state}`)
    .setDescription(`<@${q.userId}>: ${q.text}`).setFooter({ text: `№${q.id}` });
  if (q.decidedBy) e.addFields({ name: 'Решил', value: `<@${q.decidedBy}>` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${Q}speak:${q.id}`).setLabel('Позвать на сцену').setStyle(ButtonStyle.Primary).setDisabled(q.status !== 'pending'),
    new ButtonBuilder().setCustomId(`${Q}answered:${q.id}`).setLabel('Ответили').setStyle(ButtonStyle.Success).setDisabled(q.status === 'answered' || q.status === 'removed'),
    new ButtonBuilder().setCustomId(`${Q}removed:${q.id}`).setLabel('Убрать').setStyle(ButtonStyle.Secondary).setDisabled(q.status === 'answered' || q.status === 'removed')
  );
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

async function ask(interaction, text) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral });
  const stage = interaction.member?.voice?.channel;
  if (!stage || stage.type !== ChannelType.GuildStageVoice) return say('Спросить можно, когда вы слушаете сцену: зайдите в неё и повторите команду.');
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (clean.length < 3) return say('Вопрос слишком короткий.');
  const cfg = config(await getOrCreateSettings(interaction.guild.id));
  return withLock(`stage:${stage.id}`, async () => {
    const [mine, all] = await Promise.all([
      db.StageQuestion.count({ where: { channelId: stage.id, userId: interaction.user.id, status: 'pending' } }),
      db.StageQuestion.count({ where: { channelId: stage.id, status: 'pending' } })
    ]);
    if (mine) return say('Ваш прошлый вопрос ещё ждёт ответа. Новый можно задать после него.');
    if (all >= cfg.stagePending) return say('Вопросов уже очень много — подождите, пока на них ответят.');
    const q = await db.StageQuestion.create({ guildId: interaction.guild.id, channelId: stage.id, userId: interaction.user.id, text: clean });
    const target = (cfg.stageQueueChannelId && interaction.guild.channels.cache.get(cfg.stageQueueChannelId)) || stage;
    const msg = await target.send?.(questionCard(q)).catch((err) => { logger.warn(`Stage question card in ${interaction.guild.id}: ${err.message}`); return null; });
    if (msg) { q.cardChannelId = target.id; q.messageId = msg.id; await q.save(); }
    return say('Вопрос отправлен ведущим сцены. Если вас позовут, бот пригласит вас говорить.', true);
  });
}

async function listQuestions(interaction) {
  const stage = interaction.member?.voice?.channel;
  if (!stage || stage.type !== ChannelType.GuildStageVoice) return interaction.reply({ embeds: [embeds.error('Зайдите в сцену, вопросы которой хотите посмотреть.')], flags: MessageFlags.Ephemeral });
  if (!isStageMod(interaction.member, stage)) return interaction.reply({ embeds: [embeds.error('Вопросы видят ведущие сцены.')], flags: MessageFlags.Ephemeral });
  const list = await db.StageQuestion.findAll({ where: { channelId: stage.id, status: 'pending' }, order: [['id', 'ASC']], limit: 15 });
  const text = list.length ? list.map((q) => `**№${q.id}** <@${q.userId}>: ${q.text.slice(0, 150)}`).join('\n') : 'Вопросов нет.';
  return interaction.reply({ embeds: [embeds.info(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

const isStageButton = (i) => typeof i.customId === 'string' && i.customId.startsWith(Q);
async function handleStageButton(interaction) {
  const [, action, id] = interaction.customId.split(':');
  const say = (t) => interaction.reply({ embeds: [embeds.error(t)], flags: MessageFlags.Ephemeral });
  const q = await db.StageQuestion.findByPk(Number(id));
  if (!q || q.guildId !== interaction.guild?.id) return say('Этого вопроса уже нет.');
  const stage = interaction.guild.channels.cache.get(q.channelId);
  if (!isStageMod(interaction.member, stage)) return say('Решать по вопросам могут ведущие сцены.');
  return withLock(`stageq:${q.id}`, async () => {
    await q.reload();
    if (action === 'speak') {
      if (q.status !== 'pending') return say('По этому вопросу уже решили.');
      const member = await interaction.guild.members.fetch(q.userId).catch(() => null);
      if (!member || member.voice?.channelId !== q.channelId) return say('Автора вопроса сейчас нет на сцене.');
      const ok = await member.voice.setSuppressed(false).then(() => true).catch(() => false);
      if (!ok) return say('Не удалось пригласить: боту нужны права ведущего сцены («Отключать участникам микрофон» и «Перемещать участников»).');
      q.status = 'speaking';
    } else if (action === 'answered' || action === 'removed') {
      q.status = action;
    } else return say('Неизвестная кнопка.');
    q.decidedBy = interaction.user.id;
    await q.save();
    return interaction.update(questionCard(q));
  });
}

/** Removes a pending question from the web panel; the card in Discord is updated when the bot is online. */
async function removeQuestion(guildId, id, by, guild) {
  return withLock(`stageq:${id}`, async () => {
    const q = await db.StageQuestion.findOne({ where: { guildId, id: Number(id), status: 'pending' } });
    if (!q) return false;
    q.status = 'removed'; q.decidedBy = by;
    await q.save();
    const channel = guild && q.cardChannelId ? guild.channels.cache.get(q.cardChannelId) : null;
    const msg = channel && q.messageId ? await channel.messages?.fetch?.(q.messageId).catch(() => null) : null;
    if (msg) await msg.edit(questionCard(q)).catch(() => {});
    return true;
  });
}

async function pruneQuestions(now = Date.now()) {
  return db.StageQuestion.destroy({ where: { createdAt: { [Op.lt]: new Date(now - QUESTION_KEEP_DAYS * 86400000) } } });
}

// ---------------------------------------------------------------- start
let timer = null;
function start(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  loadUnmutes().catch(() => {});
  let lastPrune = 0;
  const run = oneAtATime(async () => {
    await tick(client);
    if (Date.now() - lastPrune > 6 * 3600 * 1000) { lastPrune = Date.now(); await pruneQuestions(); }
  }, (err) => logger.warn(`Voice sessions: ${err.message}`));
  clearInterval(timer);
  timer = setInterval(run, 15_000);
  timer.unref?.();
  registerStopHook('voiceSessions', () => { clearInterval(timer); timer = null; });
}

module.exports = {
  SessionError, config, moveAll, postRoomPanel, split, startBreakout, gather, gatherNow, startFocus, stopFocus, endSession, advance, tick, focusCard,
  muteFor, unmuteFor, onVoiceState, loadUnmutes, isPending, ask, listQuestions, isStageButton, handleStageButton, questionCard, removeQuestion, pruneQuestions,
  isStageMod, start, Q, _gap: (ms) => { gap = ms; }
};
