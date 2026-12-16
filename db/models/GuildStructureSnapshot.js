const { DataTypes, Model } = require('sequelize');

// A copy of a server's structure: roles, categories, channels and their permissions (bot/modules/structureSnapshots.js).
// Messages, members and their roles are not in it. The bot restores from it step by step from the panel.
module.exports = (sequelize) => {
  class GuildStructureSnapshot extends Model {}
  GuildStructureSnapshot.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      reason: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'manual' }, // manual | auto
      by: { type: DataTypes.STRING, allowNull: true }, // who took it from the panel
      hash: { type: DataTypes.STRING(64), allowNull: false }, // the same structure is not stored twice in a row
      data: { type: DataTypes.TEXT, allowNull: false }, // JSON { roles: [...], channels: [...] }
      roleCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      channelCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      restoreMap: { type: DataTypes.TEXT, allowNull: true }, // JSON { oldId: newId } of what a restore made anew
      checkedAt: { type: DataTypes.DATE, allowNull: true } // the last time the structure was found the same
    },
    { sequelize, modelName: 'GuildStructureSnapshot', tableName: 'guild_structure_snapshots', indexes: [{ fields: ['guildId', 'createdAt'] }] }
  );
  return GuildStructureSnapshot;
};
