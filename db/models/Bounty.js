const { DataTypes, Model } = require('sequelize');

// A task on the server's task board (bot/modules/bounties.js): the author offers coins for a piece of work, the reward is
// held from the author's balance at once (economy_holds, toId «bty:<id>», status «bounty» → «paid» or «returned»). A member
// takes the task, a thread under the card is the place to hand the result in; the author accepts it (the reward goes to the
// worker, a «thank you» of the kind «Выполненная задача» counts in the usefulness rating) or a moderator settles a dispute.
module.exports = (sequelize) => {
  class Bounty extends Model {}
  Bounty.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      channelId: { type: DataTypes.STRING, allowNull: false },
      messageId: { type: DataTypes.STRING, allowNull: true },
      threadId: { type: DataTypes.STRING, allowNull: true }, // the place to hand the result in
      authorId: { type: DataTypes.STRING, allowNull: false },
      title: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.STRING(1000), allowNull: false, defaultValue: '' },
      reward: { type: DataTypes.INTEGER, allowNull: false },
      // open — waits for a worker · taken — in work · review — handed in · disputed — a moderator decides
      // done — paid to the worker · cancelled — the author took it back · expired — nobody did it in time (both: coins back)
      status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'open' },
      workerId: { type: DataTypes.STRING, allowNull: true },
      takenAt: { type: DataTypes.DATE, allowNull: true },
      submittedAt: { type: DataTypes.DATE, allowNull: true }, // handed in; the author has REVIEW_DAYS to answer, then it counts as accepted
      dueAt: { type: DataTypes.DATE, allowNull: false }, // after this an open task goes back to its author
      outcome: { type: DataTypes.STRING(200), allowNull: true },
      endedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'Bounty', tableName: 'bounties', indexes: [{ fields: ['guildId', 'status'] }, { fields: ['status', 'dueAt'] }, { fields: ['guildId', 'workerId', 'status'] }] }
  );
  return Bounty;
};
