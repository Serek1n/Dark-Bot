const { DataTypes, Model } = require('sequelize');

// An unusual day of a server found by bot/modules/statInsights.js: which number, how much it was and what is usual (the
// median of the days before). One row per server, day and number: the alert is sent to the log once, and the panel lists them.
module.exports = (sequelize) => {
  class GuildStatAlert extends Model {}
  GuildStatAlert.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      day: { type: DataTypes.STRING(10), allowNull: false },
      metric: { type: DataTypes.STRING(16), allowNull: false }, // joins | leaves | messages | voiceMinutes
      value: { type: DataTypes.INTEGER, allowNull: false },
      median: { type: DataTypes.FLOAT, allowNull: false },
      direction: { type: DataTypes.STRING(4), allowNull: false } // up | down
    },
    { sequelize, modelName: 'GuildStatAlert', tableName: 'guild_stat_alerts', updatedAt: false, indexes: [{ unique: true, fields: ['guildId', 'day', 'metric'] }] }
  );
  return GuildStatAlert;
};
