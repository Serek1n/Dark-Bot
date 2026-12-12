const { DataTypes, Model } = require('sequelize');

// «Свои команды» → «Код»: a server's own JavaScript (bot/modules/scripts.js runs it in a sandbox). When it runs:
// trigger — command (!word, several by commas), message (every message, the code decides), join, leave, timer (every
// N minutes); a button of its own message runs it again. Optional persona: the answers come with its own name and
// avatar (through a webhook of the channel).
module.exports = (sequelize) => {
  class GuildScript extends Model {}
  GuildScript.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      trigger: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'command' }, // command | message | join | leave | timer
      key: { type: DataTypes.STRING(200), allowNull: true }, // command: the words; timer: minutes
      channelId: { type: DataTypes.STRING, allowNull: true }, // message: only this channel (none — all); timer: where it answers
      code: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
      blocks: { type: DataTypes.TEXT, allowNull: true }, // the visual blocks the code was made from (when it was)
      personaName: { type: DataTypes.STRING(80), allowNull: true },
      personaAvatar: { type: DataTypes.STRING(500), allowNull: true },
      enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      updatedBy: { type: DataTypes.STRING, allowNull: true },
      runs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      fails: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      lastRunAt: { type: DataTypes.DATE, allowNull: true },
      lastError: { type: DataTypes.STRING(300), allowNull: true },
      lastErrorAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'GuildScript', tableName: 'guild_scripts', indexes: [{ fields: ['guildId'] }, { fields: ['trigger', 'enabled'] }] }
  );
  return GuildScript;
};
