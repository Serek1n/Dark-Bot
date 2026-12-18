// «ИИ-собеседник» (bot/modules/chatAi.js): its switch (off for every server until an admin turns it on) and its settings.
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'chatAiEnabled', 'TINYINT(1) DEFAULT 0');
  await addColumn(sequelize, 'guild_settings', 'chatAiConfig', "TEXT DEFAULT '{}'");
}
module.exports = { name: '0070_chat_ai', up };
