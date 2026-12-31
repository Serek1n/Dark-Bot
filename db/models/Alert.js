const { DataTypes, Model } = require('sequelize');

module.exports = (sequelize) => {
  class Alert extends Model {}

  Alert.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false }, // where to post
      platform: { type: DataTypes.ENUM('youtube', 'twitch', 'github', 'reddit', 'steam'), allowNull: false },
      targetId: { type: DataTypes.STRING, allowNull: false }, // YouTube channel ID, Twitch login or GitHub owner/repo
      targetName: { type: DataTypes.STRING, allowNull: true }, // display name (resolved)
      message: { type: DataTypes.STRING, defaultValue: '{name} только что опубликовал(а) новое видео/начал(а) стрим! {url}' },
      lastSeenId: { type: DataTypes.STRING, allowNull: true }, // last video or stream ID, or recent GitHub release IDs (JSON)
      isLive: { type: DataTypes.BOOLEAN, defaultValue: false }
    },
    {
      sequelize,
      modelName: 'Alert',
      tableName: 'alerts',
      indexes: [{ unique: true, fields: ['guildId', 'platform', 'targetId', 'channelId'] }]
    }
  );

  return Alert;
};
