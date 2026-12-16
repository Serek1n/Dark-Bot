const { DataTypes, Model } = require('sequelize');

// A session in a voice room (bot/modules/voiceSessions.js): groups the room was split into for a while («breakout»),
// or a focus timer («focus»). data — JSON: for groups the rooms made; for the timer its lengths, the round, the phase
// and when it ends. endsAt — when the bot acts next (gathers the groups, changes the phase). Rows survive a restart.
module.exports = (sequelize) => {
  class VoiceSession extends Model {}
  VoiceSession.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      kind: { type: DataTypes.STRING(16), allowNull: false }, // breakout | focus
      channelId: { type: DataTypes.STRING, allowNull: false }, // the room it runs in
      ownerId: { type: DataTypes.STRING, allowNull: false },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'active' }, // active | closing
      data: { type: DataTypes.TEXT, allowNull: false, defaultValue: '{}' },
      messageId: { type: DataTypes.STRING, allowNull: true }, // the card of the timer in the room's chat
      endsAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'VoiceSession', tableName: 'voice_sessions', indexes: [{ fields: ['guildId'] }, { fields: ['channelId'] }, { fields: ['endsAt'] }] }
  );
  return VoiceSession;
};
