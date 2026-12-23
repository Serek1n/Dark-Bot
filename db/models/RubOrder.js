const { DataTypes, Model } = require('sequelize');

// A purchase of DARK Coins for rubles through Platega (bot/modules/rubShop.js). Made on the site by a signed-in Discord user
// (the coins always go to HIS wallet). transactionId: Platega's id of the payment, unique — one payment credits once.
// status: created → paid | canceled; canceled → paid (late confirmation); paid → chargeback. packageKey: a tariff, or 'custom' for a sum of one's own.
module.exports = (sequelize) => {
  class RubOrder extends Model {}
  RubOrder.init(
    {
      userId: { type: DataTypes.STRING, allowNull: false },
      packageKey: { type: DataTypes.STRING(20), allowNull: false },
      coins: { type: DataTypes.INTEGER, allowNull: false },
      amount: { type: DataTypes.INTEGER, allowNull: false }, // rubles, whole
      status: { type: DataTypes.STRING(12), defaultValue: 'created' },
      transactionId: { type: DataTypes.STRING(64), allowNull: true, unique: true },
      payUrl: { type: DataTypes.STRING(600), allowNull: true },
      email: { type: DataTypes.STRING(254), allowNull: true }, // the buyer's contact at the moment of the order
      paidAt: { type: DataTypes.DATE, allowNull: true },
      source: { type: DataTypes.STRING(48), allowNull: true } // where the buyer came from (web/middleware/visitSource.js), for the funnel
    },
    { sequelize, modelName: 'RubOrder', tableName: 'rub_orders', indexes: [{ fields: ['userId'] }, { fields: ['status'] }] }
  );
  return RubOrder;
};
