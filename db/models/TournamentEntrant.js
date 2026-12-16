const { DataTypes, Model } = require('sequelize');

// A player or a team of a tournament (bot/modules/tournaments.js): its name and its captain — the one who reports the
// score. checkedIn — answered the roll; out — lost a match.
module.exports = (sequelize) => {
  class TournamentEntrant extends Model {}
  TournamentEntrant.init(
    {
      tournamentId: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(40), allowNull: false },
      captainId: { type: DataTypes.STRING, allowNull: false },
      checkedIn: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      seed: { type: DataTypes.INTEGER, allowNull: true },
      out: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
    },
    { sequelize, modelName: 'TournamentEntrant', tableName: 'tournament_entrants', indexes: [{ unique: true, fields: ['tournamentId', 'captainId'] }] }
  );
  return TournamentEntrant;
};
