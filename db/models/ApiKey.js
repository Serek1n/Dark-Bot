const { DataTypes, Model } = require('sequelize');

// An API key of a server (bot/modules/apiKeys.js, docs/plan/06-SECURITY-REVIEW-API.md): a site or a game server of the
// owners reads levels and balances and, with «economy.write», moves the server's coins through /api/v1/ext. The key is
// «dk_<prefix>_<secret>»: only the prefix (to find the row) and a sha256 of the whole key are kept; the key is shown once.
module.exports = (sequelize) => {
  class ApiKey extends Model {}
  ApiKey.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      name: { type: DataTypes.STRING(60), allowNull: false },
      prefix: { type: DataTypes.STRING(16), allowNull: false, unique: true },
      keyHash: { type: DataTypes.STRING(64), allowNull: false },
      scopes: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      dailyLimit: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 10000 }, // coins moved per day (sum of |amount|)
      expiresAt: { type: DataTypes.DATE, allowNull: true },
      lastUsedAt: { type: DataTypes.DATE, allowNull: true },
      uses: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      createdBy: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'ApiKey', tableName: 'api_keys', indexes: [{ fields: ['guildId'] }] }
  );
  return ApiKey;
};
