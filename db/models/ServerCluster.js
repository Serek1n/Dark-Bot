const { DataTypes, Model } = require('sequelize');

// A cluster of servers of one project (bot/modules/clusters.js): the main server (hub) and its linked servers (cluster_nodes).
// Only the owner of every server may link them, and a server whose owner changed stops taking part until it is the same
// person again. What the cluster shares: bans, unbans and quarantines (each a switch), linked roles (a VIP role on one
// server opens a role on another) and announcements sent from the main server.
module.exports = (sequelize) => {
  class ServerCluster extends Model {}
  ServerCluster.init(
    {
      name: { type: DataTypes.STRING(60), allowNull: false },
      ownerId: { type: DataTypes.STRING, allowNull: false }, // the owner of every server of the cluster
      hubGuildId: { type: DataTypes.STRING, allowNull: false },
      syncBans: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      syncUnbans: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      syncQuarantine: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // a quarantine and its lift go to the other servers
      // JSON: linked roles [{ fromGuild, fromRole, toGuild, toRole }] — the role «to» is held only by members with the role «from»
      roleLinks: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      log: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' } // JSON: the last shared actions [{ at, kind, from, userId, ok, failed }]
    },
    { sequelize, modelName: 'ServerCluster', tableName: 'server_clusters', indexes: [{ fields: ['ownerId'] }] }
  );
  return ServerCluster;
};
