// Master TZ, stage 0: the columns of the new contracts (guild_presets and minigame_stats are new tables: sync() makes them).
async function addColumns(sequelize, table, list) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length) return;
  for (const [name, type] of list) {
    if (cols.some((c) => c.name === name)) continue;
    await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${name} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  }
}
async function up({ sequelize }) {
  await addColumns(sequelize, 'playlist_tracks', [['artist', 'VARCHAR(200)'], ['album', 'VARCHAR(200)'], ['addedBy', 'VARCHAR(255)'], ['addedAt', 'DATETIME']]);
  await addColumns(sequelize, 'playlists', [['scope', "VARCHAR(10) NOT NULL DEFAULT 'personal'"], ['guildId', 'VARCHAR(255)']]);
  await addColumns(sequelize, 'panel_role_access', [['syncWithPreset', 'TINYINT(1) NOT NULL DEFAULT 0']]);
  await addColumns(sequelize, 'panel_audit', [['targetSection', 'VARCHAR(40)'], ['beforeJson', 'TEXT'], ['afterJson', 'TEXT'], ['rollbackOfId', 'INTEGER']]);
}
module.exports = { name: '0038_tz2_contracts', up };
