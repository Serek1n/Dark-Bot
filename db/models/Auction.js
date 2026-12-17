const { DataTypes, Model } = require('sequelize');

// An auction of a server perk for server coins (bot/modules/auctions.js). Only the leading bid is held from its owner's
// balance (economy_holds, toId «auc:<id>», status «bid» → «paid» or «returned»): when someone bids more, the previous
// leader gets the coins back at once. The perk is a role (for some days or for good) the bot gives by itself, or something
// the server's team hands out (the note is sent to the winner).
module.exports = (sequelize) => {
  class Auction extends Model {}
  Auction.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false },
      messageId: { type: DataTypes.STRING, allowNull: true },
      createdBy: { type: DataTypes.STRING, allowNull: false },
      title: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' },
      roleId: { type: DataTypes.STRING, allowNull: true }, // the perk is this role; null — the team hands the perk out
      termDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // the role for this many days; 0 — for good
      note: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' }, // sent only to the winner
      startPrice: { type: DataTypes.INTEGER, allowNull: false },
      step: { type: DataTypes.INTEGER, allowNull: false },
      endsAt: { type: DataTypes.DATE, allowNull: false },
      status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'open' }, // open | ended | cancelled
      leaderId: { type: DataTypes.STRING, allowNull: true },
      price: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // the leading bid
      bids: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      extended: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // how many times a late bid moved the end
      outcome: { type: DataTypes.STRING(12), allowNull: true }, // won | none | failed (the role could not be given — coins back)
      winnerId: { type: DataTypes.STRING, allowNull: true },
      endedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'Auction', tableName: 'auctions', indexes: [{ fields: ['status', 'endsAt'] }, { fields: ['guildId', 'status'] }] }
  );
  return Auction;
};
