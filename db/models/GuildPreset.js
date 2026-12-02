const { DataTypes, Model } = require('sequelize');

// A server's own preset («+ Создать пресет»): a saved set of values of one form. scope says which form it fills:
// mod_auto (the ladder), automod, mod_reasons, economy, appearance (a theme), access_role (a set of panel scopes).
// The name is unique within a server and a scope. payloadJson holds the values as the form's own API takes them.
const SCOPES = ['mod_auto', 'automod', 'mod_reasons', 'economy', 'appearance', 'access_role'];
module.exports = (sequelize) => {
  class GuildPreset extends Model {}
  GuildPreset.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      scope: { type: DataTypes.STRING(32), allowNull: false, validate: { isIn: [SCOPES] } },
      name: { type: DataTypes.STRING(64), allowNull: false },
      description: { type: DataTypes.STRING(200), allowNull: true },
      payloadJson: { type: DataTypes.TEXT, allowNull: false, defaultValue: '{}' },
      sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      createdBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'GuildPreset', tableName: 'guild_presets', indexes: [{ fields: ['guildId'] }, { unique: true, fields: ['guildId', 'scope', 'name'] }] }
  );
  GuildPreset.SCOPES = SCOPES;
  return GuildPreset;
};
