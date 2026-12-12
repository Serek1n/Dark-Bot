const { DataTypes, Model } = require('sequelize');

// The stored values of a server's code (store.get / store.set in bot/modules/scripts.js): one row a key, JSON value.
// Shared by all the scripts of the server; limited in keys and size.
module.exports = (sequelize) => {
  class ScriptStore extends Model {}
  ScriptStore.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      key: { type: DataTypes.STRING(100), allowNull: false },
      value: { type: DataTypes.TEXT, allowNull: false }
    },
    { sequelize, modelName: 'ScriptStore', tableName: 'script_store', indexes: [{ unique: true, fields: ['guildId', 'key'] }] }
  );
  return ScriptStore;
};
