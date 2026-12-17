// Thanks for useful messages: «Отметить пользу» in a message's menu → a private choice of what was useful («Чёткое
// объяснение», «Помощь с проблемой», «Полезный ресурс»). Against farming: not to oneself or a bot, the giver must be on
// the server for a while, one thanks from the same person to the same person per period, a daily limit per giver, one
// thanks per giver and message. The usefulness rating fades: a thanks weighs 1 now, ½ after the half-life, ¼ after two.
// The kinds of thanks are the member's confirmed skills in the passport (bot/modules/passport.js).
const { ActionRowBuilder, MessageFlags, StringSelectMenuBuilder } = require('discord.js');
const { Op, QueryTypes } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const mc = require('../utils/moduleConfig');
const logger = require('../utils/logger');

const PREFIX = 'kudo:'; // kudo:<messageId>:<toId>
const CATEGORIES = [
  { key: 'clear', name: 'Чёткое объяснение', skill: 'объясняет' },
  { key: 'fix', name: 'Помощь с проблемой', skill: 'решает проблемы' },
  { key: 'resource', name: 'Полезный ресурс', skill: 'делится ресурсами' },
  // not in the menu: written by the task board when an author accepts the work (bot/modules/bounties.js)
  { key: 'task', name: 'Выполненная задача', skill: 'выполняет задачи', menu: false }
];
const BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));
const KEEP_DAYS = 365;
const DAY = 86400000;

class KudosError extends Error {}
const fail = (t) => { throw new KudosError(t); };
const cfgOf = async (guildId) => mc.read(await require('./leveling').getOrCreateSettings(guildId), 'kudos');

/** The checks before a thanks. Returns nothing or throws a KudosError with the reason. */
async function check(guildId, giver, author, cfg, { messageId = null, now = Date.now() } = {}) {
  if (!cfg.enabled) fail('Благодарности на этом сервере выключены.');
  if (!author || author.bot) fail('Благодарить можно только участников, не ботов.');
  if (author.id === giver.id) fail('Себя отметить нельзя.');
  const joined = giver.joinedTimestamp || (giver.joinedAt ? new Date(giver.joinedAt).getTime() : null);
  if (cfg.minDays > 0 && (!joined || now - joined < cfg.minDays * DAY)) fail(`Благодарить можно через ${cfg.minDays} дн. после входа на сервер.`);
  if (messageId && await db.Kudos.findOne({ where: { messageId, fromId: giver.id }, attributes: ['id'] })) fail('Вы уже отметили это сообщение.');
  const pair = await db.Kudos.findOne({ where: { guildId, fromId: giver.id, toId: author.id, createdAt: { [Op.gt]: new Date(now - cfg.pairHours * 3600000) } }, attributes: ['createdAt'], order: [['createdAt', 'DESC']] });
  if (pair) fail(`Этого участника вы уже благодарили недавно. Снова можно <t:${Math.ceil((new Date(pair.createdAt).getTime() + cfg.pairHours * 3600000) / 1000)}:R>.`);
  const today = await db.Kudos.count({ where: { guildId, fromId: giver.id, createdAt: { [Op.gt]: new Date(now - DAY) } } });
  if (today >= cfg.perDay) fail(`За сутки можно поблагодарить ${cfg.perDay} раз — лимит исчерпан.`);
}

/** «Отметить пользу»: the private choice of the kind. */
async function open(interaction) {
  const say = (t) => interaction.reply({ embeds: [embeds.error(t)], flags: MessageFlags.Ephemeral });
  const message = interaction.targetMessage;
  try {
    const cfg = await cfgOf(interaction.guild.id);
    await check(interaction.guild.id, interaction.member || interaction.user, message.author, cfg, { messageId: message.id });
  } catch (err) {
    if (err instanceof KudosError) return say(err.message);
    throw err;
  }
  const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${PREFIX}${message.id}:${message.author.id}`).setPlaceholder('Чем полезно сообщение')
    .addOptions(CATEGORIES.filter((c) => c.menu !== false).map((c) => ({ label: c.name, value: c.key }))));
  return interaction.reply({ content: `Чем полезно сообщение <@${message.author.id}>?`, components: [row], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

/** Saves a thanks (after the checks). Returns the row. */
async function give(guildId, giver, author, { messageId, channelId = null, category, now = Date.now() }) {
  if (!BY_KEY.has(category) || BY_KEY.get(category).menu === false) fail('Такого вида благодарности нет.');
  const cfg = await cfgOf(guildId);
  await check(guildId, giver, author, cfg, { messageId, now });
  const row = await db.Kudos.create({ guildId, fromId: giver.id, toId: author.id, messageId, channelId, category, createdAt: new Date(now) })
    .catch((err) => { if (err.name === 'SequelizeUniqueConstraintError') fail('Вы уже отметили это сообщение.'); throw err; });
  require('../utils/domainEvents').emit('kudos.given', { guildId, userId: author.id, fromId: giver.id, category, messageId });
  await require('./quests').progress(guildId, author.id, 'kudos', 1).catch((err) => logger.warn(`Kudos quest: ${err.message}`));
  return row;
}

const isKudosComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, messageId, toId] = interaction.customId.split(':');
  const category = String(interaction.values?.[0] || '');
  try {
    const author = await interaction.client.users?.fetch?.(toId).catch(() => null) || { id: toId, bot: false };
    await give(interaction.guild.id, interaction.member || interaction.user, author, { messageId, channelId: interaction.channelId || null, category });
    const cfg = await cfgOf(interaction.guild.id);
    if (cfg.announce) {
      const msg = await interaction.channel?.messages?.fetch?.(messageId).catch(() => null);
      await msg?.reply?.({ content: `<@${interaction.user.id}> отметил(а) пользу сообщения: **${BY_KEY.get(category).name}**.`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    }
    return interaction.update({ content: `Спасибо! <@${toId}> получил(а) благодарность: «${BY_KEY.get(category).name}».`, components: [], allowedMentions: { parse: [] } });
  } catch (err) {
    if (err instanceof KudosError) return interaction.update({ content: err.message, components: [], allowedMentions: { parse: [] } });
    throw err;
  }
}

/**
 * A member's thanks: { total, rating (faded, one decimal), skills: [{ key, name, skill, count }] best first }.
 * Counted over the rows kept (a year).
 */
async function summary(guildId, userId, { now = Date.now(), halfLifeDays = null } = {}) {
  const half = halfLifeDays || (await cfgOf(guildId)).halfLifeDays;
  const rows = await db.Kudos.findAll({ where: { guildId, toId: userId }, attributes: ['category', 'createdAt'], raw: true });
  let rating = 0; const by = {};
  for (const r of rows) {
    const age = Math.max(0, now - new Date(r.createdAt).getTime()) / DAY;
    rating += Math.pow(0.5, age / half);
    by[r.category] = (by[r.category] || 0) + 1;
  }
  const skills = CATEGORIES.filter((c) => by[c.key]).map((c) => ({ ...c, count: by[c.key] })).sort((a, b) => b.count - a.count);
  return { total: rows.length, rating: Math.round(rating * 10) / 10, skills };
}

/** The most useful members by the faded rating: [{ userId, total, rating }]. */
async function top(guildId, { limit = 10, now = Date.now(), halfLifeDays = null } = {}) {
  const half = halfLifeDays || (await cfgOf(guildId)).halfLifeDays;
  const rows = await db.sequelize.query('SELECT toId, createdAt FROM kudos WHERE guildId = ?', { replacements: [guildId], type: QueryTypes.SELECT });
  const by = new Map();
  for (const r of rows) {
    const x = by.get(r.toId) || { userId: r.toId, total: 0, rating: 0 };
    x.total++; x.rating += Math.pow(0.5, Math.max(0, now - new Date(r.createdAt).getTime()) / DAY / half);
    by.set(r.toId, x);
  }
  return [...by.values()].map((x) => ({ ...x, rating: Math.round(x.rating * 10) / 10 })).sort((a, b) => b.rating - a.rating || b.total - a.total).slice(0, limit);
}

/** /kudos top and /kudos user. */
async function command(interaction, sub, user = null) {
  const guildId = interaction.guild.id;
  const cfg = await cfgOf(guildId);
  if (!cfg.enabled) return interaction.reply({ embeds: [embeds.error('Благодарности на этом сервере выключены.')], flags: MessageFlags.Ephemeral });
  const fmt = (n) => String(n).replace('.', ',');
  if (sub === 'top') {
    const list = await top(guildId);
    const e = embeds.baseEmbed().setTitle('Самые полезные участники')
      .setDescription(list.length ? list.map((x, i) => `**${i + 1}.** <@${x.userId}> — польза ${fmt(x.rating)} · благодарностей: ${x.total}`).join('\n') : 'Пока никого не благодарили. Откройте меню сообщения → «Приложения» → «Отметить пользу».')
      .setFooter({ text: `Свежие благодарности весят больше: через ${cfg.halfLifeDays} дн. — вдвое меньше` });
    return interaction.reply({ embeds: [e], allowedMentions: { parse: [] } });
  }
  const target = user || interaction.user;
  const s = await summary(guildId, target.id, { halfLifeDays: cfg.halfLifeDays });
  const e = embeds.baseEmbed().setTitle(`Польза: ${target.globalName || target.username}`)
    .setDescription(s.total ? [`**Рейтинг пользы:** ${fmt(s.rating)} · **благодарностей:** ${s.total}`, '', ...s.skills.map((k) => `• ${k.name} — ${k.count}`)].join('\n') : 'Благодарностей пока нет.');
  return interaction.reply({ embeds: [e], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

async function remove(guildId, id) {
  return db.Kudos.destroy({ where: { guildId, id: Number(id) } });
}

async function prune(now = Date.now()) {
  return db.Kudos.destroy({ where: { createdAt: { [Op.lt]: new Date(now - KEEP_DAYS * DAY) } } });
}

module.exports = { PREFIX, CATEGORIES, KudosError, KEEP_DAYS, check, open, give, isKudosComponent, handleComponent, summary, top, command, remove, prune };
