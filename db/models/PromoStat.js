const { DataTypes, Model } = require('sequelize');

// «Обмен рекламой» by day: as a host (posts, ads shown, presses, presses refused) and as an advertiser (shown, pressed).
module.exports = (sequelize) => {
  class PromoStat extends Model {}
  PromoStat.init(
    {
      communityId: { type: DataTypes.INTEGER, allowNull: false },
      day: { type: DataTypes.STRING(10), allowNull: false },
      hostPosts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      hostShows: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      hostClicks: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      hostRefused: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      adShows: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      adClicks: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { sequelize, modelName: 'PromoStat', tableName: 'promo_stats', timestamps: false, indexes: [{ unique: true, fields: ['communityId', 'day'] }] }
  );
  return PromoStat;
};
