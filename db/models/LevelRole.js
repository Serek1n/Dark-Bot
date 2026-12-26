const { DataTypes, Model } = require('sequelize');

module.exports = (sequelize) => {
  class LevelRole extends Model {}

  LevelRole.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      level: { type: DataTypes.INTEGER, allowNull: false },
      roleId: { type: DataTypes.STRING, allowNull: false },
      track: { type: DataTypes.STRING, allowNull: false, defaultValue: 'total' }, // Rewards use the common level. Legacy tracks remain stored.
      keep: { type: DataTypes.BOOLEAN, defaultValue: false } // stays with the member even in "replace" mode
    },
    // The migrations replace the old (guildId, level) index with (guildId, track, level).
    { sequelize, modelName: 'LevelRole', tableName: 'level_roles' }
  );

  return LevelRole;
};
