// The «Роли по реакциям и кнопкам» module is removed: its two tables and its two on/off switches go away with it.
// DROP COLUMN needs SQLite 3.35+; on an older one the unused columns simply stay (nothing reads them any more).
async function up({ sequelize }) {
  await sequelize.query('DROP TABLE IF EXISTS reaction_roles;');
  await sequelize.query('DROP TABLE IF EXISTS interactive_messages;');
  const [cols] = await sequelize.query('PRAGMA table_info(guild_settings);');
  for (const column of ['reactionRolesEnabled', 'interactiveEnabled']) {
    if (!cols.some((c) => c.name === column)) continue;
    await sequelize.query(`ALTER TABLE guild_settings DROP COLUMN ${column};`).catch(() => {});
  }
}
module.exports = { name: '0056_drop_reaction_roles', up };
