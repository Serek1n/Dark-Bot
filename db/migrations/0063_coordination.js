// Сбор групп (/lfg) и живые очереди (/queue): настройки — guild_settings.coordConfig.
// Таблицы lfg_groups, lfg_members, help_queues и queue_entries создаёт sequelize.sync().
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'coordConfig', "TEXT DEFAULT '{}'");
}
module.exports = { name: '0063_coordination', up };
