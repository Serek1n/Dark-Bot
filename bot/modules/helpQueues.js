// Live queues to hosts — mentors, interviewers, senior support (/queue create).
//   - The card of a queue: who waits and how long, «Встать в очередь» (a short form with the question) and «Выйти».
//   - A host (a role of the queue, or «Управлять сервером») presses «Вызвать следующего»: the bot makes a private voice
//     room for the two of them, moves them in if they are in voice, opens a private thread with the question and writes
//     down how long the member waited (for the statistics in the panel).
//   - «Завершить» in the thread, or a room empty for 3 minutes, ends the call: the room is deleted, the thread archived.
//   - Whoever waits longer than queueExpireHours is taken out of the queue. Places are kept 30 days.
//   - The card is edited at most once in 10 s (bot/utils/liveEdit.js, COL-04); after a restart it is redrawn.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const live = require('../utils/liveEdit');
const { withLock } = require('../utils/lock');
const mc = require('../utils/moduleConfig');
const { getOrCreateSettings } = require('./leveling');

const P = PermissionFlagsBits;
const PREFIX = 'hq:'; // hq:<join|leave|next|done|form>:<queueId or entryId>
const EMPTY_MS = 3 * 60000; // a call's room empty this long ends the call
const KEEP_DAYS = 30;
const MAX_WAITING = 200;
const config = (settings) => mc.read(settings, 'coord');
const roles = (q) => { try { return JSON.parse(q.hostRoles || '[]') || []; } catch { return []; } };

class QueueError extends Error {}
const fail = (text) => { throw new QueueError(text); };

const isHost = (member, queue) => Boolean(member && (member.permissions?.has?.(P.ManageGuild) || roles(queue).some((r) => member.roles?.cache?.has?.(r))));
const mins = (ms) => Math.max(0, Math.round(ms / 60000));

// ---------------------------------------------------------------- the card
async function card(queue, now = Date.now()) {
  const waiting = await db.QueueEntry.findAll({ where: { queueId: queue.id, status: 'waiting' }, order: [['createdAt', 'ASC'], ['id', 'ASC']], limit: 15 });
  const total = await db.QueueEntry.count({ where: { queueId: queue.id, status: 'waiting' } });
  const day = await db.QueueEntry.findAll({ where: { queueId: queue.id, calledAt: { [Op.gte]: new Date(now - 86400000) } }, attributes: ['waitSeconds'], raw: true });
  const avg = day.length ? Math.round(day.reduce((a, r) => a + (r.waitSeconds || 0), 0) / day.length / 60) : null;
  const e = new EmbedBuilder().setColor(queue.open ? 0x9a93ff : 0x5c5f66).setTitle(`Очередь: ${queue.name}`).setFooter({ text: `Очередь №${queue.id}` });
  const hosts = roles(queue);
  const lines = [queue.open ? 'Нажмите «Встать в очередь» и коротко напишите вопрос — ведущий вызовет вас в отдельную комнату.' : '**Очередь закрыта.**'];
  lines.push(`Ведущие: ${hosts.length ? hosts.map((r) => `<@&${r}>`).join(', ') : 'команда сервера'}`);
  lines.push(`Ждут: **${total}**${avg != null ? ` · среднее ожидание за сутки — ${avg} мин` : ''}`);
  if (waiting.length) lines.push('', ...waiting.map((w, i) => `${i + 1}. <@${w.userId}> — ждёт ${mins(now - new Date(w.createdAt).getTime())} мин`));
  if (total > waiting.length) lines.push(`…и ещё ${total - waiting.length}`);
  e.setDescription(lines.join('\n'));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}join:${queue.id}`).setLabel('Встать в очередь').setStyle(ButtonStyle.Primary).setDisabled(!queue.open),
    new ButtonBuilder().setCustomId(`${PREFIX}leave:${queue.id}`).setLabel('Выйти из очереди').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${PREFIX}next:${queue.id}`).setLabel('Вызвать следующего').setStyle(ButtonStyle.Success)
  );
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

async function messageOf(client, queue) {
  const ch = client.channels?.cache?.get(queue.channelId) || (await client.channels?.fetch?.(queue.channelId).catch(() => null));
  return ch?.messages && queue.messageId ? ch.messages.fetch(queue.messageId).catch(() => null) : null;
}
function refresh(client, queue) {
  live.schedule(`queue:${queue.id}`, async () => {
    const q = await db.HelpQueue.findByPk(queue.id);
    if (!q) return;
    const msg = await messageOf(client, q);
    if (!msg) throw Object.assign(new Error('the card is gone'), { code: 10008 });
    await msg.edit(await card(q));
  }, { guildId: queue.guildId, kind: 'queue', ref: queue.id, channelId: queue.channelId, messageId: queue.messageId });
}

// ---------------------------------------------------------------- create
async function create(interaction, name, hostRole) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral });
  if (!interaction.member?.permissions?.has?.(P.ManageGuild)) return say('Создавать очереди могут участники с правом «Управлять сервером».');
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (clean.length < 2) return say('Название слишком короткое.');
  const channel = interaction.channel;
  if (!channel?.send) return say('В этот канал бот не может написать.');
  const queue = await db.inTransaction(async (transaction) => {
    const guildId = interaction.guild.id;
    if ((await db.HelpQueue.count({ where: { guildId }, transaction })) >= 20) return null;
    return db.HelpQueue.create({ guildId, name: clean, channelId: channel.id, hostRoles: JSON.stringify(hostRole ? [hostRole] : []), createdBy: interaction.user.id }, { transaction });
  });
  if (!queue) return say('На сервере уже 20 очередей — удалите ненужные в веб-панели.');
  const msg = await channel.send(await card(queue)).catch((err) => { logger.warn(`Queue card in ${interaction.guild.id}: ${err.message}`); return null; });
  if (!msg) { await queue.destroy(); return say('Не удалось отправить карточку: проверьте права бота в этом канале.'); }
  queue.messageId = msg.id;
  await queue.save();
  return say('Очередь создана. Ведущих, срок ожидания и категорию для комнат можно настроить в веб-панели.', true);
}

// ---------------------------------------------------------------- joining and leaving
function form(queueId) {
  return new ModalBuilder().setCustomId(`${PREFIX}form:${queueId}`).setTitle('Встать в очередь').addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('question').setLabel('С чем вы пришли?').setStyle(TextInputStyle.Paragraph).setMinLength(3).setMaxLength(500).setRequired(true))
  );
}

async function join(client, queue, userId, question) {
  if (!queue.open) fail('Очередь закрыта.');
  const text = String(question || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (text.length < 3) fail('Напишите вопрос хотя бы в несколько слов.');
  const before = await db.inTransaction(async (transaction) => {
    const active = await db.HelpQueue.findByPk(queue.id, { transaction });
    if (!active?.open) fail('Очередь закрыта.');
    if (await db.QueueEntry.findOne({ where: { queueId: queue.id, userId, status: { [Op.in]: ['waiting', 'called'] } }, transaction })) fail('Вы уже в этой очереди.');
    const waiting = await db.QueueEntry.count({ where: { queueId: queue.id, status: 'waiting' }, transaction });
    if (waiting >= MAX_WAITING) fail('Очередь переполнена — попробуйте позже.');
    await db.QueueEntry.create({ queueId: queue.id, guildId: queue.guildId, userId, question: text }, { transaction });
    return waiting;
  });
  refresh(client, queue);
  return `Вы в очереди, перед вами ${before} чел. Бот вызовет вас, когда подойдёт ваш черёд.`;
}

async function leave(client, queue, userId) {
  const e = await db.QueueEntry.findOne({ where: { queueId: queue.id, userId, status: 'waiting' } });
  if (!e) fail('Вас нет в этой очереди.');
  e.status = 'left'; e.doneAt = new Date();
  await e.save();
  refresh(client, queue);
  return 'Вы вышли из очереди.';
}

// ---------------------------------------------------------------- calling
async function makeRoom(guild, queue, host, member, cfg) {
  const base = guild.channels.cache.get(queue.channelId);
  const parent = (cfg.queueCategoryId && guild.channels.cache.get(cfg.queueCategoryId)?.id) || base?.parentId || undefined;
  const allow = [P.ViewChannel, P.Connect, P.Speak, P.Stream, P.UseVAD, P.SendMessages, P.ReadMessageHistory];
  return guild.channels.create({
    name: `${queue.name} · ${member.displayName || member.user?.username || 'гость'}`.slice(0, 100), type: ChannelType.GuildVoice, parent,
    permissionOverwrites: [{ id: guild.id, deny: [P.ViewChannel, P.Connect] }, { id: host.id, allow }, { id: member.id, allow },
      ...(guild.members.me ? [{ id: guild.members.me.id, allow: [...allow, P.ManageChannels, P.MoveMembers] }] : [])],
    reason: `Очередь «${queue.name}»`
  });
}
async function makeThread(guild, queue, host, entry) {
  const base = guild.channels.cache.get(queue.channelId);
  if (!base?.threads?.create) return null;
  const t = await base.threads.create({ name: `${queue.name} · №${entry.id}`.slice(0, 100), type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 1440, reason: `Очередь «${queue.name}»` }).catch(() => null);
  if (!t) return null;
  await t.members?.add?.(host.id).catch(() => {});
  await t.members?.add?.(entry.userId).catch(() => {});
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${PREFIX}done:${entry.id}`).setLabel('Завершить').setStyle(ButtonStyle.Secondary));
  await t.send({ content: `<@${entry.userId}>, вас вызвал(а) <@${host.id}>.\n**Вопрос:** ${entry.question}`, components: [row], allowedMentions: { users: [entry.userId] } }).catch(() => {});
  return t;
}

/** The host calls the next member: a room, a thread, the moves. Returns the text for the host. */
async function next(client, guild, queue, host, now = Date.now()) {
  if (!isHost(host, queue)) fail('Вызывать могут только ведущие этой очереди.');
  const cfg = config(await getOrCreateSettings(guild.id));
  const busy = await db.QueueEntry.findOne({ where: { queueId: queue.id, calledBy: host.id, status: 'called' } });
  if (busy) fail(`Сначала завершите разговор с <@${busy.userId}> — кнопка «Завершить» в его ветке.`);
  const waiting = await db.QueueEntry.findAll({ where: { queueId: queue.id, status: 'waiting' }, order: [['createdAt', 'ASC'], ['id', 'ASC']], limit: 10 });
  let entry = null; let member = null;
  for (const w of waiting) {
    member = await guild.members.fetch(w.userId).catch(() => null);
    if (member) { entry = w; break; }
    w.status = 'left'; w.doneAt = new Date(now); await w.save(); // left the server
  }
  if (!entry) { refresh(client, queue); fail('В очереди никого нет.'); }
  const room = await makeRoom(guild, queue, host, member, cfg).catch((err) => { logger.warn(`Queue room in ${guild.id}: ${err.message}`); return null; });
  const thread = await makeThread(guild, queue, host, entry);
  if (!room && !thread) fail('Не удалось создать ни комнату, ни ветку: боту нужны права «Управлять каналами» и «Создавать приватные ветки».');
  entry.status = 'called'; entry.calledBy = host.id; entry.calledAt = new Date(now);
  entry.waitSeconds = Math.max(0, Math.round((now - new Date(entry.createdAt).getTime()) / 1000));
  entry.roomId = room?.id || null; entry.threadId = thread?.id || null;
  await entry.save();
  if (room) {
    if (member.voice?.channelId) await member.voice.setChannel(room, 'Вызов из очереди').catch(() => {});
    if (host.voice?.channelId) await host.voice.setChannel(room, 'Вызов из очереди').catch(() => {});
  }
  if (!thread) {
    const user = await client.users?.fetch?.(entry.userId).catch(() => null);
    await user?.send?.({ content: `Вас вызвали из очереди «${queue.name}» на сервере ${guild.name}${room ? ` — комната <#${room.id}>` : ''}.`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  require('../utils/domainEvents').emit('queue.called', { guildId: guild.id, userId: entry.userId, queueId: queue.id, name: queue.name, hostId: host.id, waitSeconds: entry.waitSeconds });
  await require('./quests').progress(guild.id, host.id, 'helps', 1).catch((err) => logger.warn(`Queue quest: ${err.message}`)); // the «help from the queue» quest
  refresh(client, queue);
  return `Вызван(а) <@${entry.userId}>, ждал(а) ${mins(entry.waitSeconds * 1000)} мин.${room ? ` Комната: <#${room.id}>.` : ''}${thread ? ` Ветка: <#${thread.id}>.` : ''}`;
}

/** Ends a call: the room goes, the thread is archived. */
async function finish(guild, entry, why = 'Разговор завершён') {
  if (entry.status !== 'called') return false;
  entry.status = 'done'; entry.doneAt = new Date();
  await entry.save();
  const room = entry.roomId ? guild?.channels?.cache?.get(entry.roomId) : null;
  if (room) await room.delete(why).catch(() => {});
  const thread = entry.threadId ? guild?.channels?.cache?.get(entry.threadId) : null;
  if (thread?.setArchived) await thread.setArchived(true, why).catch(() => {});
  return true;
}

const isQueueComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, act, id] = interaction.customId.split(':');
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const client = interaction.client; const guild = interaction.guild;
  try {
    if (act === 'done') {
      const text = await withLock(`queueentry:${id}`, async () => {
        const entry = await db.QueueEntry.findByPk(Number(id));
        if (!entry || entry.guildId !== guild?.id) fail('Этого вызова уже нет.');
        const queue = await db.HelpQueue.findByPk(entry.queueId);
        if (interaction.user.id !== entry.userId && interaction.user.id !== entry.calledBy && !(queue && isHost(interaction.member, queue))) fail('Завершить может ведущий или тот, кого вызвали.');
        if (!(await finish(guild, entry))) fail('Разговор уже завершён.');
        return 'Разговор завершён.';
      });
      return say(text, true);
    }
    const queue = await db.HelpQueue.findByPk(Number(id));
    if (!queue || queue.guildId !== guild?.id) fail('Этой очереди уже нет.');
    if (act === 'join') {
      if (!queue.open) fail('Очередь закрыта.');
      return interaction.showModal(form(queue.id));
    }
    const text = await withLock(`queue:${queue.id}`, async () => {
      await queue.reload();
      if (act === 'form') return join(client, queue, interaction.user.id, interaction.fields?.getTextInputValue?.('question'));
      if (act === 'leave') return leave(client, queue, interaction.user.id);
      if (act === 'next') return next(client, guild, queue, interaction.member);
      fail('Неизвестная кнопка.');
    });
    return say(text, true);
  } catch (err) {
    if (err instanceof QueueError) return say(err.message);
    throw err;
  }
}

// ---------------------------------------------------------------- background
const emptySince = new Map(); // entryId -> since when its room is empty
async function tick(client, now = Date.now()) {
  const called = await db.QueueEntry.findAll({ where: { status: 'called' }, limit: 200 });
  for (const e of called) {
    const guild = client.guilds?.cache?.get(e.guildId);
    if (!guild) continue;
    const room = e.roomId ? guild.channels.cache.get(e.roomId) : null;
    const people = room ? [...(room.members?.values?.() || [])].filter((m) => !m.user?.bot).length : 0;
    if (room && people) { emptySince.delete(e.id); continue; }
    if (!room && e.threadId) continue; // a thread only: ended with «Завершить»
    const since = emptySince.get(e.id) ?? Math.max(new Date(e.calledAt).getTime(), now - EMPTY_MS + 60000);
    emptySince.set(e.id, since);
    if (now - since >= EMPTY_MS) { emptySince.delete(e.id); await withLock(`queueentry:${e.id}`, () => finish(guild, e, 'Комната очереди опустела')).catch(() => {}); }
  }
  // places waiting too long
  const queues = await db.HelpQueue.findAll({ attributes: ['id', 'guildId', 'channelId', 'messageId'] });
  const hours = new Map();
  for (const q of queues) {
    if (!hours.has(q.guildId)) hours.set(q.guildId, config(await getOrCreateSettings(q.guildId)).queueExpireHours);
    const [n] = await db.QueueEntry.update({ status: 'left', doneAt: new Date(now) }, { where: { queueId: q.id, status: 'waiting', createdAt: { [Op.lt]: new Date(now - hours.get(q.guildId) * 3600000) } } });
    if (n && client.guilds?.cache?.has?.(q.guildId)) refresh(client, q);
  }
}

async function prune(now = Date.now()) {
  return db.QueueEntry.destroy({ where: { status: { [Op.in]: ['done', 'left'] }, createdAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } } });
}

/** For the panel: per queue — waiting now, calls in the last 7 days and their median wait in minutes. */
async function stats(guildId, now = Date.now()) {
  const queues = await db.HelpQueue.findAll({ where: { guildId }, order: [['id', 'ASC']] });
  const out = [];
  for (const q of queues) {
    const waiting = await db.QueueEntry.count({ where: { queueId: q.id, status: 'waiting' } });
    const calls = await db.QueueEntry.findAll({ where: { queueId: q.id, calledAt: { [Op.gte]: new Date(now - 7 * 86400000) } }, attributes: ['waitSeconds'], raw: true });
    const w = calls.map((c) => c.waitSeconds || 0).sort((a, b) => a - b);
    const median = w.length ? (w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2) : null;
    out.push({ queue: q, hostRoles: roles(q), waiting, calls: w.length, medianMin: median == null ? null : Math.round(median / 60) });
  }
  return out;
}

// ---------------------------------------------------------------- start
let timer = null;
function start(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  let lastPrune = 0;
  const run = oneAtATime(async () => {
    await tick(client);
    if (Date.now() - lastPrune > 6 * 3600 * 1000) { lastPrune = Date.now(); await prune(); }
  }, (err) => logger.warn(`helpQueues: ${err.message}`));
  clearInterval(timer);
  timer = setInterval(run, 30_000);
  timer.unref?.();
  registerStopHook('helpQueues', () => { clearInterval(timer); timer = null; });
}

module.exports = { start, PREFIX, QueueError, config, isHost, card, refresh, create, form, join, leave, next, finish, isQueueComponent, handleComponent, tick, prune, stats, EMPTY_MS, KEEP_DAYS, _emptySince: emptySince };
