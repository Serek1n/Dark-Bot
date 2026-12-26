const { DataTypes, Model } = require('sequelize');

// A picture the AI of «Картинки (ИИ)» removed, waiting for a moderator's answer under the case (bot/modules/imageLearn.js):
// «Верно» / «Ошибка» move the server's threshold of the category a little. Not the picture — its score, its fingerprints
// (to ban or allow its copies from the buttons) and, with «Память примеров» on, CLIP's numbers of it. Deleted after 14 days.
module.exports = (sequelize) => {
  class ImageModEvent extends Model {}
  ImageModEvent.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: true },
      userId: { type: DataTypes.STRING, allowNull: true }, // the author of the removed message
      category: { type: DataTypes.STRING(16), allowNull: false },
      score: { type: DataTypes.FLOAT, allowNull: false },
      threshold: { type: DataTypes.FLOAT, allowNull: false }, // the server's threshold at that moment
      place: { type: DataTypes.STRING(80), allowNull: true }, // where the AI saw it: «левый верхний угол», «кадр 3 из 8»
      hashes: { type: DataTypes.TEXT, allowNull: true }, // perceptual hashes (imageBans.js), joined by «:»
      emb: { type: DataTypes.TEXT, allowNull: true }, // CLIP embedding, base64 Float32 — only with «Память примеров» on
      flagged: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }, // false: let through (a picture in the AI learning channel)
      removed: { type: DataTypes.BOOLEAN, allowNull: true }, // null: deletion was not tracked in this release
      verdict: { type: DataTypes.STRING(4), allowNull: true }, // null — not answered, 'ok' — the AI was right, 'bad' — a mistake
      decidedBy: { type: DataTypes.STRING, allowNull: true },
      done: { type: DataTypes.STRING(64), allowNull: false, defaultValue: '' } // the follow-up buttons pressed: 'ban,mem'
    },
    { sequelize, modelName: 'ImageModEvent', tableName: 'image_mod_events', indexes: [{ fields: ['guildId'] }, { fields: ['createdAt'] }] }
  );
  return ImageModEvent;
};
