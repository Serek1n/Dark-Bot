const { DataTypes, Model } = require('sequelize');

// A poll for a common time (/meet, bot/modules/meetPlanner.js): the slots offered (moments, ms), the server's time
// zone they were laid out in, and the time chosen at the end. remindedAt — the reminder before the chosen time was sent.
module.exports = (sequelize) => {
  class MeetPoll extends Model {}
  MeetPoll.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false },
      messageId: { type: DataTypes.STRING, allowNull: true },
      ownerId: { type: DataTypes.STRING, allowNull: false },
      title: { type: DataTypes.STRING(100), allowNull: false },
      zone: { type: DataTypes.STRING(64), allowNull: false },
      step: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 60 },
      slots: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'open' }, // open | chosen | closed
      chosen: { type: DataTypes.BIGINT, allowNull: true },
      remindedAt: { type: DataTypes.DATE, allowNull: true },
      endedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'MeetPoll', tableName: 'meet_polls' }
  );
  return MeetPoll;
};
