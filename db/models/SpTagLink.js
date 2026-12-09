const { DataTypes, Model } = require('sequelize');

// An SP-tag on a server of the catalog. Its level (1–5) is the lower of two: how well the server deserves it (the quality
// ceiling) and its stake of DARK Coins from the server's wallet. While the tag is still being checked the link waits.
module.exports = (sequelize) => {
  class SpTagLink extends Model {}
  SpTagLink.init(
    {
      communityId: { type: DataTypes.INTEGER, allowNull: false },
      tagId: { type: DataTypes.INTEGER, allowNull: false },
      stake: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      addedBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'SpTagLink', tableName: 'sp_tag_links', indexes: [{ unique: true, fields: ['communityId', 'tagId'] }, { fields: ['tagId'] }] }
  );
  return SpTagLink;
};
