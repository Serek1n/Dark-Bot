const { DataTypes, Model } = require('sequelize');

// A live queue to hosts — mentors, interviewers, senior support (/queue, bot/modules/helpQueues.js): a card with
// «Встать в очередь»; a host presses «Вызвать следующего» and the bot makes a private voice room and a private thread
// with the question. hostRoles — JSON list of role IDs; none — members with «Управлять сервером».
module.exports = (sequelize) => {
  class HelpQueue extends Model {}
  HelpQueue.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false },
      messageId: { type: DataTypes.STRING, allowNull: true },
      hostRoles: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      open: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      createdBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'HelpQueue', tableName: 'help_queues', indexes: [{ fields: ['guildId'] }] }
  );
  return HelpQueue;
};
