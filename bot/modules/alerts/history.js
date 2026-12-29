const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const { GuildRecord, inTransaction } = require('../../../db');
const records = require('../../utils/records');
const logger = require('../../utils/logger');
const expiry = () => new Date(Date.now() + 30 * 86400000);

async function save(alert, changes, delivery) {
  if (!alert.id) return;
  const key = String(alert.id);
  try {
    await inTransaction(async t => {
      const current = await records.get(alert.guildId, 'alert_status', key, t);
      await records.set(alert.guildId, 'alert_status', key, { ...current, ...changes }, expiry(), t);
      if (delivery) await records.set(alert.guildId, 'alert_delivery', randomUUID(), {
        ...delivery, alertId: alert.id, channelId: alert.channelId, platform: alert.platform, target: alert.targetId
      }, expiry(), t);
    });
  } catch (e) { logger.warn('Alert history unavailable', key, e.name); }
}
const checked = (alert, ok) => save(alert, { checked: Date.now(), source: ok ? null : 'Нет данных от источника.' });

async function deliver(alert, channel, content, kind = 'auto') {
  const at = Date.now();
  let reason = null;
  if (!channel?.send || channel.guildId !== alert.guildId || channel.id !== alert.channelId) reason = 'Канал недоступен.';
  else {
    try { await channel.send({ content, allowedMentions: { parse: [] } }); }
    catch (e) { reason = e.code === 50013 ? 'Нет прав на отправку.' : 'Discord не принял сообщение.'; }
  }
  // A test proves the channel works, but cannot confirm the last automatic publication.
  const changes = kind === 'auto'
    ? { autoFailure: reason, autoAt: at }
    : { manualFailure: reason, manualAt: at };
  changes.failure = null; // pre-4.41.2 entries did not record the delivery kind
  if (!reason) {
    changes.success = at;
    changes.manualFailure = null;
  }
  await save(alert, changes,
    { at, kind, reason, content: reason ? null : content });
  return !reason;
}
async function statuses(guildId, alerts) {
  if (!alerts.length) return {};
  const rows = await GuildRecord.findAll({ where: {
    guildId, kind: 'alert_status', key: alerts.map(a => String(a.id)), expires: { [Op.gt]: new Date() }
  }, attributes: ['key','value'] });
  return Object.fromEntries(rows.map(row => [row.key, row.value]));
}

function channelProblem(channel, me) {
  if (!channel) return 'Канал недоступен.';
  if (!me || !channel.permissionsFor) return null;
  const { PermissionFlagsBits } = require('discord.js');
  const permissions = channel.permissionsFor(me);
  if (!permissions) return null;
  if (!permissions.has(PermissionFlagsBits.ViewChannel)) return 'Нет доступа к просмотру канала.';
  if (!permissions.has(PermissionFlagsBits.SendMessages)) return 'Нет прав на отправку.';
  return null;
}

async function recent(guildId) {
  const rows = await GuildRecord.findAll({ where: { guildId, kind: 'alert_delivery', expires: { [Op.gt]: new Date() } },
    order: [['createdAt','DESC']], limit: 50 });
  return rows.map(({ key, value }) => ({ key, ...value }));
}
module.exports = { checked, deliver, recent, statuses, channelProblem };
