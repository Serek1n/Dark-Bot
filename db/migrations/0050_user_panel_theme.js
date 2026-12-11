// The person's own theme of the panel made in «Оформление → Тема панели» (db/models/UserPref.js → panelTheme,
// bot/modules/designs.js → saveOwnPanel): the same data as a panel design, kept for that person only, no gallery.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(user_prefs);');
  if (!cols.length || cols.some((c) => c.name === 'panelTheme')) return;
  await sequelize.query('ALTER TABLE user_prefs ADD COLUMN panelTheme TEXT;').catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0050_user_panel_theme', up };
