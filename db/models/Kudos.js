const { DataTypes, Model } = require('sequelize');

// A «thank you» for a useful message (bot/modules/kudos.js): who gave it, to whom, for which message and of what kind.
// One per giver and message. The usefulness rating is counted from these rows with a fading weight.
module.exports = (sequelize) => {
  class Kudos extends Model {}
  Kudos.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      fromId: { type: DataTypes.STRING, allowNull: false },
      toId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: true },
      messageId: { type: DataTypes.STRING, allowNull: false },
      category: { type: DataTypes.STRING(12), allowNull: false } // clear | fix | resource | task (an accepted task of the task board)
    },
    {
      sequelize, modelName: 'Kudos', tableName: 'kudos', updatedAt: false,
      indexes: [{ unique: true, fields: ['messageId', 'fromId'] }, { fields: ['guildId', 'toId'] }, { fields: ['guildId', 'fromId', 'createdAt'] }]
    }
  );
  return Kudos;
};
