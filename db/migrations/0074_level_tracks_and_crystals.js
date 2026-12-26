// Reapply the level-track schema for databases that already recorded the original migrations.
const COLUMN_ADDITIONS = [
  { table: 'member_profiles', column: 'chatXp', ddl: 'BIGINT DEFAULT 0' },
  { table: 'member_profiles', column: 'chatLevel', ddl: 'INTEGER DEFAULT 0' },
  { table: 'member_profiles', column: 'voiceXp', ddl: 'BIGINT DEFAULT 0' },
  { table: 'member_profiles', column: 'voiceLevel', ddl: 'INTEGER DEFAULT 0' },
  { table: 'member_profiles', column: 'crystals', ddl: 'BIGINT DEFAULT 0' },
  { table: 'level_roles', column: 'track', ddl: "VARCHAR(255) NOT NULL DEFAULT 'total'" },
  { table: 'guild_settings', column: 'voiceXpPerMinute', ddl: 'INTEGER DEFAULT 10' },
  { table: 'guild_settings', column: 'voiceMinMembers', ddl: 'INTEGER DEFAULT 2' },
  { table: 'guild_settings', column: 'voiceSkipMuted', ddl: 'TINYINT(1) DEFAULT 1' },
  { table: 'guild_settings', column: 'levelRolesReplace', ddl: 'TINYINT(1) DEFAULT 0' },
  { table: 'guild_settings', column: 'chatEnabled', ddl: 'TINYINT(1) DEFAULT 1' },
  { table: 'guild_settings', column: 'voiceEnabled', ddl: 'TINYINT(1) DEFAULT 1' },
  { table: 'guild_settings', column: 'crystalName', ddl: "VARCHAR(255) DEFAULT 'кристаллы'" },
  { table: 'guild_settings', column: 'chatCoinsPerMessage', ddl: 'INTEGER DEFAULT 5' },
  { table: 'guild_settings', column: 'voiceCoinsPerMinute', ddl: 'INTEGER DEFAULT 5' },
  { table: 'guild_settings', column: 'dailyCoins', ddl: 'INTEGER DEFAULT 100' },
  { table: 'guild_settings', column: 'shopEnabled', ddl: 'TINYINT(1) DEFAULT 1' },
  { table: 'guild_settings', column: 'shopLogChannelId', ddl: 'VARCHAR(255)' },
  { table: 'guild_settings', column: 'crystalsPerLevel', ddl: 'INTEGER DEFAULT 1' },
  { table: 'member_profiles', column: 'dailyStreak', ddl: 'INTEGER DEFAULT 0' },
  { table: 'guild_settings', column: 'dailyStreakBonus', ddl: 'INTEGER DEFAULT 10' },
  { table: 'guild_settings', column: 'dailyStreakMax', ddl: 'INTEGER DEFAULT 7' },
];

async function ensureColumns(sequelize, transaction) {
  const columns = new Map();
  for (const { table, column, ddl } of COLUMN_ADDITIONS) {
    if (!columns.has(table)) {
      const [rows] = await sequelize.query(`PRAGMA table_info(${table})`, { transaction });
      columns.set(table, new Set(rows.map((row) => row.name)));
    }
    if (!columns.get(table).has(column)) {
      await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`, { transaction });
    }
  }
}

async function up({ sequelize }) {
  await sequelize.transaction({ type: 'IMMEDIATE' }, async (transaction) => {
    await ensureColumns(sequelize, transaction);
    await sequelize.query(`UPDATE member_profiles SET chatXp = xp, chatLevel = level
      WHERE COALESCE(chatXp, 0) = 0 AND COALESCE(voiceXp, 0) = 0 AND xp > 0`, { transaction });
    for (const [name, columns] of [
      ['member_profiles_guild_chat', 'guildId, chatXp'],
      ['member_profiles_guild_voicexp', 'guildId, voiceXp']
    ]) await sequelize.query(`CREATE INDEX IF NOT EXISTS ${name} ON member_profiles (${columns})`, { transaction });

    const [indexes] = await sequelize.query('PRAGMA index_list(level_roles)', { transaction });
    for (const { name, unique, origin } of indexes) {
      if (!unique || origin !== 'c') continue;
      const quoted = '"' + name.replaceAll('"', '""') + '"';
      const [info] = await sequelize.query(`PRAGMA index_info(${quoted})`, { transaction });
      if (info.map((column) => column.name).sort().join(',') === 'guildId,level') {
        await sequelize.query(`DROP INDEX IF EXISTS ${quoted}`, { transaction });
      }
    }
    await sequelize.query('CREATE UNIQUE INDEX IF NOT EXISTS level_roles_guild_track_level ON level_roles (guildId, track, level)', { transaction });
  });
}

module.exports = { name: '0074_level_tracks_and_crystals', up, ensureColumns };
