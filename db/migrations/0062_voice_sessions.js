// Голос: настройки пульта в чате комнаты, групп, фокус-таймера и вопросов сцены — guild_settings.voicePlusConfig.
// Таблицы voice_sessions, voice_unmutes и stage_questions создаёт sequelize.sync().
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'voicePlusConfig', "TEXT DEFAULT '{}'");
}
module.exports = { name: '0062_voice_sessions', up };
