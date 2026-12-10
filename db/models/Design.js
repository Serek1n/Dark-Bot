const { DataTypes, Model } = require('sequelize');

// The design gallery (bot/modules/designs.js): a look made by a person (or by Dark itself, `official`) and shared on the
// site — free or for DARK Coins. kind: 'bot' — the look of the bot on a server (colours, card style, headlines of the
// cards, colours of moderation); 'panel' — a personal colour theme of the panel and the platform's pages. `data` holds only
// checked values (colours #rrggbb, known choices, an https picture), never CSS or code. A design is seen by others only
// after the platform's moderation (status published).
module.exports = (sequelize) => {
  class Design extends Model {}
  Design.init(
    {
      authorId: { type: DataTypes.STRING, allowNull: true }, // null: made by Dark
      official: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      slug: { type: DataTypes.STRING(40), allowNull: true, unique: true }, // the official designs: a stable key
      kind: { type: DataTypes.STRING(8), allowNull: false }, // bot | panel
      title: { type: DataTypes.STRING(60), allowNull: false },
      description: { type: DataTypes.STRING(500), allowNull: true },
      data: { type: DataTypes.TEXT, allowNull: false },
      price: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // DARK Coins; 0 — free
      status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'pending' }, // pending | published | rejected | hidden
      reason: { type: DataTypes.STRING(300), allowNull: true }, // why it was turned down or hidden
      reviewedBy: { type: DataTypes.STRING, allowNull: true },
      reviewedAt: { type: DataTypes.DATE, allowNull: true },
      installs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 } // people who took it (bought, free, SP+)
    },
    {
      sequelize, modelName: 'Design', tableName: 'designs',
      indexes: [{ fields: ['status', 'kind'] }, { fields: ['authorId'] }]
    }
  );
  return Design;
};
