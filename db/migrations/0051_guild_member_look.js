// «Оформление → Для участников» of a server (db/models/GuildSettings.js → memberLook, bot/modules/memberLook.js): the bot's
// banner and description on this server and the theme of the pages the members open. The name and the logo stay Dark's.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(guild_settings);');
  if (!cols.length || cols.some((c) => c.name === 'memberLook')) return;
  await sequelize.query('ALTER TABLE guild_settings ADD COLUMN memberLook TEXT;').catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0051_guild_member_look', up };
