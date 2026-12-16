const { DataTypes, Model } = require('sequelize');

// A member's way through the newcomer tour (bot/modules/onboarding.js): the step they are on, the answers (step key and
// the answer's number), wrong answers, the roles collected, and how it ended. One row per member; a new try replaces it.
module.exports = (sequelize) => {
  class OnboardRun extends Model {}
  OnboardRun.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      stepKey: { type: DataTypes.STRING(20), allowNull: true },
      path: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      wrong: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      roles: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'running' }, // running | passed | failed
      startedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      finishedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'OnboardRun', tableName: 'onboard_runs', timestamps: false, indexes: [{ unique: true, fields: ['guildId', 'userId'] }] }
  );
  return OnboardRun;
};
