const { DataTypes, Model } = require('sequelize');

// The referral program (bot/modules/referrals.js): who invited whom. One row per invited person (he can be invited once),
// written when a new person signs in for the first time after opening an invitation link (?ref=<inviter's Discord ID>).
// serverGuildId / serverAt: the server of the invited person that earned the inviter his reward for a server (once);
// purchaseAt: when the inviter got his share of the invited person's first purchase (once).
module.exports = (sequelize) => {
  class Referral extends Model {}
  Referral.init(
    {
      invitedId: { type: DataTypes.STRING(20), allowNull: false, unique: true },
      inviterId: { type: DataTypes.STRING(20), allowNull: false },
      serverGuildId: { type: DataTypes.STRING(20), allowNull: true },
      serverAt: { type: DataTypes.DATE, allowNull: true },
      purchaseAt: { type: DataTypes.DATE, allowNull: true }
    },
    { sequelize, modelName: 'Referral', tableName: 'referrals', indexes: [{ fields: ['inviterId'] }] }
  );
  return Referral;
};
