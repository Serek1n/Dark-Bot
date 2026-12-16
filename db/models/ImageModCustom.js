const { DataTypes, Model } = require('sequelize');

// «Картинки (ИИ)» → «Свои категории»: a server's own kind of picture to remove, written as descriptions («a photo of a car»,
// «a bitcoin price chart»). Not pictures — the descriptions and CLIP's numbers of them (bot/modules/imageCustom.js).
module.exports = (sequelize) => {
  class ImageModCustom extends Model {}
  ImageModCustom.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(40), allowNull: false }, // shown in the reason: «Казино (своя категория)»
      prompts: { type: DataTypes.TEXT, allowNull: false }, // JSON: [description], 1–4, in English
      vectors: { type: DataTypes.TEXT, allowNull: true }, // JSON: [base64 Float32 ×512]; null until the text model has read them
      enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }
    },
    { sequelize, modelName: 'ImageModCustom', tableName: 'image_mod_customs', indexes: [{ fields: ['guildId'] }] }
  );
  return ImageModCustom;
};
