const express = require('express');
const plans = require('../../../bot/modules/giveawayPlans');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getGuildRoles, getUsers } = require('../../discordApi');
const { Giveaway } = require('../../../db');
const { clampInt, saved, getSettings } = require('../../utils/common');
const { getClient } = require('../../botBridge');
const { isEnabled } = require('../../../bot/utils/features');
const { MAX_AMOUNT, MAX_WINNERS } = require('../../../bot/utils/giveawaySetup');
const { publishGiveaway, finishGiveaway, parseWinners, rewardText, entryCounts, messageLink, giveawayEmbed, MAX_ACTIVE, nonOrphaned } = require('../../../bot/modules/giveaways');
const logger = require('../../../bot/utils/logger');

const router = express.Router();
const canPublish = (req) => Boolean(req.guildAccess?.manageable || req.guildAccess?.owner);
const { postableType } = plans;

async function show(req, res, { form = null, message = '', preview = null } = {}) {
  const { guildId } = req.params;
  const botOnline = Boolean(getClient());
  const canCreate = botOnline && canPublish(req);
  const [guild, settings, channels, live, history, roles, drafts] = await Promise.all([
    getGuild(guildId), getSettings(guildId), getGuildChannels(guildId),
    Giveaway.findAll({ where: { ...nonOrphaned, guildId, ended: false }, order: [['endsAt', 'ASC']], limit: 30 }),
    Giveaway.findAll({ where: { guildId, ended: true }, order: [['updatedAt', 'DESC']], limit: 30 }),
    canPublish(req) ? getGuildRoles(guildId) : [], canPublish(req) ? plans.list(guildId) : []
  ]);
  const list = [...live, ...history];
  const winners = new Map(list.map((g) => [g.id, parseWinners(g)]));
  const [counts, users] = await Promise.all([
    entryCounts(list), getUsers([...new Set([...list.map((g) => g.hostId), ...[...winners.values()].flat()])])
  ]);
  const rowsOf = (rows) => rows.map((g) => ({
    g, entries: counts.get(g.id) || 0, winners: winners.get(g.id), reward: rewardText(g, settings), url: messageLink(g)
  }));
  const selected = drafts.find((row) => row.key === req.query.draft && ['draft', 'failed'].includes(row.value.state));
  const copy = list.find((g) => g.id === Number(req.query.copy));
  if (!form) form = selected ? { ...selected.value.form, planId: selected.key } : copy ? {
    channelId: copy.channelId, prize: copy.prize, duration: copy.createdAt < copy.endsAt
      ? Math.max(10, Math.min(60 * 86400, Math.round((copy.endsAt - copy.createdAt) / 1000))) + 's' : '1h',
    winners: String(copy.winnersCount), requiredRoleId: copy.requiredRoleId,
    reward: copy.rewardSource === 'treasury' ? '' : copy.rewardType, amount: copy.rewardAmount, rewardRoleId: copy.rewardRoleId,
    rewardTime: copy.rewardSeconds ? copy.rewardSeconds + 's' : ''
  } : {};
  res.render('dashboard/giveaways', {
    guild, settings, channels, users, active: 'giveaways', botOnline, canCreate, canDraft: canPublish(req), drafts, preview,
    enabled: isEnabled(settings, 'giveaways'), form, message: message || (!selected && copy?.rewardSource === 'treasury' ? 'Выберите способ выдачи приза для копии розыгрыша из казны.' : ''),
    publishChannels: channels.filter((channel) => postableType(channel.type)), roles,
    maxAmount: MAX_AMOUNT, maxWinners: MAX_WINNERS,
    groups: [{ title: 'Активные розыгрыши', rows: rowsOf(live) }, { title: 'Завершённые розыгрыши', rows: rowsOf(history) }]
  });
}
router.get('/:guildId/giveaways', ensureGuildAccess, (req, res) => show(req, res));

router.post('/:guildId/giveaways/start', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  if (!canPublish(req)) return res.status(403).render('error', { message: 'Розыгрыши могут проводить только администраторы сервера.' });
  const body = req.body || {};
  const form = plans.readForm(body);
  const planId = typeof body.planId === 'string' ? body.planId : '';
  const publishAt = typeof body.publishAt === 'string' ? body.publishAt.slice(0, 30) : '';
  const fail = (message) => show(req, res.status(400), { form: { ...form, planId, publishAt }, message });
  if (body.action === 'draft') {
    const key = await plans.save(guildId, req.user.id, form, { key: planId });
    return key ? res.redirect(`/dashboard/${guildId}/giveaways?draft=${key}`) : fail('Не удалось сохранить черновик. Проверьте список черновиков.');
  }
  const client = getClient();
  const guild = client?.guilds?.cache?.get(guildId);
  if (!guild) return res.redirect(saved(guildId, 'giveaways', 'nobot'));
  if (!['preview', 'schedule'].includes(body.action) && planId) {
    const result = await plans.publishPlan(client, guildId, planId, Date.now(), req.user.id, form);
    return result.giveaway ? res.redirect(saved(guildId, 'giveaways', 'gwstarted') + '#giveaway-' + result.giveaway.id)
      : fail(result.error || 'Черновик уже опубликован или недоступен.');
  }
  const parsed = await plans.validate(guild, req.user.id, form);
  if (parsed.denied) return res.status(403).render('error', { message: 'Розыгрыши могут проводить только администраторы сервера.' });
  if (parsed.error) return fail(parsed.error);
  if (body.action === 'preview') {
    const { prize, winners, durationMs, reward, roleId } = parsed.options;
    const embed = giveawayEmbed({ prize, winnersCount: winners, endsAt: new Date(Date.now() + durationMs),
      requiredRoleId: roleId, hostId: req.user.id, rewardType: reward?.type, rewardAmount: reward?.amount,
      rewardRoleId: reward?.roleId, rewardSeconds: reward?.seconds }, { settings: parsed.settings }).toJSON();
    return show(req, res, { form: { ...form, planId, publishAt }, preview: { title: embed.title, description: embed.description } });
  }
  if (body.action === 'schedule') {
    const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(publishAt) ? Date.parse(publishAt + 'Z') : NaN;
    const now = Date.now();
    if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 16) !== publishAt || at <= now || at > now + 60 * 86400000) {
      return fail('Укажите время публикации по UTC в пределах следующих 60 дней.');
    }
    const key = await plans.save(guildId, req.user.id, form, { key: planId, at });
    return key ? res.redirect(`/dashboard/${guildId}/giveaways#giveaway-plans`) : fail('Не удалось сохранить черновик. Проверьте список черновиков.');
  }
  try {
    const giveaway = await publishGiveaway(parsed.organizer, parsed.options);
    if (!giveaway) return fail(`Одновременно можно держать не больше ${MAX_ACTIVE} розыгрышей.`);
    return res.redirect(saved(guildId, 'giveaways', 'gwstarted') + '#giveaway-' + giveaway.id);
  } catch (err) {
    logger.warn(`Giveaway publish failed in ${guildId}: ${err.code || err.name}`);
    return fail('Не удалось опубликовать розыгрыш в Discord. Проверьте права бота в канале и повторите.');
  }
});

router.post('/:guildId/giveaways/plans/:key/cancel', ensureGuildAccess, async (req, res) => {
  if (!canPublish(req)) return res.sendStatus(403);
  const { guildId, key } = req.params;
  if (!await plans.cancel(guildId, key)) return res.sendStatus(409);
  return res.redirect(`/dashboard/${guildId}/giveaways#giveaway-plans`);
});

async function act(req, res, kind) {
  const { guildId } = req.params;
  const g = await Giveaway.findOne({ where: { id: clampInt(req.params.id, 1, 2147483647, 0), guildId } });
  if (!g || (g.planKey && !g.messageId) || (kind === 'end' && g.ended) || (kind === 'reroll' && !g.ended)) return res.redirect(saved(guildId, 'giveaways', 'invalid'));
  const client = getClient(); // ending posts in Discord and pays the prize: only the bot can do it
  if (!client) return res.redirect(saved(guildId, 'giveaways', 'nobot'));
  const winners = await finishGiveaway(client, g, { reroll: kind === 'reroll' });
  if (winners === null) return res.redirect(saved(guildId, 'giveaways', 'gwretry'));
  res.redirect(saved(guildId, 'giveaways', kind === 'end' ? 'gwended' : winners?.length ? 'gwreroll' : 'gwnone'));
}
router.post('/:guildId/giveaways/:id/end', ensureGuildAccess, (req, res) => act(req, res, 'end'));
router.post('/:guildId/giveaways/:id/reroll', ensureGuildAccess, (req, res) => act(req, res, 'reroll'));

module.exports = router;
