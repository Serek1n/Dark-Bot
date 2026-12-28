// Finding a common time (/meet): the author offers days and hours (laid out in the server's time zone); members mark
// the times they can make in a message only they see — a list of days and, for the chosen day, a list of its times.
// The card shows the best times as Discord time marks (<t:…:F>), so every reader sees them in their own time zone.
// The author (or «Управлять событиями») picks the final time: the bot announces it to those who can make it and
// reminds them 15 minutes before. The card is edited at most once in 10 s (bot/utils/liveEdit.js, COL-04).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const live = require('../utils/liveEdit');
const { withLock } = require('../utils/lock');
const { zonedToUtc, wallClock } = require('./scheduledMessages');
const { zoneFor } = require('../../shared/time');

const PREFIX = 'meet:'; // meet:<open|day|pick|choose|final|close>:<id>[:<day>]
const MAX_DAYS = 7;
const MAX_PER_DAY = 25; // one list of Discord holds 25 choices
const MAX_OPEN_GUILD = 20;
const MAX_OPEN_USER = 3;
const REMIND_MS = 15 * 60000;
const KEEP_DAYS = 30;
const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

class MeetError extends Error {}
const fail = (text) => { throw new MeetError(text); };
const parse = (t) => { try { const v = JSON.parse(t || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const pad = (n) => String(n).padStart(2, '0');
const ts = (ms, f = 'F') => `<t:${Math.floor(Number(ms) / 1000)}:${f}>`;

/** «21.12» → { d, m } or null. */
function parseDay(text) {
  const m = /^\s*(\d{1,2})[./-](\d{1,2})\s*$/.exec(String(text || ''));
  if (!m) return null;
  const d = Number(m[1]); const mo = Number(m[2]);
  return d >= 1 && d <= 31 && mo >= 1 && mo <= 12 ? { d, m: mo } : null;
}

/**
 * The slots offered: every `step` minutes from `from` to `to` o'clock on `days` days starting with `start` (a date in
 * the zone; the next such date from today). Past times are left out. Throws a MeetError when it does not fit.
 */
function layout({ days = 3, from = 18, to = 22, step = 60, start = null, zone, now = Date.now() }) {
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) fail(`Дней — от 1 до ${MAX_DAYS}.`);
  if (![15, 30, 60, 120].includes(step)) fail('Шаг — 15, 30, 60 или 120 минут.');
  if (!(from >= 0 && to <= 24 && from < to)) fail('Часы: «с» должно быть меньше «до», от 0 до 24.');
  const perDay = Math.ceil(((to - from) * 60) / step);
  if (perDay > MAX_PER_DAY) fail(`В одном дне больше ${MAX_PER_DAY} вариантов — сузьте часы или возьмите шаг крупнее.`);
  const today = wallClock(now, zone);
  let y = today.y; let mo = today.m; let d = today.d;
  if (start) {
    const p = parseDay(start);
    if (!p) fail('Дата начала — в виде ДД.ММ, например 21.12.');
    mo = p.m; d = p.d;
    // the next such date: this year, or the next one if it has passed
    if (Date.UTC(y, mo - 1, d) < Date.UTC(today.y, today.m - 1, today.d)) y += 1;
    if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) fail('Такой даты нет.');
  }
  const out = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.UTC(y, mo - 1, d + i));
    for (let min = from * 60; min < to * 60; min += step) {
      const t = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), Math.floor(min / 60), min % 60, zone);
      if (t > now) out.push(t);
    }
  }
  if (!out.length) fail('Все предложенные часы уже прошли — выберите другие дни.');
  return out;
}

/** The days of a poll: [{ key: 'Y-M-D', label: 'Пн 21.12', idx: [slot indexes] }] in the poll's zone. */
function daysOf(p) {
  const slots = parse(p.slots);
  const map = new Map();
  slots.forEach((t, i) => {
    const w = wallClock(t, p.zone);
    const key = `${w.y}-${pad(w.m)}-${pad(w.d)}`;
    if (!map.has(key)) map.set(key, { key, label: `${WD[w.wd]} ${pad(w.d)}.${pad(w.m)}`, idx: [] });
    map.get(key).idx.push(i);
  });
  return [...map.values()];
}

/** For every slot: who can make it. [{ i, t, users: [ids] }], best first (more people, then earlier). */
async function tally(p) {
  const slots = parse(p.slots);
  const votes = await db.MeetVote.findAll({ where: { pollId: p.id }, attributes: ['userId', 'slots'] });
  const rows = slots.map((t, i) => ({ i, t, users: [] }));
  for (const v of votes) for (const i of parse(v.slots)) if (rows[i]) rows[i].users.push(v.userId);
  return { voters: votes.filter((v) => parse(v.slots).length).length, best: rows.filter((r) => r.users.length).sort((a, b) => b.users.length - a.users.length || a.t - b.t) };
}

// ---------------------------------------------------------------- the card
async function card(p) {
  const { voters, best } = await tally(p);
  const slots = parse(p.slots);
  const e = new EmbedBuilder().setColor(p.status === 'chosen' ? 0x3ba55d : p.status === 'closed' ? 0x5c5f66 : 0x9a93ff).setTitle(p.title)
    .setFooter({ text: `Подбор времени №${p.id} · время на карточке показано в вашем часовом поясе` });
  const lines = [];
  if (p.status === 'chosen') lines.push(`**Выбрано время:** ${ts(p.chosen)} (${ts(p.chosen, 'R')})`);
  else if (p.status === 'closed') lines.push('**Подбор закрыт** без выбранного времени.');
  else lines.push(`Отметьте, когда вам удобно: кнопка «Отметить время». Варианты — с ${ts(slots[0], 'f')} по ${ts(slots[slots.length - 1], 'f')}, каждые ${p.step} мин.`);
  lines.push(`Отметились: **${voters}** · предлагает <@${p.ownerId}>`);
  if (best.length) {
    lines.push('', p.status === 'open' ? '**Лучшие варианты:**' : '**Кто мог в лучшие варианты:**');
    for (const r of best.slice(0, 5)) lines.push(`${ts(r.t)} — ${r.users.length} из ${voters}: ${r.users.slice(0, 10).map((u) => `<@${u}>`).join(' ')}${r.users.length > 10 ? ' …' : ''}`);
  }
  e.setDescription(lines.join('\n').slice(0, 4000));
  const components = p.status === 'open' ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}open:${p.id}`).setLabel('Отметить время').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`${PREFIX}choose:${p.id}`).setLabel('Выбрать время').setStyle(ButtonStyle.Success).setDisabled(!best.length),
    new ButtonBuilder().setCustomId(`${PREFIX}close:${p.id}`).setLabel('Закрыть').setStyle(ButtonStyle.Secondary))] : [];
  return { embeds: [e], components, allowedMentions: { parse: [] } };
}

async function channelOf(client, p) { return client.channels?.cache?.get(p.channelId) || (await client.channels?.fetch?.(p.channelId).catch(() => null)); }
function refresh(client, p, final = false) {
  const key = `meet:${p.id}`;
  const edit = async () => {
    const fresh = await db.MeetPoll.findByPk(p.id);
    if (!fresh) return;
    const ch = await channelOf(client, fresh);
    const msg = ch?.messages && fresh.messageId ? await ch.messages.fetch(fresh.messageId).catch(() => null) : null;
    if (!msg) throw Object.assign(new Error('the card is gone'), { code: 10008 });
    await msg.edit(await card(fresh));
  };
  if (final) return live.now(key, edit).catch(() => {});
  live.schedule(key, edit, { guildId: p.guildId, kind: 'meet', ref: p.id, channelId: p.channelId, messageId: p.messageId });
  return Promise.resolve();
}

// ---------------------------------------------------------------- create
async function create(interaction, { title, days, from, to, step, start }) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral });
  const guildId = interaction.guild.id;
  const clean = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (clean.length < 2) return say('Название слишком короткое.');
  const channel = interaction.channel;
  if (!channel?.send) return say('В этот канал бот не может написать.');
  const open = { guildId, status: 'open' };
  const settings = await require('./leveling').getOrCreateSettings(guildId);
  const maxOpen = require('../utils/moduleConfig').read(settings, 'coord').meetMaxOpen || MAX_OPEN_GUILD;
  const zone = zoneFor(settings);
  let slots;
  try { slots = layout({ days, from, to, step, start, zone }); } catch (err) { if (err instanceof MeetError) return say(err.message); throw err; }
  const { poll: p, error } = await db.inTransaction(async (transaction) => {
    if ((await db.MeetPoll.count({ where: open, transaction })) >= maxOpen) return { error: `На сервере уже идёт ${maxOpen} подборов времени — дождитесь, пока какой-то закончится.` };
    if ((await db.MeetPoll.count({ where: { ...open, ownerId: interaction.user.id }, transaction })) >= MAX_OPEN_USER) return { error: `У вас уже идёт ${MAX_OPEN_USER} подбора — закройте один из них.` };
    return { poll: await db.MeetPoll.create({ guildId, channelId: channel.id, ownerId: interaction.user.id, title: clean, zone, step, slots: JSON.stringify(slots) }, { transaction }) };
  });
  if (error) return say(error);
  const msg = await channel.send(await card(p)).catch((err) => { logger.warn(`Meet card in ${guildId}: ${err.message}`); return null; });
  if (!msg) { await p.destroy(); return say('Не удалось отправить карточку: проверьте права бота в этом канале.'); }
  p.messageId = msg.id; await p.save();
  return say(`Подбор времени начат: ${slots.length} вариантов по поясу сервера (${zone}). Когда люди отметятся, нажмите «Выбрать время».`, true);
}

// ---------------------------------------------------------------- the picker (seen by one member)
async function picker(p, userId, dayKey = null) {
  const days = daysOf(p);
  const day = days.find((d) => d.key === dayKey) || days[0];
  const vote = await db.MeetVote.findOne({ where: { pollId: p.id, userId } });
  const mine = new Set(parse(vote?.slots));
  const slots = parse(p.slots);
  const dayRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${PREFIX}day:${p.id}`).setPlaceholder('День')
    .addOptions(days.slice(0, 25).map((d) => {
      const n = d.idx.filter((i) => mine.has(i)).length;
      return { label: `${d.label}${n ? ` · отмечено ${n}` : ''}`, value: d.key, default: d.key === day.key };
    })));
  const timeRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${PREFIX}pick:${p.id}:${day.key}`).setPlaceholder('Когда вы можете в этот день')
    .setMinValues(0).setMaxValues(day.idx.length)
    .addOptions(day.idx.map((i) => { const w = wallClock(slots[i], p.zone); return { label: `${pad(w.h)}:${pad(w.mi)}`, value: String(i), default: mine.has(i) }; })));
  const total = mine.size;
  return {
    content: `**${p.title}** — выберите день, затем отметьте удобные часы. Часы в списке — по поясу сервера (${p.zone}); на карточке время показано в вашем поясе. Сейчас отмечено: ${total}.`,
    components: [dayRow, timeRow], allowedMentions: { parse: [] }
  };
}

/** Saves the member's times for one day (the other days are kept). */
async function setDay(p, userId, dayKey, picked) {
  if (p.status !== 'open') fail('Подбор уже закрыт.');
  const day = daysOf(p).find((d) => d.key === dayKey);
  if (!day) fail('Этого дня в подборе нет.');
  const allowed = new Set(day.idx);
  const keep = [];
  const vote = await db.MeetVote.findOne({ where: { pollId: p.id, userId } });
  for (const i of parse(vote?.slots)) if (!allowed.has(i)) keep.push(i);
  for (const v of picked) { const i = Number(v); if (allowed.has(i)) keep.push(i); }
  const slots = JSON.stringify([...new Set(keep)].sort((a, b) => a - b));
  if (vote) await vote.update({ slots }); else await db.MeetVote.create({ pollId: p.id, userId, slots });
  return keep.length;
}

const mayDecide = (member, p) => Boolean(member && (member.id === p.ownerId || member.permissions?.has?.(PermissionFlagsBits.ManageEvents) || member.permissions?.has?.(PermissionFlagsBits.ManageGuild)));

/** The author picks the final time (a slot index): announced to those who can make it. */
async function choose(client, p, index, by) {
  if (p.status !== 'open') fail('Подбор уже закрыт.');
  const slots = parse(p.slots);
  const t = slots[index];
  if (t == null) fail('Такого варианта нет.');
  const { best } = await tally(p);
  const users = best.find((r) => r.i === index)?.users || [];
  p.status = 'chosen'; p.chosen = t; p.endedAt = new Date(t);
  await p.save();
  const ch = await channelOf(client, p);
  await ch?.send?.({ content: `**${p.title}** — встречаемся ${ts(t)} (${ts(t, 'R')}). ${users.length ? `Смогут: ${users.map((u) => `<@${u}>`).join(' ')}.` : ''} Бот напомнит за 15 минут.`.slice(0, 2000), allowedMentions: { users: users.slice(0, 90) } }).catch(() => {});
  require('../utils/domainEvents').emit('meet.chosen', { guildId: p.guildId, userId: by, pollId: p.id, title: p.title, at: t, count: users.length });
  await refresh(client, p, true);
  return `Время выбрано: ${ts(t)}.`;
}

async function close(client, p) {
  if (p.status !== 'open') fail('Подбор уже закрыт.');
  p.status = 'closed'; p.endedAt = new Date(); await p.save();
  await refresh(client, p, true);
  return 'Подбор закрыт.';
}

// ---------------------------------------------------------------- buttons and lists
const isMeetComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, act, id, day] = interaction.customId.split(':');
  const say = (text, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(text) : embeds.error(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const client = interaction.client;
  try {
    const p = await db.MeetPoll.findByPk(Number(id));
    if (!p || p.guildId !== interaction.guild?.id) fail('Этого подбора уже нет.');
    if (act === 'open') { if (p.status !== 'open') fail('Подбор уже закрыт.'); return interaction.reply({ ...(await picker(p, interaction.user.id)), flags: MessageFlags.Ephemeral }); }
    if (act === 'day') return interaction.update(await picker(p, interaction.user.id, interaction.values?.[0]));
    if (act === 'pick') {
      await withLock(`meet:${p.id}:${interaction.user.id}`, () => setDay(p, interaction.user.id, day, interaction.values || []));
      await refresh(client, p);
      return interaction.update(await picker(p, interaction.user.id, day));
    }
    if (!mayDecide(interaction.member, p)) fail('Это может только автор подбора или участник с «Управлять событиями».');
    if (act === 'choose') {
      if (p.status !== 'open') fail('Подбор уже закрыт.');
      const { best, voters } = await tally(p);
      if (!best.length) fail('Пока никто не отметил время.');
      const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${PREFIX}final:${p.id}`).setPlaceholder('Какое время выбрать')
        .addOptions(best.slice(0, 25).map((r) => { const w = wallClock(r.t, p.zone); return { label: `${WD[w.wd]} ${pad(w.d)}.${pad(w.m)} ${pad(w.h)}:${pad(w.mi)} — ${r.users.length} из ${voters}`, value: String(r.i) }; })));
      return interaction.reply({ content: `Варианты по поясу сервера (${p.zone}), лучшие первыми.`, components: [row], flags: MessageFlags.Ephemeral });
    }
    const text = await withLock(`meet:${p.id}`, async () => {
      await p.reload();
      if (act === 'final') return choose(client, p, Number(interaction.values?.[0]), interaction.user.id);
      if (act === 'close') return close(client, p);
      fail('Неизвестная кнопка.');
    });
    return say(text, true);
  } catch (err) {
    if (err instanceof MeetError) return say(err.message);
    throw err;
  }
}

// ---------------------------------------------------------------- time
/** Reminders 15 minutes before a chosen time; polls whose times all passed are closed. */
async function tick(client, now = Date.now()) {
  const due = await db.MeetPoll.findAll({ where: { status: 'chosen', remindedAt: null, chosen: { [Op.lte]: now + REMIND_MS, [Op.gt]: now - 3600000 } }, limit: 50 });
  for (const p of due) {
    p.remindedAt = new Date(now); await p.save();
    const users = (await tally(p)).best.find((r) => r.t === Number(p.chosen))?.users || [];
    const ch = await channelOf(client, p);
    await ch?.send?.({ content: `Напоминание: **${p.title}** — ${ts(p.chosen, 'R')}. ${users.map((u) => `<@${u}>`).join(' ')}`.slice(0, 2000), allowedMentions: { users: users.slice(0, 90) } }).catch(() => {});
  }
  const open = await db.MeetPoll.findAll({ where: { status: 'open' }, limit: 200 });
  for (const p of open) {
    const slots = parse(p.slots);
    if (slots.length && Math.max(...slots) < now) { p.status = 'closed'; p.endedAt = new Date(now); await p.save(); await refresh(client, p, true); }
  }
}

async function prune(now = Date.now()) {
  const old = await db.MeetPoll.findAll({ where: { status: { [Op.in]: ['chosen', 'closed'] }, endedAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } }, attributes: ['id'], limit: 500 });
  if (!old.length) return 0;
  const ids = old.map((p) => p.id);
  await db.MeetVote.destroy({ where: { pollId: { [Op.in]: ids } } });
  return db.MeetPoll.destroy({ where: { id: { [Op.in]: ids } } });
}

/** Closes a poll from the web panel. */
async function closeFromPanel(client, guildId, id) {
  return withLock(`meet:${id}`, async () => {
    const p = await db.MeetPoll.findOne({ where: { guildId, id: Number(id) } });
    if (!p || p.status !== 'open') return false;
    await close(client || { channels: { cache: new Map() } }, p);
    return true;
  });
}

let timer = null;
function start(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  let lastPrune = 0;
  const run = oneAtATime(async () => {
    await tick(client);
    if (Date.now() - lastPrune > 6 * 3600 * 1000) { lastPrune = Date.now(); await prune(); await require('./forumBoard').prune(client); await require('./kudos').prune(); await require('./inboundHooks').prune(); await require('./apiKeys').sweep(); await require('./outboundHooks').prune(); }
  }, (err) => logger.warn(`meet: ${err.message}`));
  clearInterval(timer);
  timer = setInterval(run, 60_000);
  timer.unref?.();
  registerStopHook('meet', () => { clearInterval(timer); timer = null; });
}

module.exports = { start, PREFIX, MeetError, layout, parseDay, daysOf, tally, card, refresh, create, picker, setDay, choose, close, closeFromPanel, isMeetComponent, handleComponent, tick, prune, KEEP_DAYS, MAX_PER_DAY };
