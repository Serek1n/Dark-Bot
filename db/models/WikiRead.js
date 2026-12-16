const { DataTypes, Model } = require('sequelize');

// Who read which knowledge-base article and when, and their vote (1 helped, -1 did not, 0 none). Shown to the staff
// when the reader opens a ticket soon after; kept 30 days.
module.exports = (sequelize) => {
  class WikiRead extends Model {}
  WikiRead.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      articleId: { type: DataTypes.INTEGER, allowNull: false },
      vote: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      readAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    { sequelize, modelName: 'WikiRead', tableName: 'wiki_reads', timestamps: false, indexes: [{ unique: true, fields: ['articleId', 'userId'] }, { fields: ['guildId', 'userId', 'readAt'] }] }
  );
  return WikiRead;
};
