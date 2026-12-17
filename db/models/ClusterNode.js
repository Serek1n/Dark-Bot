const { DataTypes, Model } = require('sequelize');

// A server in a cluster (db/models/ServerCluster.js): a server is in one cluster at most.
module.exports = (sequelize) => {
  class ClusterNode extends Model {}
  ClusterNode.init(
    {
      clusterId: { type: DataTypes.INTEGER, allowNull: false },
      guildId: { type: DataTypes.STRING, allowNull: false, unique: true },
      announceChannelId: { type: DataTypes.STRING, allowNull: true }, // where announcements of the cluster go on this server
      addedBy: { type: DataTypes.STRING, allowNull: false }
    },
    { sequelize, modelName: 'ClusterNode', tableName: 'cluster_nodes', indexes: [{ fields: ['clusterId'] }] }
  );
  return ClusterNode;
};
