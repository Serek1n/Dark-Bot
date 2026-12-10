// The personal theme of the panel from the design gallery (db/models/UserPref.js → panelDesignId, bot/modules/designs.js).
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(user_prefs);');
  if (!cols.length || cols.some((c) => c.name === 'panelDesignId')) return;
  await sequelize.query('ALTER TABLE user_prefs ADD COLUMN panelDesignId INTEGER;').catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0049_user_panel_design', up };
