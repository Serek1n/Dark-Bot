const { DataTypes, Model } = require('sequelize');

// A shared verdict of moderators (bot/modules/verdicts.js): a case put to the vote of the server's moderators — by a
// moderator (/mod verdict, «Shared verdict» in a message's menu), by the text AI (textAi.js, mode «на вердикт») or from
// a report. When enough moderators chose the same answer (quorum), it is applied and written as an ordinary case.
module.exports = (sequelize) => {
  class Verdict extends Model {}
  Verdict.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      targetId: { type: DataTypes.STRING, allowNull: false }, // the member it is about
      createdBy: { type: DataTypes.STRING, allowNull: false }, // a moderator, or the bot itself
      source: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'manual' }, // manual | ai_text | report
      reason: { type: DataTypes.STRING(500), allowNull: false, defaultValue: '' },
      evidence: { type: DataTypes.STRING(1000), allowNull: true }, // the words of the message (shortened)
      channelId: { type: DataTypes.STRING, allowNull: true }, // the message it is about
      messageId: { type: DataTypes.STRING, allowNull: true },
      evidenceDigest: { type: DataTypes.STRING(64), allowNull: true },
      cardChannelId: { type: DataTypes.STRING, allowNull: true }, // the card with the buttons
      cardMessageId: { type: DataTypes.STRING, allowNull: true },
      score: { type: DataTypes.FLOAT, allowNull: true }, // the AI's score, if it raised the case
      category: { type: DataTypes.STRING(16), allowNull: true }, // what the AI saw: insult | threat (for its accuracy)
      part: { type: DataTypes.STRING(300), allowNull: true }, // the part of a long message that the AI scored highest
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'open' }, // open | decided | expired | cancelled
      decision: { type: DataTypes.STRING(10), allowNull: true }, // none | delete | warn | mute | ban
      caseNumber: { type: DataTypes.INTEGER, allowNull: true }, // the case written when it was applied
      note: { type: DataTypes.STRING(300), allowNull: true }, // what happened when it was applied (a failure, too)
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      decidedAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'Verdict', tableName: 'verdicts', indexes: [{ fields: ['guildId', 'status'] }, { fields: ['guildId', 'targetId'] }] }
  );
  return Verdict;
};
