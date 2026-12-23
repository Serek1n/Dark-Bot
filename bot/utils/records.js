const { GuildRecord } = require('../../db');
const { Op } = require('sequelize');
async function get(guildId, kind, key = 'config', transaction) {
  const row = await GuildRecord.findOne({ where: { guildId, kind, key }, transaction });
  return row && (!row.expires || row.expires > new Date()) ? row.value : null;
}
const set = (guildId, kind, key, value, expires = null, transaction) =>
  GuildRecord.upsert({ guildId, kind, key, value, expires }, { transaction });
const remove = (guildId, kind, key) => GuildRecord.destroy({ where: { guildId, kind, key } });
const prune = (kinds) => GuildRecord.destroy({ where: { kind: kinds, expires: { [Op.lt]: new Date() } } });
module.exports = { get, set, remove, prune };
