const { DataTypes, Model } = require('sequelize');

// One run of a custom command rule (bot/modules/customCommands.js): what it did, what failed and why, or why it did not
// run (its conditions). Kept 14 days and at most a few hundred per server (bot/modules/automationRuns.js).
module.exports = (sequelize) => {
  class AutomationRun extends Model {}
  AutomationRun.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      ruleId: { type: DataTypes.INTEGER, allowNull: true },
      ruleKey: { type: DataTypes.STRING(64), allowNull: true }, // the rule's word / phrase / role at the time (the rule may be deleted later)
      ruleKind: { type: DataTypes.STRING(12), allowNull: true },
      userId: { type: DataTypes.STRING, allowNull: true },
      channelId: { type: DataTypes.STRING, allowNull: true },
      // ok — everything it should do was done; partial — some actions failed; failed — none; skipped — not run;
      // delayed — put off for later (a run with the reason «delay» follows)
      outcome: { type: DataTypes.STRING(10), allowNull: false },
      // skipped: roles | notRoles | channel | balance | ratelimit | queuefull | ruleoff; the «otherwise» branch: else:<why>;
      // delayed: delay:<minutes>; the delayed run itself: delay
      reason: { type: DataTypes.STRING(20), allowNull: true },
      done: { type: DataTypes.STRING(100), allowNull: true }, // the actions done, comma separated
      errors: { type: DataTypes.TEXT, allowNull: true } // JSON [{ action, code, detail }]
    },
    { sequelize, modelName: 'AutomationRun', tableName: 'automation_runs', updatedAt: false, indexes: [{ fields: ['guildId', 'createdAt'] }, { fields: ['ruleId'] }] }
  );
  return AutomationRun;
};
