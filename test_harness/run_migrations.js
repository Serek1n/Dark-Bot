// Fresh databases, upgrades with recorded legacy migrations, and idempotent restarts.
process.env.DATABASE_PATH = './data/test_migrations.sqlite';
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
(async () => {
  const db = require('../db');
  const q = (sql) => db.sequelize.query(sql).then(([r]) => r);
  await db.init();
  const names = async () => (await q('SELECT name FROM schema_migrations ORDER BY name')).map((r) => r.name);
  const files = fs.readdirSync('./db/migrations').filter((f) => /^\d{4}_/.test(f)).map((f) => f.replace(/\.js$/, '')).sort();
  assert.deepStrictEqual(await names(), files, 'every migration is recorded once');
  const cols = async (t) => (await q(`PRAGMA table_info(${t})`)).map((c) => c.name);
  const guildCols = (await cols('guild_settings')).sort();
  assert((await cols('guild_settings')).includes('voiceSkipMuted'));

  // The old release already recorded 0001, 0002 and 0003. Recreate its schema while keeping that history.
  const legacy = files.filter((name) => name !== '0074_level_tracks_and_crystals');
  const addedColumns = {
    member_profiles: ['chatXp', 'chatLevel', 'voiceXp', 'voiceLevel', 'crystals', 'dailyStreak'],
    guild_settings: ['voiceXpPerMinute', 'voiceMinMembers', 'voiceSkipMuted', 'levelRolesReplace', 'chatEnabled',
      'voiceEnabled', 'crystalName', 'chatCoinsPerMessage', 'voiceCoinsPerMinute', 'dailyCoins', 'shopEnabled',
      'shopLogChannelId', 'crystalsPerLevel', 'dailyStreakBonus', 'dailyStreakMax'],
    level_roles: ['track']
  };
  await db.MemberProfile.create({ guildId: 'g', userId: 'u', xp: 500, level: 3, balance: 123 });
  await db.LevelRole.create({ guildId: 'g', level: 3, roleId: 'old-role' });
  for (const index of ['level_roles_guild_track_level', 'member_profiles_guild_chat', 'member_profiles_guild_voicexp']) {
    await q(`DROP INDEX ${index}`);
  }
  for (const [table, columns] of Object.entries(addedColumns)) {
    for (const column of columns) await q(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  }
  await q('CREATE UNIQUE INDEX old_level_roles ON level_roles (guildId, level)');
  await q("DELETE FROM schema_migrations WHERE name = '0074_level_tracks_and_crystals'");
  assert.deepStrictEqual(await names(), legacy);
  const previous = await q("SELECT * FROM schema_migrations WHERE name <> '0074_level_tracks_and_crystals' ORDER BY name");
  await db.init();
  for (const [table, columns] of Object.entries(addedColumns)) {
    const actual = await cols(table);
    for (const column of columns) assert(actual.includes(column), `${table}.${column}`);
  }
  const p = await db.MemberProfile.findOne({ where: { guildId: 'g', userId: 'u' } });
  assert.deepStrictEqual([Number(p.chatXp), Number(p.voiceXp), Number(p.xp), Number(p.balance)], [500, 0, 500, 123]);
  const role = await db.LevelRole.findOne({ where: { guildId: 'g', level: 3 } });
  assert.deepStrictEqual([role.track, role.roleId], ['total', 'old-role']);
  assert(!(await q('PRAGMA index_list(level_roles)')).some((row) => row.name === 'old_level_roles'));
  assert((await q('PRAGMA index_list(level_roles)')).some((row) => row.name === 'level_roles_guild_track_level' && row.unique));
  for (const index of ['member_profiles_guild_chat', 'member_profiles_guild_voicexp']) {
    assert((await q('PRAGMA index_list(member_profiles)')).some((row) => row.name === index));
  }
  assert.deepStrictEqual(await names(), files);
  assert.deepStrictEqual(await q("SELECT * FROM schema_migrations WHERE name <> '0074_level_tracks_and_crystals' ORDER BY name"), previous);

  // The legacy indices can also still be pending on a partially upgraded database.
  await q('DROP INDEX member_profiles_guild_chat');
  await q('DROP INDEX level_roles_guild_track_level');
  await q('ALTER TABLE member_profiles DROP COLUMN chatXp');
  await q('ALTER TABLE level_roles DROP COLUMN track');
  await q("DELETE FROM schema_migrations WHERE name IN ('0002_tracks_and_cases', '0003_indexes', '0074_level_tracks_and_crystals')");
  await db.init();
  assert.deepStrictEqual(await names(), files);
  assert((await cols('member_profiles')).includes('chatXp'));
  assert((await cols('level_roles')).includes('track'));

  // Deploying to a database that already tracks both sources preserves its split.
  await db.MemberProfile.create({ guildId: 'g', userId: 'split', xp: 900, level: 4, chatXp: 300, voiceXp: 600, crystals: 7 });
  await q("DELETE FROM schema_migrations WHERE name = '0074_level_tracks_and_crystals'");
  await db.init();
  const split = await db.MemberProfile.findOne({ where: { guildId: 'g', userId: 'split' } });
  assert.deepStrictEqual([Number(split.xp), Number(split.chatXp), Number(split.voiceXp), Number(split.crystals)], [900, 300, 600, 7]);

  const before = await q('SELECT * FROM schema_migrations ORDER BY name');
  await db.init();
  assert.deepStrictEqual(await q('SELECT * FROM schema_migrations ORDER BY name'), before);

  const retired = ['betaEnabled', 'reactionRolesEnabled', 'interactiveEnabled'];
  for (const column of retired) {
    assert(!guildCols.includes(column), 'fresh install omits ' + column);
    await q(`ALTER TABLE guild_settings ADD COLUMN "${column}" INTEGER`);
  }
  await q("DELETE FROM schema_migrations WHERE name = '0083_retired_settings'");
  await db.init();
  assert.deepStrictEqual((await cols('guild_settings')).sort(), guildCols, 'older and fresh installs agree');
  assert.deepStrictEqual(await names(), files);
  await db.sequelize.close();
  console.log('migrations OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
