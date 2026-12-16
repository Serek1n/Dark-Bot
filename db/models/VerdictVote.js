const { DataTypes, Model } = require('sequelize');

// One moderator's answer in a shared verdict (bot/modules/verdicts.js); a moderator can change it while the vote is open.
module.exports = (sequelize) => {
  class VerdictVote extends Model {}
  VerdictVote.init(
    {
      verdictId: { type: DataTypes.INTEGER, allowNull: false },
      guildId: { type: DataTypes.STRING, allowNull: false },
      moderatorId: { type: DataTypes.STRING, allowNull: false },
      choice: { type: DataTypes.STRING(10), allowNull: false } // none | delete | warn | mute | ban
    },
    { sequelize, modelName: 'VerdictVote', tableName: 'verdict_votes', indexes: [{ unique: true, fields: ['verdictId', 'moderatorId'] }] }
  );
  return VerdictVote;
};
