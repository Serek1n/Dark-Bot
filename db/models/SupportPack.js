const { DataTypes, Model } = require('sequelize');

// Support Pack (bot/modules/supportPack.js): a person's paid status on the platform. Active while `until` is ahead; after
// that the person is Support Alumni for good (the row stays). Months are counted by how they were paid: rubles let one
// pay later months with DARK Coins (a month for coins per coinRatio months for rubles).
module.exports = (sequelize) => {
  class SupportPack extends Model {}
  SupportPack.init(
    {
      userId: { type: DataTypes.STRING, allowNull: false, unique: true },
      until: { type: DataTypes.DATE, allowNull: false },
      plusUntil: { type: DataTypes.DATE, allowNull: true }, // Support Pack+ while ahead (never after `until`)
      startedAt: { type: DataTypes.DATE, allowNull: false },
      rubMonths: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      coinMonths: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      grantMonths: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      lastSource: { type: DataTypes.STRING(8), allowNull: true }, // rub | coins | grant
      remindedUntil: { type: DataTypes.DATE, allowNull: true } // the end the owner was reminded of (bot/modules/supportPack.js remindEnding)
    },
    { sequelize, modelName: 'SupportPack', tableName: 'support_packs' }
  );
  return SupportPack;
};
