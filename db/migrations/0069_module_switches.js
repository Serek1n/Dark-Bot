// Общие выключатели модулей «Сбор групп и очереди» и «Тур новичка и база знаний»: включены у всех серверов, как и раньше.
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'groupsEnabled', 'TINYINT(1) DEFAULT 1');
  await addColumn(sequelize, 'guild_settings', 'onboardingEnabled', 'TINYINT(1) DEFAULT 1');
}
module.exports = { name: '0069_module_switches', up };
