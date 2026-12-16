const { DataTypes, Model } = require('sequelize');

// A project space (bot/modules/spaces.js, /space): a category with a text and a voice channel that only its owner, the
// members they invited and the staff see. warnedAt — when the bot wrote that the space is idle and will be deleted.
module.exports = (sequelize) => {
  class ProjectSpace extends Model {}
  ProjectSpace.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      ownerId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      categoryId: { type: DataTypes.STRING, allowNull: true },
      textId: { type: DataTypes.STRING, allowNull: true },
      voiceId: { type: DataTypes.STRING, allowNull: true },
      warnedAt: { type: DataTypes.DATE, allowNull: true },
      lastActivityAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'ProjectSpace', tableName: 'project_spaces', indexes: [{ fields: ['guildId'] }, { fields: ['guildId', 'ownerId'] }] }
  );
  return ProjectSpace;
};
