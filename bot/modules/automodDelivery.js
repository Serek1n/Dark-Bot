const { Op } = require('sequelize');
const { GuildRecord } = require('../../db');
const records = require('../utils/records');

const KIND = 'automod_delivery';
const keyFor = channelId => 'channel:' + channelId;

function failed(guildId, channelId, rule, kind, at = Date.now()) {
  return records.set(guildId, KIND, keyFor(channelId),
    { channelId, rule, kind, at }, new Date(at + 7 * 86400000));
}

async function recovered(guildId, channelId) {
  // 4.43 and earlier stored a single failure under "delete".
  const keys = [keyFor(channelId)];
  const legacy = await records.get(guildId, KIND, 'delete');
  if (legacy?.channelId === channelId) keys.push('delete');
  await GuildRecord.destroy({ where: { guildId, kind: KIND, key: keys } });
}

async function outstanding(guildId) {
  const rows = await GuildRecord.findAll({ where: {
    guildId, kind: KIND, expires: { [Op.gt]: new Date() }
  }, attributes: ['value'], order: [['updatedAt', 'DESC']], limit: 31 });
  const byChannel = new Map();
  for (const { value } of rows) {
    if (value?.channelId && !byChannel.has(value.channelId)) byChannel.set(value.channelId, value);
  }
  return [...byChannel.values()].slice(0, 30);
}

module.exports = { failed, recovered, outstanding };
