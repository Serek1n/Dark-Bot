const { DataTypes, Model } = require('sequelize');

// A person's email: the contact for purchases (refunds, disputes) — required before paying in rubles. Taken from Discord
// at sign-in (the «email» scope, only a verified address) or typed by the person in the wallet; one typed by hand is
// never overwritten by Discord's. Deleted with «Мои данные» → delete; each paid order keeps its own copy (RubOrder.email).
module.exports = (sequelize) => {
  class UserEmail extends Model {}
  UserEmail.init(
    {
      userId: { type: DataTypes.STRING, primaryKey: true },
      email: { type: DataTypes.STRING(254), allowNull: false },
      source: { type: DataTypes.STRING(10), defaultValue: 'discord' } // discord | manual
    },
    { sequelize, modelName: 'UserEmail', tableName: 'user_emails' }
  );
  return UserEmail;
};
