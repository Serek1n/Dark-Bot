const { DataTypes, Model } = require('sequelize');

// A delivery of an outgoing webhook that is not finished yet (bot/modules/outboundHooks.js): it survives a restart of the
// bot and is sent again after it. Removed when it is delivered, finally failed, its hook is deleted, or after a day.
// body is the JSON that goes out — only the event's own fields (IDs and names), never the address or the secret.
module.exports = (sequelize) => {
  class OutboundDelivery extends Model {}
  OutboundDelivery.init(
    {
      hookId: { type: DataTypes.INTEGER, allowNull: false },
      event: { type: DataTypes.STRING(60), allowNull: false },
      delivery: { type: DataTypes.STRING(40), allowNull: false },
      body: { type: DataTypes.TEXT, allowNull: false },
      tries: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      dueAt: { type: DataTypes.DATE, allowNull: false }
    },
    { sequelize, modelName: 'OutboundDelivery', tableName: 'outbound_deliveries', updatedAt: false, indexes: [{ fields: ['hookId'] }, { fields: ['createdAt'] }] }
  );
  return OutboundDelivery;
};
