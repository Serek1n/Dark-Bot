const { DataTypes } = require('sequelize');

// Short replay window shared by workers and preserved on restart. No payloads or secrets.
module.exports = (sequelize) => sequelize.define('InboundReceipt', {
  hookId: { type: DataTypes.INTEGER, primaryKey: true },
  digest: { type: DataTypes.STRING(64), primaryKey: true },
  expiresAt: { type: DataTypes.DATE, allowNull: false }
}, { tableName: 'inbound_receipts', timestamps: false, indexes: [{ fields: ['expiresAt'] }] });
