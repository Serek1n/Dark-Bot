const { DataTypes, Model } = require('sequelize');

// A match of a tournament (bot/modules/tournaments.js): round and slot place it in the bracket; aId/bId — entrants (bId
// empty: a bye). Each captain reports the score on their own (reportA / reportB, written «points of A:points of B»):
// the same — the match is done; different — disputed, a thread with the judges is opened. status: pending | disputed | done.
module.exports = (sequelize) => {
  class TournamentMatch extends Model {}
  TournamentMatch.init(
    {
      tournamentId: { type: DataTypes.INTEGER, allowNull: false },
      round: { type: DataTypes.INTEGER, allowNull: false },
      slot: { type: DataTypes.INTEGER, allowNull: false },
      aId: { type: DataTypes.INTEGER, allowNull: true },
      bId: { type: DataTypes.INTEGER, allowNull: true },
      reportA: { type: DataTypes.STRING(16), allowNull: true },
      reportB: { type: DataTypes.STRING(16), allowNull: true },
      score: { type: DataTypes.STRING(16), allowNull: true }, // the final score
      winnerId: { type: DataTypes.INTEGER, allowNull: true },
      status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'pending' },
      messageId: { type: DataTypes.STRING, allowNull: true },
      threadId: { type: DataTypes.STRING, allowNull: true },
      decidedBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'TournamentMatch', tableName: 'tournament_matches', indexes: [{ unique: true, fields: ['tournamentId', 'round', 'slot'] }] }
  );
  return TournamentMatch;
};
