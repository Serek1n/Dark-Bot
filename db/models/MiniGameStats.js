const { DataTypes, Model } = require('sequelize');

// A member's results in one mini-game on one server: games, wins and losses (solo and PvP), coins won or lost, streaks.
const GAMES = ['rps', 'coinflip', 'dice', 'tictactoe', 'blackjack', 'duel'];
module.exports = (sequelize) => {
  class MiniGameStats extends Model {}
  MiniGameStats.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      game: { type: DataTypes.STRING(16), allowNull: false, validate: { isIn: [GAMES] } },
      played: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      wins: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      losses: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      draws: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      pvpWins: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      pvpLosses: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      netCoins: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      winStreak: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      bestStreak: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { sequelize, modelName: 'MiniGameStats', tableName: 'minigame_stats', indexes: [{ unique: true, fields: ['guildId', 'userId', 'game'] }, { fields: ['guildId', 'game'] }] }
  );
  MiniGameStats.GAMES = GAMES;
  return MiniGameStats;
};
