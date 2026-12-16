const { DataTypes, Model } = require('sequelize');

// The registry of «live» cards (bot/utils/liveEdit.js): a message the bot keeps editing. A row says where the card is and
// whether an edit was still waiting (dirtyAt) — after a restart or a crash the bot brings such cards up to date.
module.exports = (sequelize) => {
  class LiveCard extends Model {}
  LiveCard.init(
    {
      key: { type: DataTypes.STRING(80), primaryKey: true }, // «goal:12», «giveaway:5», «player:<guild>»
      guildId: { type: DataTypes.STRING, allowNull: false },
      kind: { type: DataTypes.STRING(20), allowNull: false },
      ref: { type: DataTypes.STRING(40), allowNull: true }, // the id of the thing in its own table
      channelId: { type: DataTypes.STRING, allowNull: true },
      messageId: { type: DataTypes.STRING, allowNull: true },
      dirtyAt: { type: DataTypes.DATE, allowNull: true }, // an edit was asked for and not yet sent
      editedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'LiveCard', tableName: 'live_cards', indexes: [{ fields: ['guildId'] }, { fields: ['dirtyAt'] }] }
  );
  return LiveCard;
};
