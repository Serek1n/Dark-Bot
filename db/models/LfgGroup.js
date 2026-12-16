const { DataTypes, Model } = require('sequelize');

// A group being gathered (/lfg, bot/modules/lfg.js): a card with slots by role («Танк: 1, Лекарь: 1, Урон: 3»), a waitlist
// for each slot and a check-in before the start. slots — JSON [{ name, count }]. status: open → checkin → started, or
// cancelled. Ended groups are kept 7 days, then deleted together with their members.
module.exports = (sequelize) => {
  class LfgGroup extends Model {}
  LfgGroup.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false },
      messageId: { type: DataTypes.STRING, allowNull: true },
      ownerId: { type: DataTypes.STRING, allowNull: false },
      title: { type: DataTypes.STRING(100), allowNull: false },
      slots: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'open' }, // open | checkin | started | cancelled
      startsAt: { type: DataTypes.DATE, allowNull: false },
      endedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'LfgGroup', tableName: 'lfg_groups', indexes: [{ fields: ['guildId', 'status'] }, { fields: ['startsAt'] }] }
  );
  return LfgGroup;
};
