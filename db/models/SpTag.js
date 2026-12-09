const { DataTypes, Model } = require('sequelize');

// SP-tags (bot/modules/spTags.js): a checked tag of the catalog («аниме», «майнкрафт»). Proposed by an owner with Support
// Pack; accepted or turned down by the platform's owner or by a vote of owners with Support Pack+. A tag merged into
// another (mergedInto) lives on as that one.
module.exports = (sequelize) => {
  class SpTag extends Model {}
  SpTag.init(
    {
      name: { type: DataTypes.STRING(24), allowNull: false, unique: true }, // normalized: lowercase, «е» for «ё», single spaces
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'pending' }, // pending | approved | rejected | merged
      mergedInto: { type: DataTypes.INTEGER, allowNull: true },
      createdBy: { type: DataTypes.STRING, allowNull: false },
      yes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      no: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      decidedBy: { type: DataTypes.STRING, allowNull: true }, // the platform's owner, or 'vote'
      decidedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'SpTag', tableName: 'sp_tags', indexes: [{ fields: ['status'] }, { fields: ['createdBy', 'createdAt'] }] }
  );
  return SpTag;
};
