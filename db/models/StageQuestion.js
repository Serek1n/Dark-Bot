const { DataTypes, Model } = require('sequelize');

// A question from the audience of a stage (bot/modules/voiceSessions.js, /stage ask). The stage's moderators see it as
// a card with buttons: invite to speak, answered, remove. Kept 7 days.
module.exports = (sequelize) => {
  class StageQuestion extends Model {}
  StageQuestion.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false }, // the stage
      userId: { type: DataTypes.STRING, allowNull: false },
      text: { type: DataTypes.STRING(500), allowNull: false },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'pending' }, // pending | speaking | answered | removed
      cardChannelId: { type: DataTypes.STRING, allowNull: true },
      messageId: { type: DataTypes.STRING, allowNull: true },
      decidedBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'StageQuestion', tableName: 'stage_questions', indexes: [{ fields: ['guildId', 'channelId', 'status'] }] }
  );
  return StageQuestion;
};
