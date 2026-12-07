const { DataTypes, Model } = require('sequelize');

// How far moderators' answers moved a category's threshold on a server (bot/modules/imageLearn.js). offset is added to
// the threshold of the server's sensitivity: + removes less (after mistakes), − removes more (after confirmations).
module.exports = (sequelize) => {
  class ImageModCalib extends Model {}
  ImageModCalib.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      category: { type: DataTypes.STRING(16), allowNull: false },
      offset: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
      ok: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      bad: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { sequelize, modelName: 'ImageModCalib', tableName: 'image_mod_calib', indexes: [{ unique: true, fields: ['guildId', 'category'] }] }
  );
  return ImageModCalib;
};
