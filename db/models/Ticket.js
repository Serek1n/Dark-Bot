const { DataTypes, Model } = require('sequelize');

module.exports = (sequelize) => {
  class Ticket extends Model {}
  Ticket.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      number: { type: DataTypes.INTEGER, allowNull: false }, // per-server number: ticket-0001
      status: { type: DataTypes.STRING, defaultValue: 'open' }, // open | closed
      closedBy: { type: DataTypes.STRING, allowNull: true },
      closedAt: { type: DataTypes.DATE, allowNull: true },
      category: { type: DataTypes.STRING, allowNull: true }, // the topic the member chose (its label)
      answers: { type: DataTypes.TEXT, allowNull: true }, // JSON: [{ q, a }] from the form of the topic
      lastActivityAt: { type: DataTypes.DATE, allowNull: true }, // the last message in the channel (auto-close)
      warnedAt: { type: DataTypes.DATE, allowNull: true }, // the «closes soon» warning was sent
      rating: { type: DataTypes.INTEGER, allowNull: true }, // 1–5 from the author after closing
      transcript: { type: DataTypes.TEXT, allowNull: true }, // the conversation, kept for the panel
      closeReason: { type: DataTypes.STRING, allowNull: true },
      assigneeId: { type: DataTypes.STRING, allowNull: true }, // the staff member it was handed to (in turn, or by /ticket assign)
      firstReplyAt: { type: DataTypes.DATE, allowNull: true }, // the first message of someone else than the author
      firstReplyBy: { type: DataTypes.STRING, allowNull: true }, // who wrote it (since 4.10.0; the staff's work in the statistics)
      slaWarnedAt: { type: DataTypes.DATE, allowNull: true } // the «no answer in time» note was sent
    },
    { sequelize, modelName: 'Ticket', tableName: 'tickets', indexes: [{ fields: ['guildId', 'status'] }, { fields: ['channelId'] }] }
  );
  return Ticket;
};
