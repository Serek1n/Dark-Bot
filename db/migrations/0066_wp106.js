// Биржа задач (таблица bounties), связки серверов (server_clusters, cluster_nodes) — создаёт sequelize.sync().
// Опросы: правила подсчёта (polls.rules) и веса/передачи голосов (polls.extra). Язык канала: guild_settings.channelLanguages.
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'polls', 'rules', 'TEXT');
  await addColumn(sequelize, 'polls', 'extra', 'TEXT');
  await addColumn(sequelize, 'guild_settings', 'channelLanguages', "TEXT DEFAULT '{}'");
}
module.exports = { name: '0066_wp106', up };
