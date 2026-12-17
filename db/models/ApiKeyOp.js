const { DataTypes, Model } = require('sequelize');

// One coin operation made with an API key, by its idempotency key: a repeated request gets the first answer and changes
// nothing. Kept 7 days (bot/modules/apiKeys.js cleans them).
module.exports = (sequelize) => {
  class ApiKeyOp extends Model {}
  ApiKeyOp.init(
    {
      keyId: { type: DataTypes.INTEGER, allowNull: false },
      opKey: { type: DataTypes.STRING(80), allowNull: false },
      response: { type: DataTypes.TEXT, allowNull: false, defaultValue: '{}' }
    },
    { sequelize, modelName: 'ApiKeyOp', tableName: 'api_key_ops', updatedAt: false, indexes: [{ unique: true, fields: ['keyId', 'opKey'] }, { fields: ['createdAt'] }] }
  );
  return ApiKeyOp;
};
