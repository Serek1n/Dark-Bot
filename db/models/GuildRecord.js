const { DataTypes } = require('sequelize');

// Small, namespaced extension records. Every lookup must include the guild.
module.exports = (sequelize) => sequelize.define('GuildRecord', {
  guildId: { type: DataTypes.STRING, primaryKey: true },
  kind: { type: DataTypes.STRING, primaryKey: true },
  key: { type: DataTypes.STRING, primaryKey: true },
  value: { type: DataTypes.JSON, allowNull: false },
  expires: DataTypes.DATE
}, { tableName: 'guild_records', indexes: [{ fields: ['kind', 'expires'] }] });
