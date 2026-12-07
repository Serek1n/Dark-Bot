const { DataTypes, Model } = require('sequelize');

// «Обмен рекламой»: a person pressed «Присоединиться» under an ad (hostId showed targetId). When the bot sees him join,
// the advertiser pays (coins or exchange credit); after the waiting time, if he stayed, the host is paid — else the
// advertiser gets it back. One row per person and advertised server: nobody is paid for twice.
module.exports = (sequelize) => {
  class PromoJoin extends Model {}
  PromoJoin.init(
    {
      hostId: { type: DataTypes.INTEGER, allowNull: false },
      targetId: { type: DataTypes.INTEGER, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      market: { type: DataTypes.STRING(8), allowNull: false }, // paid | free
      price: { type: DataTypes.INTEGER, allowNull: false },
      payout: { type: DataTypes.INTEGER, allowNull: true },
      // clicked → joined → settled | refunded; clicked → expired; joined refused (no coins / credit) → rejected
      status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'clicked' },
      clickedAt: { type: DataTypes.DATE, allowNull: false },
      joinedAt: { type: DataTypes.DATE, allowNull: true },
      settleAt: { type: DataTypes.DATE, allowNull: true },
      note: { type: DataTypes.STRING(200), allowNull: true }
    },
    { sequelize, modelName: 'PromoJoin', tableName: 'promo_joins', indexes: [{ unique: true, fields: ['targetId', 'userId'] }, { fields: ['hostId', 'status'] }, { fields: ['status', 'settleAt'] }] }
  );
  return PromoJoin;
};
