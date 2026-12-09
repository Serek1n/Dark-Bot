const { DataTypes, Model } = require('sequelize');

// A member's vote under a picture the AI removed, in the AI learning channel of «Картинки (ИИ)» (bot/modules/imageLearn.js):
// «Верно» / «Ошибка». Votes only inform the moderators — the threshold moves when one of them approves. Deleted after 14 days.
module.exports = (sequelize) => {
  class ImageModVote extends Model {}
  ImageModVote.init(
    {
      eventId: { type: DataTypes.INTEGER, allowNull: false }, // ImageModEvent.id
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      vote: { type: DataTypes.STRING(4), allowNull: false } // 'ok' | 'bad'
    },
    { sequelize, modelName: 'ImageModVote', tableName: 'image_mod_votes', indexes: [{ unique: true, fields: ['eventId', 'userId'] }, { fields: ['guildId'] }, { fields: ['createdAt'] }] }
  );
  return ImageModVote;
};
