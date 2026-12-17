// Ответы из постов форума обратно в GitHub: inbound_hooks.replyRepo («владелец/репозиторий») и replyToken (зашифрованный токен).
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'inbound_hooks', 'replyRepo', 'VARCHAR(140)');
  await addColumn(sequelize, 'inbound_hooks', 'replyToken', 'TEXT');
}
module.exports = { name: '0068_identity', up };
