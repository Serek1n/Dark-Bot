const { DataTypes, Model } = require('sequelize');

// A channel's day (bot/modules/statDepth.js): messages, how many different people wrote and how many messages were
// replies — what tells a conversation from a few people posting alone. A thread counts for its parent. Kept 90 days.
// authors is the count of different people of that day; after a restart of the bot the day is counted anew and the
// larger number is kept.
module.exports = (sequelize) => {
  class GuildChannelDay extends Model {}
  GuildChannelDay.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      day: { type: DataTypes.STRING(10), allowNull: false }, // YYYY-MM-DD in the server's zone
      channelId: { type: DataTypes.STRING, allowNull: false },
      messages: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      authors: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      replies: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { sequelize, modelName: 'GuildChannelDay', tableName: 'guild_channel_days', timestamps: false, indexes: [{ unique: true, fields: ['guildId', 'day', 'channelId'] }] }
  );
  return GuildChannelDay;
};
