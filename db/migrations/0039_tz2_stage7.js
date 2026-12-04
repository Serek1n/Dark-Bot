// Master TZ, stage 7: settings of the music module and of quests, the community profile of the setup wizard, and triggers v2 of
// custom commands (quests and their progress are new tables: sync() makes them).
async function addColumns(sequelize, table, list) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length) return;
  for (const [name, type] of list) {
    if (cols.some((c) => c.name === name)) continue;
    await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${name} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  }
}
async function up({ sequelize }) {
  await addColumns(sequelize, 'guild_settings', [['musicConfig', "TEXT DEFAULT '{}'"], ['questConfig', "TEXT DEFAULT '{}'"], ['setupProfile', 'VARCHAR(20)'], ['setupAt', 'DATETIME']]);
  await addColumns(sequelize, 'custom_commands', [['kind', "VARCHAR(10) NOT NULL DEFAULT 'command'"], ['conditionsJson', 'TEXT'], ['actionsJson', 'TEXT'], ['cooldownSec', 'INTEGER NOT NULL DEFAULT 3'], ['enabled', 'TINYINT(1) NOT NULL DEFAULT 1']]);
}
module.exports = { name: '0039_tz2_stage7', up };
