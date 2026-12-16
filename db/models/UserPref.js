const { DataTypes, Model } = require('sequelize');

// A person's own choices that hold on every server (bot/modules/userData.js):
// - dmOff: no optional private messages from the bot (level-ups, achievements, reminders that a temporary role ended…).
//   Messages about his own punishment or appeal still come.
// - lang: the language of what only he sees — hidden replies to his commands, forms, private messages ('auto' — as before:
//   the server's language, in DMs his Discord language). Public messages keep the server's language.
// - levelPing: false — the level-up message names him without pinging.
// - quietReminders: his reminders come without a sound or a notification (Discord's silent message).
// - cardFrame: the frame of his profile card, a Support Pack cosmetic (bot/modules/spCosmetics.js); drawn only while the
//   status in support_packs allows it.
// - panelDesignId: his colour theme of the panel from the design gallery (bot/modules/designs.js); used while he has it.
// - panelTheme: his own theme made in «Оформление → Тема панели» (JSON { on, data }, data as a panel design's); a gallery
//   theme chosen later takes its place, the own one stays kept.
// - tileLayout: «Изменить плитки» — per settings page, the order of the tiles, the wide and the hidden ones (JSON, see
//   bot/modules/tileLayout.js). Only how the page looks to them.
// - historyView: how this moderator wants member histories shown — in /mod history and on the member's page in the panel
//   (JSON, see bot/modules/memberHistory.js). Only how it looks to them.
module.exports = (sequelize) => {
  class UserPref extends Model {}
  UserPref.init(
    {
      userId: { type: DataTypes.STRING, primaryKey: true },
      dmOff: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      lang: { type: DataTypes.STRING(4), allowNull: false, defaultValue: 'auto' },
      levelPing: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      quietReminders: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      cardFrame: { type: DataTypes.STRING(16), allowNull: true },
      panelDesignId: { type: DataTypes.INTEGER, allowNull: true },
      panelTheme: { type: DataTypes.TEXT, allowNull: true },
      tileLayout: { type: DataTypes.TEXT, allowNull: true },
      historyView: { type: DataTypes.TEXT, allowNull: true }
    },
    { sequelize, modelName: 'UserPref', tableName: 'user_prefs' }
  );
  return UserPref;
};
