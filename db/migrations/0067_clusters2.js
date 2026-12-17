// Кластеры серверов: общий карантин (server_clusters.syncQuarantine) и связанные роли между серверами (server_clusters.roleLinks).
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'server_clusters', 'syncQuarantine', 'TINYINT(1) NOT NULL DEFAULT 0');
  await addColumn(sequelize, 'server_clusters', 'roleLinks', "TEXT NOT NULL DEFAULT '[]'");
}
module.exports = { name: '0067_clusters2', up };
