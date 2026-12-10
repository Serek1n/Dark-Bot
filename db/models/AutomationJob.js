const { DataTypes, Model } = require('sequelize');

// A custom command rule with a delay: its actions wait here until runAt, so the wait survives a restart of the bot
// (bot/modules/customCommands.js, the «automationJobs» scheduler). A job is removed before it runs: at most once.
module.exports = (sequelize) => {
  class AutomationJob extends Model {}
  AutomationJob.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      ruleId: { type: DataTypes.INTEGER, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: true }, // where the trigger happened (the answer goes there)
      runAt: { type: DataTypes.DATE, allowNull: false }
    },
    { sequelize, modelName: 'AutomationJob', tableName: 'automation_jobs', updatedAt: false, indexes: [{ fields: ['runAt'] }, { fields: ['guildId'] }] }
  );
  return AutomationJob;
};
