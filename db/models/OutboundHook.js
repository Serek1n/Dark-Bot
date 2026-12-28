const { DataTypes, Model } = require('sequelize');

// An outgoing webhook of a server (bot/modules/outboundHooks.js): events of the bus go as signed JSON to an https address
// of the admins. The address (it may carry a token of the receiver) and the signing secret are kept encrypted
// (db/crypto.js); only the host is kept open, for the list. «log» holds the last deliveries for the panel.
module.exports = (sequelize) => {
  class OutboundHook extends Model {}
  OutboundHook.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      url: { type: DataTypes.TEXT, allowNull: false },
      host: { type: DataTypes.STRING(255), allowNull: false },
      events: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      secret: { type: DataTypes.TEXT, allowNull: false },
      enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      failures: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // failed deliveries in a row
      disabledReason: { type: DataTypes.STRING(200), allowNull: true },
      sent: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      queueDrops: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      log: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      createdBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'OutboundHook', tableName: 'outbound_hooks', indexes: [{ fields: ['guildId'] }] }
  );
  return OutboundHook;
};
