const { DataTypes, Model } = require('sequelize');

module.exports = (sequelize) => {
  class CustomCommand extends Model {}

  CustomCommand.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      trigger: { type: DataTypes.STRING, allowNull: false },
      response: { type: DataTypes.TEXT, allowNull: false }, // may be '' when the answer is only an embed
      embed: { type: DataTypes.TEXT, allowNull: true }, // message editor: the embed part
      updatedBy: { type: DataTypes.STRING, allowNull: true }, // last editor whose role rights were checked
      createdBy: { type: DataTypes.STRING, allowNull: false },
      // triggers v2 (bot/modules/customCommands.js): what starts it, what must hold, what it does
      kind: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'command' }, // command | keyword | join | role | event
      conditionsJson: { type: DataTypes.TEXT, allowNull: true },
      actionsJson: { type: DataTypes.TEXT, allowNull: true },
      cooldownSec: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 3 },
      enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }
    },
    {
      sequelize,
      modelName: 'CustomCommand',
      tableName: 'custom_commands',
      indexes: [{ unique: true, fields: ['guildId', 'trigger'] }]
    }
  );

  return CustomCommand;
};
