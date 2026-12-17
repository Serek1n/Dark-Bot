const { DataTypes, Model } = require('sequelize');

// An incoming webhook of a server (bot/modules/inboundHooks.js): an outside service posts JSON to
// /hooks/in/<slug>/<token>, the bot turns it into a message by the admin's field map and posts it to a channel — or keeps
// one forum post per outside item (an issue, an order…) and writes the updates into it. Only a hash of the token is kept;
// the signing secret (optional, HMAC-SHA256) is kept encrypted (db/crypto.js).
module.exports = (sequelize) => {
  class InboundHook extends Model {}
  InboundHook.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      slug: { type: DataTypes.STRING(32), allowNull: false, unique: true },
      tokenHash: { type: DataTypes.STRING(64), allowNull: false },
      signingSecret: { type: DataTypes.TEXT, allowNull: true },
      signatureHeader: { type: DataTypes.STRING(60), allowNull: false, defaultValue: 'x-hub-signature-256' },
      channelId: { type: DataTypes.STRING, allowNull: false },
      template: { type: DataTypes.TEXT, allowNull: false, defaultValue: '{}' }, // { content, title, description, url, color, footer, fields, buttonLabel, buttonUrl }
      filter: { type: DataTypes.TEXT, allowNull: false, defaultValue: '{}' }, // { path, values: [] } — deliver only when the value is one of these
      bridge: { type: DataTypes.TEXT, allowNull: false, defaultValue: '{}' }, // forum: { keyPath, statePath, tags: { value: tagName }, close: [] }
      enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      createdBy: { type: DataTypes.STRING, allowNull: true },
      received: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      delivered: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      lastAt: { type: DataTypes.DATE, allowNull: true },
      lastStatus: { type: DataTypes.STRING(24), allowNull: true },
      // forum replies go back to GitHub as issue comments: «owner/repo» and a token that may write comments (encrypted)
      replyRepo: { type: DataTypes.STRING(140), allowNull: true },
      replyToken: { type: DataTypes.TEXT, allowNull: true }
    },
    { sequelize, modelName: 'InboundHook', tableName: 'inbound_hooks', indexes: [{ fields: ['guildId'] }] }
  );
  return InboundHook;
};
