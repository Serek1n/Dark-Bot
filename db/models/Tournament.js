const { DataTypes, Model } = require('sequelize');

// A tournament (/tournament, bot/modules/tournaments.js): single elimination. status: registration → checkin (the
// organizer called the roll) → running → finished, or cancelled. round — the round being played now. judgeRoleId —
// who settles a disputed score besides the organizer and «Управлять сервером». Ended ones are kept 30 days.
module.exports = (sequelize) => {
  class Tournament extends Model {}
  Tournament.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false },
      messageId: { type: DataTypes.STRING, allowNull: true },
      ownerId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(80), allowNull: false },
      teamSize: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
      maxTeams: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 16 },
      judgeRoleId: { type: DataTypes.STRING, allowNull: true },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'registration' },
      round: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      winnerId: { type: DataTypes.INTEGER, allowNull: true }, // the entrant who won
      endedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'Tournament', tableName: 'tournaments', indexes: [{ fields: ['guildId', 'status'] }] }
  );
  return Tournament;
};
