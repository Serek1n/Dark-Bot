const { DataTypes, Model } = require('sequelize');

// The payment funnel (web/checkout.js → /platform «Платежи»): how many times the payment window was opened, per day and per
// source of the visit (utm:…, ref, site:…, direct). Only counters — no person is stored. Orders and payments of the same
// funnel are counted from rub_orders (its column source).
module.exports = (sequelize) => {
  class CheckoutOpen extends Model {}
  CheckoutOpen.init(
    {
      day: { type: DataTypes.STRING(10), allowNull: false },
      source: { type: DataTypes.STRING(48), allowNull: false },
      opened: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    { sequelize, modelName: 'CheckoutOpen', tableName: 'checkout_opens', timestamps: false, indexes: [{ unique: true, fields: ['day', 'source'] }] }
  );
  return CheckoutOpen;
};
