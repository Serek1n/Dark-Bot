const { DataTypes, Model } = require('sequelize');

// A picture, GIF or video (kept as GIF) uploaded for the design gallery (bot/modules/designMedia.js). The file itself is
// data/media/designs/<hash>.<ext>, named by its content: the address never holds the author's id, so a design taken by
// other people does not carry it. One row per person and file — the same file uploaded by two people is kept once.
// ownerId: null once the author deleted their data (the file stays while designs and servers use it).
module.exports = (sequelize) => {
  class DesignMedia extends Model {}
  DesignMedia.init(
    {
      hash: { type: DataTypes.STRING(20), allowNull: false },
      ext: { type: DataTypes.STRING(4), allowNull: false }, // webp | gif
      ownerId: { type: DataTypes.STRING, allowNull: true },
      bytes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      width: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      height: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      frames: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 }, // 1 — a still picture
      source: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'image' } // image | gif | video: what was uploaded
    },
    {
      sequelize, modelName: 'DesignMedia', tableName: 'design_media',
      indexes: [{ unique: true, fields: ['hash', 'ownerId'] }, { fields: ['ownerId'] }]
    }
  );
  return DesignMedia;
};
