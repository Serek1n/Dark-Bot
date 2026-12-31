const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuildChannels, getGuild } = require('../../discordApi');
const { Alert, inTransaction } = require('../../../db');
const { publicTarget } = require('../../../bot/modules/alerts/publicSources');
const { snowflake, saved } = require('../../utils/common');

const { channelGuard, noPerm } = require('../../utils/channels');
const router = express.Router();
const history = require('../../../bot/modules/alerts/history');
const records = require('../../../bot/utils/records');
const { rateLimit } = require('../../middleware/rateLimit');
const MAX_ALERTS = 25;
const ALERT_CHANNEL_TYPES = [0, 5];

router.get('/:guildId/alerts', ensureGuildAccess, async (req, res) => {
  const [guild, channels] = await Promise.all([getGuild(req.params.guildId), getGuildChannels(req.params.guildId)]);
  const alerts = await Alert.findAll({ where: { guildId: req.params.guildId } });
  const [recent, statuses] = await Promise.all([history.recent(guild.id), history.statuses(guild.id, alerts)]);
  const subscription = alerts.find(a => String(a.id) === req.query.subscription)?.id;
  const result = ['failed', 'ok'].includes(req.query.result) ? req.query.result : '';
  const deliveries = recent.filter(d => (!subscription || d.alertId === subscription) &&
    (!result || Boolean(d.reason) === (result === 'failed')));
  res.render('dashboard/alerts', { deliveries, statuses, subscription, result, guild, channels, alerts, active: 'alerts' });
});

router.post('/:guildId/alerts', ensureGuildAccess, async (req, res) => {
  const { platform, targetId, channelId, message } = req.body;
  const rawTarget = typeof targetId === 'string' ? targetId.trim() : '';
  const target = platform === 'youtube' && /^UC[\w-]{20,98}$/.test(rawTarget)
    ? rawTarget : publicTarget(platform, rawTarget);
  if (!target || !snowflake(channelId)) {
    const status = platform === 'twitch' && !target ? 'badlogin' : 'invalid';
    return res.redirect(saved(req.params.guildId, 'alerts', status));
  }
  // Only a text or announcement channel of this server.
  const channels = await getGuildChannels(req.params.guildId);
  if (!channels.some((c) => c.id === channelId && ALERT_CHANNEL_TYPES.includes(c.type))) {
    return res.redirect(saved(req.params.guildId, 'alerts', 'badchannel'));
  }
  const alertMiss = (await channelGuard(req.params.guildId)).missing(channelId, 'post');
  if (alertMiss) return res.redirect(noPerm(req.params.guildId, 'alerts', alertMiss));
  const guildId = req.params.guildId;
  const where = { guildId, platform, targetId: target, channelId };
  const savedAlert = await inTransaction(async (transaction) => {
    const row = await Alert.findOne({ where, transaction });
    if (!row && (await Alert.count({ where: { guildId }, transaction })) >= MAX_ALERTS) return false;
    const template = typeof message === 'string' ? message.trim().slice(0, 1000) : '';
    if (row) await row.update({ message: template || null }, { transaction });
    else await Alert.create({ ...where, message: template || null }, { transaction });
    return true;
  });
  res.redirect(saved(guildId, 'alerts', savedAlert ? undefined : 'toomany'));
});

router.post('/:guildId/alerts/delete/:id', ensureGuildAccess, async (req, res) => {
  await Alert.destroy({ where: { id: req.params.id, guildId: req.params.guildId } });
  res.redirect(saved(req.params.guildId, 'alerts', 'deleted'));
});

router.post('/:guildId/alerts/send/:id', ensureGuildAccess, rateLimit({ windowMs: 60000, max: 5 }), async (req, res) => {
  const { guildId, id } = req.params;
  const alert = await Alert.findOne({ where: { guildId, id } });
  if (!alert || !['youtube','github','twitch','reddit','steam'].includes(alert.platform)) return res.sendStatus(404);
  if (!(await require('../../utils/common').getSettings(guildId)).alertsEnabled) return res.status(409).render('error', { message: 'Этот модуль выключен на сервере.' });
  const client = require('../../botBridge').getClient();
  if (!client?.channels?.fetch) return res.sendStatus(503);
  let content = '[Тест] ' + alert.platform + ' · ' + alert.targetId;
  if (req.body.delivery) {
    const entry = typeof req.body.delivery === 'string' && await records.get(guildId, 'alert_delivery', req.body.delivery);
    if (!entry?.content || entry.alertId !== alert.id || entry.channelId !== alert.channelId ||
        entry.target !== alert.targetId || entry.platform !== alert.platform) return res.sendStatus(404);
    content = entry.content;
  }
  const channel = await client.channels.fetch(alert.channelId).catch(() => null);
  await history.deliver(alert, channel, content, req.body.delivery ? 'repeat' : 'test');
  res.redirect('/dashboard/' + guildId + '/alerts?delivery=' + Date.now() + '#deliveries');
});

module.exports = router;
