const { DataTypes, Model } = require('sequelize');

// «Статистика сервера» by hour and channel: messages of members (not bots) in one channel in one hour of a day (the day
// and the hour in the server's zone). A thread counts for its parent channel. Kept 30 days (bot/modules/statInsights.js).
// Collected only since bot 3.58.0: there is nothing for the time before.
module.exports = (sequelize) => {
  class GuildStatHour extends Model {}
  GuildStatHour.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      day: { type: DataTypes.STRING(10), allowNull: false }, // YYYY-MM-DD
      hour: { type: DataTypes.INTEGER, allowNull: false }, // 0–23
      channelId: { type: DataTypes.STRING, allowNull: false },
      messages: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { sequelize, modelName: 'GuildStatHour', tableName: 'guild_stat_hours', timestamps: false, indexes: [{ unique: true, fields: ['guildId', 'day', 'hour', 'channelId'] }] }
  );
  return GuildStatHour;
};
