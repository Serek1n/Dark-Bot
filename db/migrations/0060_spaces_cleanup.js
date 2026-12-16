// Пространства проектов и уборка неактивных веток и каналов (bot/modules/spaces.js): их настройки —
// guild_settings.spaceConfig и cleanupConfig. Сами пространства — таблица project_spaces, её создаёт sequelize.sync().
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'spaceConfig', "TEXT DEFAULT '{}'");
  await addColumn(sequelize, 'guild_settings', 'cleanupConfig', "TEXT DEFAULT '{}'");
}
module.exports = { name: '0060_spaces_cleanup', up };
