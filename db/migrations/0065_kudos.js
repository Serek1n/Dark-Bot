// Благодарности за полезные сообщения: настройки — guild_settings.kudosConfig; таблицу kudos создаёт sequelize.sync().
// board_cards.rewarded — задача уже засчитана в квест «Закрыть задачи» (повторное «Готово» не засчитывается).
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'kudosConfig', "TEXT DEFAULT '{}'");
  await addColumn(sequelize, 'board_cards', 'rewarded', 'TINYINT(1) NOT NULL DEFAULT 0');
}
module.exports = { name: '0065_kudos', up };
