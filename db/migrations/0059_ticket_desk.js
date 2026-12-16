// Тикеты: кому обращение передано (по очереди или /ticket assign), когда команда впервые ответила и когда было
// напоминание о сроке ответа (bot/modules/tickets.js) — tickets.assigneeId, firstReplyAt, slaWarnedAt.
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'tickets', 'assigneeId', 'VARCHAR(255)');
  await addColumn(sequelize, 'tickets', 'firstReplyAt', 'DATETIME');
  await addColumn(sequelize, 'tickets', 'slaWarnedAt', 'DATETIME');
}
module.exports = { name: '0059_ticket_desk', up };
