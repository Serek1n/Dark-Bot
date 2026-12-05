// Automod «Нацистские коды и лозунги» (bot/utils/extremist.js) and «Политика» (bot/utils/politics.js): their switches.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(guild_settings);');
  if (!cols.length) return;
  for (const name of ['automodExtremist', 'automodPolitics']) {
    if (cols.some((c) => c.name === name)) continue;
    await sequelize.query(`ALTER TABLE guild_settings ADD COLUMN ${name} TINYINT(1) DEFAULT 0;`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  }
}
module.exports = { name: '0041_automod_extremist', up };
