const { DataTypes, Model } = require('sequelize');

// Who has a design of the gallery (bot/modules/designs.js) — once per person. via: free (free or made by Dark), coins (bought,
// `price` paid, the author got `authorShare`), plus (taken with Support Pack+, the platform paid the author `authorShare`),
// author (his own design). The person can then put it on any server whose look he may change, or on his panel.
module.exports = (sequelize) => {
  class DesignPurchase extends Model {}
  DesignPurchase.init(
    {
      designId: { type: DataTypes.INTEGER, allowNull: false },
      userId: { type: DataTypes.STRING, allowNull: false },
      via: { type: DataTypes.STRING(8), allowNull: false },
      price: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      authorShare: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }
    },
    {
      sequelize, modelName: 'DesignPurchase', tableName: 'design_purchases',
      indexes: [{ unique: true, fields: ['designId', 'userId'] }, { fields: ['userId'] }]
    }
  );
  return DesignPurchase;
};
