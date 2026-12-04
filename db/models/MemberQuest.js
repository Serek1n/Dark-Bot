const { DataTypes, Model } = require('sequelize');

// A member's quest of one period (a day or a week, by the period's first day): what to do, how far, the reward and when it
// was done. The quests of a period are made the first time the member does something counted (bot/modules/quests.js).
module.exports = (sequelize) => {
  class MemberQuest extends Model {}
  MemberQuest.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      period: { type: DataTypes.STRING(6), allowNull: false }, // daily | weekly
      periodKey: { type: DataTypes.STRING(10), allowNull: false }, // YYYY-MM-DD: the day, or the Monday of the week
      slot: { type: DataTypes.INTEGER, allowNull: false },
      type: { type: DataTypes.STRING(10), allowNull: false }, // messages | voice | pvp | gifts
      target: { type: DataTypes.INTEGER, allowNull: false },
      progress: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      rewardCoins: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      rewardCrystals: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      rewardXp: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      completedAt: { type: DataTypes.DATE, allowNull: true }
    },
    {
      sequelize, modelName: 'MemberQuest', tableName: 'member_quests',
      indexes: [{ unique: true, fields: ['guildId', 'userId', 'period', 'periodKey', 'slot'] }, { fields: ['guildId', 'periodKey'] }]
    }
  );
  return MemberQuest;
};
