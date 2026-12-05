// The AI check of pictures in messages: its settings (bot/modules/imageMod.js).
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(guild_settings);');
  if (!cols.length || cols.some((c) => c.name === 'imageModConfig')) return;
  await sequelize.query("ALTER TABLE guild_settings ADD COLUMN imageModConfig TEXT DEFAULT '{}';").catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0040_image_mod', up };
