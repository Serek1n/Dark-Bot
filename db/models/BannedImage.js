const { DataTypes, Model } = require('sequelize');

// A picture a moderator banned («Ban picture»): the bot removes its copies (bot/modules/imageBans.js).
// Not the picture itself — its fingerprints (64-bit perceptual hashes of the whole and of its middle) and a tiny preview
// for the panel's list.
module.exports = (sequelize) => {
  class BannedImage extends Model {}
  BannedImage.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      hashes: { type: DataTypes.STRING(255), allowNull: false }, // perceptual hashes joined by «:», 16 hex digits each
      thumb: { type: DataTypes.TEXT, allowNull: true }, // data:image/jpeg;base64,… (at most 96 px)
      addedBy: { type: DataTypes.STRING, allowNull: true },
      hits: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // copies removed (allowed: let through) since
      kind: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'ban' }, // 'ban' («Ban picture») or 'allow' («Allow picture»)
      orb: { type: DataTypes.TEXT, allowNull: true } // a banned picture's keypoints (bot/modules/imageKeypoints.js), ~50 KB
    },
    { sequelize, modelName: 'BannedImage', tableName: 'banned_images', indexes: [{ fields: ['guildId'] }] }
  );
  return BannedImage;
};
