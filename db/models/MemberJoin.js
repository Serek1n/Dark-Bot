const { DataTypes, Model } = require('sequelize');

// One arrival of a member on a server (bot/modules/statDepth.js), for the retention of newcomers by week («когорты»):
// when they came, when they wrote first and when they left. Counted from the day the bot started to count — never
// made up for the time before. Kept 180 days. A member who comes back gets a new row.
module.exports = (sequelize) => {
  class MemberJoin extends Model {}
  MemberJoin.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      joinedAt: { type: DataTypes.DATE, allowNull: false },
      firstMessageAt: { type: DataTypes.DATE, allowNull: true },
      leftAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'MemberJoin', tableName: 'member_joins', timestamps: false, indexes: [{ fields: ['guildId', 'joinedAt'] }, { fields: ['guildId', 'userId'] }] }
  );
  return MemberJoin;
};
