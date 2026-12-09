const { DataTypes, Model } = require('sequelize');

// «Обмен рекламой» (bot/modules/communityAds.js): the plan of a server in the catalog. One row per community.
// As a host (tariff): the bot posts other servers of the chosen categories in the chosen channel. As an advertiser:
// shown on other servers for exchange credit (buyFree) and / or for DARK Coins of the server's wallet (buyBudget a day).
module.exports = (sequelize) => {
  class PromoPlan extends Model {}
  PromoPlan.init(
    {
      communityId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
      guildId: { type: DataTypes.STRING, allowNull: false },
      tariff: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'off' }, // off | exchange | standard | partner | showcase (the last two: Support Pack)
      channelId: { type: DataTypes.STRING, allowNull: true },
      categories: { type: DataTypes.STRING, allowNull: true }, // the categories it shows, comma-separated (≤ 3, ≤ 6 with Support Pack)
      modes: { type: DataTypes.TEXT, allowNull: true }, // Support Pack: the market of each category, JSON { gaming: 'free' | 'paid' | 'both' }
      buyFree: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      buyBudget: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // DARK Coins a day for paid shows
      credit: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // exchange credit (DARK Coins' worth, not coins)
      markup: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // Support Pack+: % on top of the price of paid shows here (0–50)
      bid: { type: DataTypes.INTEGER, allowNull: true }, // the most it pays for a join from a paid ad; null — the platform's price
      shownPrices: { type: DataTypes.TEXT, allowNull: true }, // the prices of the paid ads of its last showcase, JSON { communityId: coins }
      starterGiven: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      quality: { type: DataTypes.FLOAT, allowNull: true }, // Q of the plan, 0..1
      value: { type: DataTypes.FLOAT, allowNull: true }, // V of the server, 0..1
      deficit: { type: DataTypes.FLOAT, allowNull: true }, // D, 0..1: promotion works at (1 − D)
      parts: { type: DataTypes.TEXT, allowNull: true }, // what Q and V were made of (JSON), for the owner
      scoredAt: { type: DataTypes.DATE, allowNull: true },
      lastPostAt: { type: DataTypes.DATE, allowNull: true },
      lastMessageId: { type: DataTypes.STRING, allowNull: true },
      lastError: { type: DataTypes.STRING(300), allowNull: true },
      updatedBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'PromoPlan', tableName: 'promo_plans', indexes: [{ fields: ['tariff'] }] }
  );
  return PromoPlan;
};
