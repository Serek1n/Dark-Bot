const { DataTypes, Model } = require('sequelize');

// The times a member can make in a /meet poll: indexes into MeetPoll.slots.
module.exports = (sequelize) => {
  class MeetVote extends Model {}
  MeetVote.init(
    {
      pollId: { type: DataTypes.INTEGER, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      slots: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' }
    },
    { sequelize, modelName: 'MeetVote', tableName: 'meet_votes', indexes: [{ unique: true, fields: ['pollId', 'userId'] }] }
  );
  return MeetVote;
};
