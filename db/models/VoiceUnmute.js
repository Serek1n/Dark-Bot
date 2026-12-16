const { DataTypes, Model } = require('sequelize');

// A member the focus timer muted on the server (bot/modules/voiceSessions.js). A server mute stays on a member wherever
// they go, so the row is kept until the bot has taken it off: at the end of the work phase, when they move to another
// channel, or the next time they join voice after leaving it. The row is written before the mute.
module.exports = (sequelize) => {
  class VoiceUnmute extends Model {}
  VoiceUnmute.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false }
    },
    { sequelize, modelName: 'VoiceUnmute', tableName: 'voice_unmutes', indexes: [{ unique: true, fields: ['guildId', 'userId'] }] }
  );
  return VoiceUnmute;
};
