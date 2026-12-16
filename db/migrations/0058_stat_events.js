// Этап 1, шаг S2: счётчики событий из шины (bot/utils/domainEvents.js) в статистике сервера по дням —
// guild_stat_days.ticketsOpened, ticketsClosed, modCases, raidAlarms. NULL — день, когда ещё не считали.
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  for (const c of ['ticketsOpened', 'ticketsClosed', 'modCases', 'raidAlarms']) await addColumn(sequelize, 'guild_stat_days', c, 'INTEGER');
}
module.exports = { name: '0058_stat_events', up };
