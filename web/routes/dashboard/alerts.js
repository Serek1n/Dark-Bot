const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuildChannels, getGuild } = require('../../discordApi');
const { Alert, inTransaction } = require('../../../db');
const { publicTarget } = require('../../../bot/modules/alerts/publicSources');
const { snowflake, saved } = require('../../utils/common');

const { channelGuard, noPerm } = require('../../utils/channels');
const router = express.Router();
const MAX_ALERTS = 25;
const ALERT_CHANNEL_TYPES = [0, 5];

router.get('/:guildId/alerts', ensureGuildAccess, async (req, res) => {
  const [guild, channels] = await Promise.all([getGuild(req.params.guildId), getGuildChannels(req.params.guildId)]);
  const alerts = await Alert.findAll({ where: { guildId: req.params.guildId } });
  res.render('dashboard/alerts', { guild, channels, alerts, active: 'alerts' });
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

module.exports = router;
