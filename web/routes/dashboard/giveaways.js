const express = require('express');
const { ChannelType } = require('discord.js');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getGuildRoles, getUsers } = require('../../discordApi');
const { Giveaway } = require('../../../db');
const { clampInt, saved, getSettings, snowflake } = require('../../utils/common');
const { getClient } = require('../../botBridge');
const { isAdmin } = require('../../../bot/utils/permissions');
const { isEnabled } = require('../../../bot/utils/features');
const { channelError, prepare, rewardOf, MAX_AMOUNT, MAX_WINNERS } = require('../../../bot/utils/giveawaySetup');
const { publishGiveaway, finishGiveaway, parseWinners, rewardText, entryCounts, messageLink, MAX_ACTIVE } = require('../../../bot/modules/giveaways');
const logger = require('../../../bot/utils/logger');

const router = express.Router();
const canPublish = (req) => Boolean(req.guildAccess?.manageable || req.guildAccess?.owner);
const postableType = (type) => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(type);
const fields = ['channelId', 'prize', 'duration', 'winners', 'requiredRoleId', 'reward', 'amount', 'rewardRoleId', 'rewardTime'];

async function show(req, res, { form = {}, message = '' } = {}) {
  const { guildId } = req.params;
  const botOnline = Boolean(getClient());
  const canCreate = botOnline && canPublish(req);
  const [guild, settings, channels, live, history, roles] = await Promise.all([
    getGuild(guildId), getSettings(guildId), getGuildChannels(guildId),
    Giveaway.findAll({ where: { guildId, ended: false }, order: [['endsAt', 'ASC']], limit: 30 }),
    Giveaway.findAll({ where: { guildId, ended: true }, order: [['updatedAt', 'DESC']], limit: 30 }),
    canCreate ? getGuildRoles(guildId) : []
  ]);
  const list = [...live, ...history];
  const winners = new Map(list.map((g) => [g.id, parseWinners(g)]));
  const [counts, users] = await Promise.all([
    entryCounts(list), getUsers([...new Set([...list.map((g) => g.hostId), ...[...winners.values()].flat()])])
  ]);
  const rowsOf = (rows) => rows.map((g) => ({
    g, entries: counts.get(g.id) || 0, winners: winners.get(g.id), reward: rewardText(g, settings), url: messageLink(g)
  }));
  res.render('dashboard/giveaways', {
    guild, settings, channels, users, active: 'giveaways', botOnline, canCreate,
    enabled: isEnabled(settings, 'giveaways'), form, message,
    publishChannels: channels.filter((channel) => postableType(channel.type)), roles,
    maxAmount: MAX_AMOUNT, maxWinners: MAX_WINNERS,
    groups: [{ title: 'Активные розыгрыши', rows: rowsOf(live) }, { title: 'Завершённые розыгрыши', rows: rowsOf(history) }]
  });
}
router.get('/:guildId/giveaways', ensureGuildAccess, (req, res) => show(req, res));

router.post('/:guildId/giveaways/start', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  if (!canPublish(req)) return res.status(403).render('error', { message: 'Розыгрыши могут проводить только администраторы сервера.' });
  const form = Object.fromEntries(fields.map((key) => [key, typeof req.body[key] === 'string' ? req.body[key].trim().slice(0, 200) : '']));
  const fail = (message) => show(req, res.status(400), { form, message });
  const guild = getClient()?.guilds?.cache?.get(guildId);
  if (!guild) return res.redirect(saved(guildId, 'giveaways', 'nobot'));
  const [settings, member] = await Promise.all([
    getSettings(guildId), guild.members.fetch({ user: req.user.id, force: true }).catch(() => null)
  ]);
  if (!member || !isAdmin(member)) return res.status(403).render('error', { message: 'Розыгрыши могут проводить только администраторы сервера.' });
  if (!isEnabled(settings, 'giveaways')) return fail('Розыгрыши на этом сервере отключены.');
  const channel = guild.channels.cache.get(snowflake(form.channelId));
  if (!channel || !postableType(channel.type)) return fail('Выберите текстовый канал для розыгрыша.');
  const problem = channelError(channel, member, guild.members.me);
  if (problem) return fail(problem);
  const roleId = snowflake(form.requiredRoleId);
  if (form.requiredRoleId && (!roleId || !guild.roles.cache.has(roleId) || roleId === guildId)) return fail('Выберите существующую роль для участия.');
  const organizer = { guild, member, user: req.user };
  const { reward, error } = form.reward ? rewardOf({
    type: form.reward, amount: Number(form.amount),
    role: guild.roles.cache.get(snowflake(form.rewardRoleId)), time: form.rewardTime
  }, organizer) : { reward: null };
  if (error) return fail(error);
  const parsed = prepare({
    prize: form.prize, duration: form.duration, winners: Number(form.winners || 1), reward, roleId, channel
  }, settings);
  if (parsed.error) return fail(parsed.error);
  try {
    const giveaway = await publishGiveaway(organizer, parsed.options);
    if (!giveaway) return fail(`Одновременно можно держать не больше ${MAX_ACTIVE} розыгрышей.`);
    return res.redirect(saved(guildId, 'giveaways', 'gwstarted') + '#giveaway-' + giveaway.id);
  } catch (err) {
    logger.warn(`Giveaway publish failed in ${guildId}: ${err.code || err.name}`);
    return fail('Не удалось опубликовать розыгрыш в Discord. Проверьте права бота в канале и повторите.');
  }
});

async function act(req, res, kind) {
  const { guildId } = req.params;
  const g = await Giveaway.findOne({ where: { id: clampInt(req.params.id, 1, 2147483647, 0), guildId } });
  if (!g || (kind === 'end' && g.ended) || (kind === 'reroll' && !g.ended)) return res.redirect(saved(guildId, 'giveaways', 'invalid'));
  const client = getClient(); // ending posts in Discord and pays the prize: only the bot can do it
  if (!client) return res.redirect(saved(guildId, 'giveaways', 'nobot'));
  const winners = await finishGiveaway(client, g, { reroll: kind === 'reroll' });
  res.redirect(saved(guildId, 'giveaways', kind === 'end' ? 'gwended' : winners?.length ? 'gwreroll' : 'gwnone'));
}
router.post('/:guildId/giveaways/:id/end', ensureGuildAccess, (req, res) => act(req, res, 'end'));
router.post('/:guildId/giveaways/:id/reroll', ensureGuildAccess, (req, res) => act(req, res, 'reroll'));

module.exports = router;
