// Глубокая статистика (bot/modules/statDepth.js): кто первым ответил в обращении — tickets.firstReplyBy, для работы
// команды. Таблицы member_joins и guild_channel_days создаёт sequelize.sync().
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'tickets', 'firstReplyBy', 'VARCHAR(255)');
}
module.exports = { name: '0061_stat_depth', up };
