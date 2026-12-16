// Gathering a group (/lfg): a card with slots by role, a waitlist and a check-in before the start.
//   - A slot has a name and a number of places («Танк: 1, Лекарь: 1, Урон: 3»; a bare number — that many «Участник»).
//     Whoever comes when the slot is full goes onto its waitlist, in the order they came.
//   - Someone in the group leaves — the first one waiting for the same slot takes the place and gets a DM.
//   - checkinMinutes before the start the check-in begins: the bot mentions the group, everyone presses «Я готов». At the
//     start, whoever did not confirm gives the place to a confirmed member of the waitlist of the same slot, if there is
//     one; then the group is announced.
//   - The card is edited at most once in 10 s (bot/utils/liveEdit.js, DEC-11 COL-04); after a restart it is redrawn.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const live = require('../utils/liveEdit');
const { withLock } = require('../utils/lock');
const mc = require('../utils/moduleConfig');
const { getOrCreateSettings } = require('./leveling');

const P = PermissionFlagsBits;
const PREFIX = 'lfg:'; // lfg:<j|l|r|x>:<groupId>[:<slot index>]
const MAX_KINDS = 5;
const MAX_TOTAL = 40;
const KEEP_DAYS = 7;
const config = (settings) => mc.read(settings, 'coord');
const parse = (t) => { try { return JSON.parse(t || '[]') || []; } catch { return []; } };

class LfgError extends Error {}
const fail = (text) => { throw new LfgError(text); };

/** «Танк: 1, Лекарь: 1, Урон: 3» or «5» → [{ name, count }]; throws LfgError with what is wrong. */
function parseSlots(text) {
  const raw = String(text || '').trim();
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    if (n < 1 || n > MAX_TOTAL) fail(`Мест может быть от 1 до ${MAX_TOTAL}.`);
    return [{ name: 'Участник', count: n }];
  }
  const parts = raw.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) fail('Укажите места: например «Танк: 1, Лекарь: 1, Урон: 3» или просто число.');
  if (parts.length > MAX_KINDS) fail(`Видов мест может быть не больше ${MAX_KINDS}.`);
  const slots = parts.map((p) => {
    let name; let count; let mm;
    if ((mm = p.match(/^(.+?)\s*[:×*=]\s*(\d+)$/))) { name = mm[1]; count = Number(mm[2]); }
    else if ((mm = p.match(/^(\d+)\s+(.+)$/))) { count = Number(mm[1]); name = mm[2]; }
    else { name = p; count = 1; }
    name = name.replace(/[`*_~|<>@#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) fail('У места должно быть название.');
    if (!(count >= 1 && count <= MAX_TOTAL)) fail(`Мест «${name}» может быть от 1 до ${MAX_TOTAL}.`);
    return { name, count };
  });
  const names = new Set(slots.map((s) => s.name.toLowerCase()));
  if (names.size !== slots.length) fail('Названия мест не должны повторяться.');
  if (slots.reduce((a, s) => a + s.count, 0) > MAX_TOTAL) fail(`Всего мест может быть не больше ${MAX_TOTAL}.`);
  return slots;
}

const mayCreate = (member, cfg) => Boolean(member && (member.permissions?.has?.(P.ManageGuild) || !cfg.lfgCreatorRoles.length || cfg.lfgCreatorRoles.some((r) => member.roles?.cache?.has?.(r))));
const mayCancel = (member, group) => Boolean(member && (member.id === group.ownerId || member.permissions?.has?.(P.ManageMessages)));

// ---------------------------------------------------------------- the card
async function membersOf(group) { return db.LfgMember.findAll({ where: { groupId: group.id }, order: [['joinedAt', 'ASC'], ['id', 'ASC']] }); }

function card(group, members) {
  const slots = parse(group.slots);
  const ts = Math.floor(new Date(group.startsAt).getTime() / 1000);
  const state = { open: 'Идёт набор', checkin: 'Перекличка: нажмите «Я готов»', started: 'Группа собрана', cancelled: 'Сбор отменён' }[group.status];
  const e = new EmbedBuilder().setColor(group.status === 'cancelled' ? 0x5c5f66 : group.status === 'started' ? 0x3ba55d : 0x9a93ff)
    .setTitle(group.title).setDescription(`Старт <t:${ts}:F> (<t:${ts}:R>) · собирает <@${group.ownerId}>\n**${state}**`).setFooter({ text: `Сбор №${group.id}` });
  const mark = (m) => `<@${m.userId}>${group.status === 'checkin' || group.status === 'started' ? (m.ready ? ' ✓' : '') : ''}`;
  for (const s of slots) {
    const main = members.filter((m) => m.slot === s.name && m.state === 'main');
    const wait = members.filter((m) => m.slot === s.name && m.state === 'wait');
    let value = main.length ? main.map(mark).join(', ') : '—';
    if (wait.length) value += `\nРезерв: ${wait.slice(0, 10).map(mark).join(', ')}${wait.length > 10 ? ` и ещё ${wait.length - 10}` : ''}`;
    e.addFields({ name: `${s.name} (${main.length}/${s.count})`, value: value.slice(0, 1024) });
  }
  const done = group.status === 'started' || group.status === 'cancelled';
  if (done) return { embeds: [e], components: [], allowedMentions: { parse: [] } };
  const roles = new ActionRowBuilder().addComponents(slots.map((s, i) => new ButtonBuilder().setCustomId(`${PREFIX}j:${group.id}:${i}`).setLabel(s.name.slice(0, 80)).setStyle(ButtonStyle.Primary)));
  const tools = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}r:${group.id}`).setLabel('Я готов').setStyle(ButtonStyle.Success).setDisabled(group.status !== 'checkin'),
    new ButtonBuilder().setCustomId(`${PREFIX}l:${group.id}`).setLabel('Выйти').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${PREFIX}x:${group.id}`).setLabel('Отменить сбор').setStyle(ButtonStyle.Danger)
  );
  return { embeds: [e], components: [roles, tools], allowedMentions: { parse: [] } };
}

async function messageOf(client, group) {
  const ch = client.channels?.cache?.get(group.channelId) || (await client.channels?.fetch?.(group.channelId).catch(() => null));
  return ch?.messages && group.messageId ? ch.messages.fetch(group.messageId).catch(() => null) : null;
}
/** Redraws the card: within the 10-second window, or now for a final state. */
function refresh(client, group, final = false) {
  const key = `lfg:${group.id}`;
  const edit = async () => {
    const g = await db.LfgGroup.findByPk(group.id);
    if (!g) return;
    const msg = await messageOf(client, g);
    if (!msg) throw Object.assign(new Error('the card is gone'), { code: 10008 });
    await msg.edit(card(g, await membersOf(g)));
  };
  if (final) return live.now(key, edit).catch(() => {});
  live.schedule(key, edit, { guildId: group.guildId, kind: 'lfg', ref: group.id, channelId: group.channelId, messageId: group.messageId });
  return Promise.resolve();
}

// ---------------------------------------------------------------- create
async function create(interaction, { title, slots, minutes }) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const cfg = config(await getOrCreateSettings(guild.id));
  if (!cfg.lfgEnabled) return say('Сбор групп на этом сервере выключен.');
  if (!mayCreate(interaction.member, cfg)) return say('Собирать группы могут только участники с выбранными ролями.');
  let parsed;
  try { parsed = parseSlots(slots); } catch (err) { if (err instanceof LfgError) return say(err.message); throw err; }
  const name = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (name.length < 2) return say('Название слишком короткое.');
  const mins = Math.max(5, Math.min(10080, Number(minutes) || 0));
  const channel = interaction.channel;
  if (!channel?.send) return say('В этот канал бот не может написать.');
  return withLock(`lfgcreate:${guild.id}`, async () => {
    const open = { guildId: guild.id, status: { [Op.in]: ['open', 'checkin'] } };
    if ((await db.LfgGroup.count({ where: open })) >= cfg.lfgMaxOpen) return say(`На сервере уже идёт ${cfg.lfgMaxOpen} сборов — дождитесь, пока какой-то закончится.`);
    if ((await db.LfgGroup.count({ where: { ...open, ownerId: interaction.user.id } })) >= cfg.lfgPerUser) return say(`У вас уже ${cfg.lfgPerUser} идущих сбора — это предел на сервере.`);
    const group = await db.LfgGroup.create({ guildId: guild.id, channelId: channel.id, ownerId: interaction.user.id, title: name, slots: JSON.stringify(parsed), startsAt: new Date(Date.now() + mins * 60000) });
    const msg = await channel.send(card(group, [])).catch((err) => { logger.warn(`LFG card in ${guild.id}: ${err.message}`); return null; });
    if (!msg) { await group.destroy(); return say('Не удалось отправить карточку: проверьте права бота в этом канале.'); }
    group.messageId = msg.id;
    await group.save();
    return say(`Сбор начат. Если вы тоже идёте — нажмите кнопку своего места на карточке.${cfg.lfgCheckinMinutes ? ` Перекличка начнётся за ${cfg.lfgCheckinMinutes} мин до старта.` : ''}`, true);
  });
}

// ---------------------------------------------------------------- joining, leaving, ready
async function promote(client, group, slot) {
  const slots = parse(group.slots);
  const s = slots.find((x) => x.name === slot);
  if (!s) return null;
  const main = await db.LfgMember.count({ where: { groupId: group.id, slot, state: 'main' } });
  if (main >= s.count) return null;
  const next = await db.LfgMember.findOne({ where: { groupId: group.id, slot, state: 'wait' }, order: [['joinedAt', 'ASC'], ['id', 'ASC']] });
  if (!next) return null;
  next.state = 'main';
  await next.save();
  const user = await client.users?.fetch?.(next.userId).catch(() => null);
  await user?.send?.({ content: `Освободилось место — вы в группе «${group.title}» (${slot}). Старт <t:${Math.floor(new Date(group.startsAt).getTime() / 1000)}:R>.`, allowedMentions: { parse: [] } }).catch(() => {});
  require('../utils/domainEvents').emit('lfg.promoted', { guildId: group.guildId, userId: next.userId, groupId: group.id, title: group.title, slot });
  return next;
}

async function join(client, group, userId, index) {
  const slots = parse(group.slots);
  const s = slots[index];
  if (!s) fail('Такого места нет.');
  if (!['open', 'checkin'].includes(group.status)) fail('Сбор уже закончен.');
  const mine = await db.LfgMember.findOne({ where: { groupId: group.id, userId } });
  if (mine && mine.slot === s.name) fail(mine.state === 'main' ? `Вы уже в группе: ${s.name}.` : `Вы уже в резерве: ${s.name}.`);
  const total = await db.LfgMember.count({ where: { groupId: group.id } });
  if (!mine && total >= MAX_TOTAL * 3) fail('Резерв переполнен.');
  let freed = null;
  if (mine) { freed = mine.state === 'main' ? mine.slot : null; await mine.destroy(); }
  const main = await db.LfgMember.count({ where: { groupId: group.id, slot: s.name, state: 'main' } });
  const state = main < s.count ? 'main' : 'wait';
  await db.LfgMember.create({ groupId: group.id, userId, slot: s.name, state, ready: false, joinedAt: new Date() });
  if (freed) await promote(client, group, freed);
  return state === 'main' ? `Вы в группе: ${s.name}.` : `Мест «${s.name}» нет — вы в резерве. Если место освободится, бот напишет вам.`;
}

async function leave(client, group, userId) {
  const mine = await db.LfgMember.findOne({ where: { groupId: group.id, userId } });
  if (!mine) fail('Вас нет в этом сборе.');
  const wasMain = mine.state === 'main';
  await mine.destroy();
  if (wasMain && ['open', 'checkin'].includes(group.status)) await promote(client, group, mine.slot);
  return 'Вы вышли из сбора.';
}

async function ready(group, userId) {
  if (group.status !== 'checkin') fail('Перекличка ещё не началась.');
  const mine = await db.LfgMember.findOne({ where: { groupId: group.id, userId } });
  if (!mine) fail('Вас нет в этом сборе.');
  if (mine.ready) fail('Вы уже отметились.');
  mine.ready = true;
  await mine.save();
  return mine.state === 'main' ? 'Отмечено: вы готовы.' : 'Отмечено. Вы в резерве: если кто-то из группы не отметится, его место займёт готовый из резерва.';
}

async function cancel(client, group, by) {
  if (!['open', 'checkin'].includes(group.status)) fail('Сбор уже закончен.');
  group.status = 'cancelled'; group.endedAt = new Date();
  await group.save();
  const ch = client.channels?.cache?.get(group.channelId);
  await ch?.send?.({ content: `Сбор «${group.title}» отменён (<@${by}>).`, allowedMentions: { parse: [] } }).catch(() => {});
  return 'Сбор отменён.';
}

const isLfgComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, act, id, idx] = interaction.customId.split(':');
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral });
  const client = interaction.client;
  try {
    const text = await withLock(`lfg:${id}`, async () => {
      const group = await db.LfgGroup.findByPk(Number(id));
      if (!group || group.guildId !== interaction.guild?.id) fail('Этого сбора уже нет.');
      let t;
      if (act === 'j') t = await join(client, group, interaction.user.id, Number(idx));
      else if (act === 'l') t = await leave(client, group, interaction.user.id);
      else if (act === 'r') t = await ready(group, interaction.user.id);
      else if (act === 'x') { if (!mayCancel(interaction.member, group)) fail('Отменить сбор может тот, кто его начал, или модератор.'); t = await cancel(client, group, interaction.user.id); }
      else fail('Неизвестная кнопка.');
      await refresh(client, group, act === 'x');
      return t;
    });
    return say(text, true);
  } catch (err) {
    if (err instanceof LfgError) return say(err.message);
    throw err;
  }
}

// ---------------------------------------------------------------- the check-in and the start
async function beginCheckin(client, group) {
  group.status = 'checkin';
  await group.save();
  const main = await db.LfgMember.findAll({ where: { groupId: group.id, state: 'main' } });
  const ch = client.channels?.cache?.get(group.channelId);
  if (ch?.send && main.length) {
    await ch.send({ content: `Перекличка «${group.title}»: ${main.map((m) => `<@${m.userId}>`).join(' ')} — нажмите «Я готов» на карточке до <t:${Math.floor(new Date(group.startsAt).getTime() / 1000)}:t>. Кто не отметится, может уступить место резерву.`, allowedMentions: { users: main.map((m) => m.userId) } }).catch(() => {});
  }
  await refresh(client, group);
}

/** At the start: confirmed members of the waitlist take the places of the unconfirmed, then the group is announced. */
async function begin(client, group, checked) {
  const swaps = [];
  if (checked) {
    for (const s of parse(group.slots)) {
      const main = await db.LfgMember.findAll({ where: { groupId: group.id, slot: s.name, state: 'main', ready: false }, order: [['joinedAt', 'DESC']] });
      const readyWait = await db.LfgMember.findAll({ where: { groupId: group.id, slot: s.name, state: 'wait', ready: true }, order: [['joinedAt', 'ASC'], ['id', 'ASC']] });
      for (const out of main) {
        const inn = readyWait.shift();
        if (!inn) break;
        out.state = 'wait'; out.joinedAt = new Date(); await out.save();
        inn.state = 'main'; await inn.save();
        swaps.push([out.userId, inn.userId]);
      }
    }
  }
  group.status = 'started'; group.endedAt = new Date();
  await group.save();
  const main = await db.LfgMember.findAll({ where: { groupId: group.id, state: 'main' } });
  const ch = client.channels?.cache?.get(group.channelId);
  if (ch?.send) {
    const lines = [`Группа «${group.title}» собрана: ${main.length ? main.map((m) => `<@${m.userId}>`).join(' ') : 'никто не записался'}.`];
    if (swaps.length) lines.push(`Не отметились и уступили место резерву: ${swaps.map(([o]) => `<@${o}>`).join(', ')}.`);
    await ch.send({ content: lines.join('\n'), allowedMentions: { users: main.map((m) => m.userId) } }).catch(() => {});
  }
  require('../utils/domainEvents').emit('lfg.started', { guildId: group.guildId, groupId: group.id, title: group.title, count: main.length });
  await refresh(client, group, true);
  return swaps;
}

async function tick(client, now = Date.now()) {
  const groups = await db.LfgGroup.findAll({ where: { status: { [Op.in]: ['open', 'checkin'] }, startsAt: { [Op.lte]: new Date(now + 60 * 60000) } }, limit: 100 });
  const cfgs = new Map();
  for (const g of groups) {
    if (!client.guilds?.cache?.has?.(g.guildId)) continue;
    if (!cfgs.has(g.guildId)) cfgs.set(g.guildId, config(await getOrCreateSettings(g.guildId)));
    const cfg = cfgs.get(g.guildId);
    await withLock(`lfg:${g.id}`, async () => {
      await g.reload();
      const start = new Date(g.startsAt).getTime();
      if (!['open', 'checkin'].includes(g.status)) return;
      if (start <= now) await begin(client, g, g.status === 'checkin');
      else if (g.status === 'open' && cfg.lfgCheckinMinutes && start - cfg.lfgCheckinMinutes * 60000 <= now) await beginCheckin(client, g);
    }).catch((err) => logger.warn(`LFG ${g.id}: ${err.message}`));
  }
}

async function prune(now = Date.now()) {
  const old = await db.LfgGroup.findAll({ where: { status: { [Op.in]: ['started', 'cancelled'] }, endedAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } }, attributes: ['id'], limit: 500 });
  if (!old.length) return 0;
  const ids = old.map((g) => g.id);
  await db.LfgMember.destroy({ where: { groupId: { [Op.in]: ids } } });
  return db.LfgGroup.destroy({ where: { id: { [Op.in]: ids } } });
}

/** Ends a group from the web panel (cancels it), the card is closed when the bot is online. */
async function cancelFromPanel(client, guildId, id, by) {
  return withLock(`lfg:${id}`, async () => {
    const g = await db.LfgGroup.findOne({ where: { guildId, id: Number(id) } });
    if (!g || !['open', 'checkin'].includes(g.status)) return false;
    await cancel(client || { channels: { cache: new Map() } }, g, by);
    if (client) await refresh(client, g, true);
    return true;
  });
}

// ---------------------------------------------------------------- start
let timer = null;
function start(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  let lastPrune = 0;
  const run = oneAtATime(async () => {
    await tick(client);
    if (Date.now() - lastPrune > 6 * 3600 * 1000) { lastPrune = Date.now(); await prune(); }
  }, (err) => logger.warn(`lfg: ${err.message}`));
  clearInterval(timer);
  timer = setInterval(run, 30_000);
  timer.unref?.();
  registerStopHook('lfg', () => { clearInterval(timer); timer = null; });
}

module.exports = { start, PREFIX, LfgError, config, parseSlots, mayCreate, card, refresh, create, join, leave, ready, cancel, promote, isLfgComponent, handleComponent, beginCheckin, begin, tick, prune, cancelFromPanel, membersOf, KEEP_DAYS };
