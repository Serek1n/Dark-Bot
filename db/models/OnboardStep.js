const { DataTypes, Model } = require('sequelize');

// A step of the server's newcomer tour (bot/modules/onboarding.js): a text and up to five answer buttons. An answer
// leads to another step by its key (or ends the tour), may add roles and may be marked right or wrong — the tour is
// passed when no wrong answer was picked. options: JSON [{ label, next, roles: [ids], correct: 'yes' | 'no' | '' }].
module.exports = (sequelize) => {
  class OnboardStep extends Model {}
  OnboardStep.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      key: { type: DataTypes.STRING(20), allowNull: false },
      position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      text: { type: DataTypes.TEXT, allowNull: false },
      options: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' }
    },
    { sequelize, modelName: 'OnboardStep', tableName: 'onboard_steps', indexes: [{ unique: true, fields: ['guildId', 'key'] }] }
  );
  return OnboardStep;
};
