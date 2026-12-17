const { DataTypes, Model } = require('sequelize');

// A Kanban card in a forum post or a channel (bot/modules/forumBoard.js): its stage, who took the task, who follows it.
// One card per post.
module.exports = (sequelize) => {
  class BoardCard extends Model {}
  BoardCard.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false }, // the post (thread) or the channel
      parentId: { type: DataTypes.STRING, allowNull: true }, // the forum
      messageId: { type: DataTypes.STRING, allowNull: true },
      title: { type: DataTypes.STRING(100), allowNull: false },
      stage: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'review' }, // review|planned|doing|check|done|declined
      createdBy: { type: DataTypes.STRING, allowNull: true },
      assigneeId: { type: DataTypes.STRING, allowNull: true },
      watchers: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      finishedAt: { type: DataTypes.DATE, allowNull: true },
      rewarded: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false } // already counted for the «close tasks» quest
    },
    { sequelize, modelName: 'BoardCard', tableName: 'board_cards', indexes: [{ unique: true, fields: ['channelId'] }, { fields: ['guildId', 'stage'] }] }
  );
  return BoardCard;
};
