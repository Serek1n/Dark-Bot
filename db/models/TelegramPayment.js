const { DataTypes } = require('sequelize');

// Inbox for acknowledged payment updates. Removed only after creditPurchase has committed.
module.exports = (sequelize) => sequelize.define('TelegramPayment', {
  chargeId: { type: DataTypes.STRING, primaryKey: true },
  message: { type: DataTypes.TEXT, allowNull: false },
  attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
}, { tableName: 'telegram_payments' });
