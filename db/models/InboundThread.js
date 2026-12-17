const { DataTypes, Model } = require('sequelize');

// The forum post kept for one outside item of an incoming webhook (an issue number, an order id): later updates of the
// same item go into the same post, and its state picks the post's tags.
module.exports = (sequelize) => {
  class InboundThread extends Model {}
  InboundThread.init(
    {
      hookId: { type: DataTypes.INTEGER, allowNull: false },
      itemKey: { type: DataTypes.STRING(100), allowNull: false },
      threadId: { type: DataTypes.STRING, allowNull: false },
      state: { type: DataTypes.STRING(60), allowNull: true }
    },
    { sequelize, modelName: 'InboundThread', tableName: 'inbound_threads', indexes: [{ unique: true, fields: ['hookId', 'itemKey'] }] }
  );
  return InboundThread;
};
