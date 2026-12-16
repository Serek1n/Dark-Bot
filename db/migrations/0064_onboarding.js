// Тур новичка и база знаний: настройки — guild_settings.onboardConfig.
// Таблицы onboard_steps, onboard_runs, wiki_articles и wiki_reads создаёт sequelize.sync().
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'onboardConfig', "TEXT DEFAULT '{}'");
}
module.exports = { name: '0064_onboarding', up };
