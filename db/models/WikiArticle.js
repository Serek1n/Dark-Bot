const { DataTypes, Model } = require('sequelize');

// An article of the server's knowledge base (/wiki, bot/modules/wiki.js): a short key, a title, the text and search
// words. views — times opened; helpful / unhelpful — the readers' votes.
module.exports = (sequelize) => {
  class WikiArticle extends Model {}
  WikiArticle.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      slug: { type: DataTypes.STRING(40), allowNull: false },
      title: { type: DataTypes.STRING(100), allowNull: false },
      body: { type: DataTypes.TEXT, allowNull: false },
      tags: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      views: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      helpful: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      unhelpful: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      updatedBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'WikiArticle', tableName: 'wiki_articles', indexes: [{ unique: true, fields: ['guildId', 'slug'] }] }
  );
  return WikiArticle;
};
