// «Язык команд» of a server: auto (by each member's Discord language), ru or en for everyone.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(guild_settings);');
  if (!cols.length || cols.some((c) => c.name === 'commandLang')) return;
  await sequelize.query("ALTER TABLE guild_settings ADD COLUMN commandLang VARCHAR(255) DEFAULT 'auto';").catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0046_command_language', up };
