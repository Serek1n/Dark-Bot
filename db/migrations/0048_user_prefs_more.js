// Personal settings on user_prefs: the language of what only the person sees, no ping on level-up, quiet reminders, and the
// Support Pack frame of the profile card (db/models/UserPref.js).
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(user_prefs);');
  if (!cols.length) return;
  const list = [
    ['lang', "lang VARCHAR(4) NOT NULL DEFAULT 'auto'"],
    ['levelPing', 'levelPing TINYINT(1) NOT NULL DEFAULT 1'],
    ['quietReminders', 'quietReminders TINYINT(1) NOT NULL DEFAULT 0'],
    ['cardFrame', 'cardFrame VARCHAR(16)']
  ];
  for (const [name, sql] of list) {
    if (cols.some((c) => c.name === name)) continue;
    await sequelize.query(`ALTER TABLE user_prefs ADD COLUMN ${sql};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  }
}
module.exports = { name: '0048_user_prefs_more', up };
