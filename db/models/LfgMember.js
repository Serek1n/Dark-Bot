const { DataTypes, Model } = require('sequelize');

// A member of a group being gathered (bot/modules/lfg.js): their slot, whether they are in the group or on the waitlist
// (the order of the waitlist is joinedAt), and whether they pressed «Я готов» during the check-in.
module.exports = (sequelize) => {
  class LfgMember extends Model {}
  LfgMember.init(
    {
      groupId: { type: DataTypes.INTEGER, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      slot: { type: DataTypes.STRING(40), allowNull: false },
      state: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'main' }, // main | wait
      ready: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      joinedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    { sequelize, modelName: 'LfgMember', tableName: 'lfg_members', timestamps: false, indexes: [{ unique: true, fields: ['groupId', 'userId'] }] }
  );
  return LfgMember;
};
