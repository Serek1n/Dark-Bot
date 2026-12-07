const { DataTypes, Model } = require('sequelize');

// «Память примеров» (opt-in): a picture moderators marked as a violation ('bad') or as fine ('ok'). Not the picture —
// CLIP's 512 numbers of it; a new picture very close to one of them is removed or let through (bot/modules/imageLearn.js).
module.exports = (sequelize) => {
  class ImageModExample extends Model {}
  ImageModExample.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      kind: { type: DataTypes.STRING(4), allowNull: false }, // 'bad' | 'ok'
      category: { type: DataTypes.STRING(16), allowNull: false },
      emb: { type: DataTypes.TEXT, allowNull: false }, // base64 Float32, normalised
      addedBy: { type: DataTypes.STRING, allowNull: true },
      hits: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { sequelize, modelName: 'ImageModExample', tableName: 'image_mod_examples', indexes: [{ fields: ['guildId'] }] }
  );
  return ImageModExample;
};
