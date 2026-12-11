// «Изменить плитки» on the settings pages (db/models/UserPref.js → tileLayout, bot/modules/tileLayout.js): the order of the
// tiles a person chose, the wide ones and the hidden ones, per page. Only theirs; the settings of the server do not change.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(user_prefs);');
  if (!cols.length || cols.some((c) => c.name === 'tileLayout')) return;
  await sequelize.query('ALTER TABLE user_prefs ADD COLUMN tileLayout TEXT;').catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0052_user_tile_layout', up };
