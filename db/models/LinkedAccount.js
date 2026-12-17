const { DataTypes, Model } = require('sequelize');

// An outside account (GitHub, Twitch, Steam) a Discord user linked on /me (bot/modules/identity.js). Only the public id and
// login are kept — never the OAuth token. One outside account belongs to one Discord user. shareWithServers: the person
// allowed the servers' API keys to find them by this account (off by default).
module.exports = (sequelize) => {
  class LinkedAccount extends Model {}
  LinkedAccount.init(
    {
      userId: { type: DataTypes.STRING, allowNull: false },
      provider: { type: DataTypes.STRING(16), allowNull: false },
      externalId: { type: DataTypes.STRING(64), allowNull: false },
      login: { type: DataTypes.STRING(100), allowNull: true },
      shareWithServers: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
    },
    { sequelize, modelName: 'LinkedAccount', tableName: 'linked_accounts', indexes: [{ unique: true, fields: ['provider', 'externalId'] }, { unique: true, fields: ['userId', 'provider'] }] }
  );
  return LinkedAccount;
};
