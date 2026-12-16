const { DataTypes, Model } = require('sequelize');

// A place in a live queue (bot/modules/helpQueues.js). status: waiting → called → done, or left (the member left the
// queue, or waited longer than a day). waitSeconds — from joining to being called, for the statistics. roomId and
// threadId — the private voice room and thread made for the call. Kept 30 days.
module.exports = (sequelize) => {
  class QueueEntry extends Model {}
  QueueEntry.init(
    {
      queueId: { type: DataTypes.INTEGER, allowNull: false },
      guildId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      question: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' },
      status: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'waiting' }, // waiting | called | done | left
      calledBy: { type: DataTypes.STRING, allowNull: true },
      calledAt: { type: DataTypes.DATE, allowNull: true },
      waitSeconds: { type: DataTypes.INTEGER, allowNull: true },
      roomId: { type: DataTypes.STRING, allowNull: true },
      threadId: { type: DataTypes.STRING, allowNull: true },
      doneAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'QueueEntry', tableName: 'queue_entries', indexes: [{ fields: ['queueId', 'status'] }, { fields: ['guildId', 'createdAt'] }] }
  );
  return QueueEntry;
};
