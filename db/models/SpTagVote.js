const { DataTypes, Model } = require('sequelize');

// A vote of an owner with Support Pack+ on a proposed SP-tag: +1 accept, −1 turn down. One per person and tag.
module.exports = (sequelize) => {
  class SpTagVote extends Model {}
  SpTagVote.init(
    {
      tagId: { type: DataTypes.INTEGER, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      vote: { type: DataTypes.INTEGER, allowNull: false }
    },
    { sequelize, modelName: 'SpTagVote', tableName: 'sp_tag_votes', updatedAt: false, indexes: [{ unique: true, fields: ['tagId', 'userId'] }] }
  );
  return SpTagVote;
};
