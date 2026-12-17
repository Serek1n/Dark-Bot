const { DataTypes, Model } = require('sequelize');

// A role a server gives to members who linked an outside account of one kind (GitHub, Twitch, Steam) on /me.
module.exports = (sequelize) => {
  class LinkRole extends Model {}
  LinkRole.init(
    {
      guildId: { type: DataTypes.STRING, allowNull: false },
      provider: { type: DataTypes.STRING(16), allowNull: false },
      roleId: { type: DataTypes.STRING, allowNull: false }
    },
    { sequelize, modelName: 'LinkRole', tableName: 'link_roles', indexes: [{ unique: true, fields: ['guildId', 'provider'] }] }
  );
  return LinkRole;
};
