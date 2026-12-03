// Master TZ, stage 0: the new tables and columns (also on an older database), modConfig v2 (punishRoles, the long ladder,
// the old fields converted both ways), appearance v2 read from v1 + brandConfig + pollConfig, the track card's metadata.
process.env.DATABASE_PATH = './data/test_tz2_stage0.sqlite';
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

(async () => {
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };

  // an «older» database: playlist_tracks / playlists / panel_audit without the new columns
  const { Sequelize } = require('sequelize');
  const old = new Sequelize({ dialect: 'sqlite', storage: process.env.DATABASE_PATH, logging: false });
  await old.query('CREATE TABLE playlists (id INTEGER PRIMARY KEY AUTOINCREMENT, ownerId VARCHAR(255) NOT NULL, name VARCHAR(60) NOT NULL, shareCode VARCHAR(12) UNIQUE, plays INTEGER NOT NULL DEFAULT 0, source VARCHAR(255), createdAt DATETIME, updatedAt DATETIME);');
  await old.query("CREATE TABLE playlist_tracks (id INTEGER PRIMARY KEY AUTOINCREMENT, playlistId INTEGER NOT NULL, position INTEGER NOT NULL, title VARCHAR(300) NOT NULL, url VARCHAR(500), source VARCHAR(20) NOT NULL DEFAULT 'youtube', durationSec INTEGER NOT NULL DEFAULT 0, thumbnail VARCHAR(500), query VARCHAR(300), createdAt DATETIME, updatedAt DATETIME);");
  await old.query("INSERT INTO playlists (ownerId, name, createdAt, updatedAt) VALUES ('U1', 'old', '2025-01-01', '2025-01-01');");
  await old.close();

  const db = require('../db'); await db.init();
  const { GuildPreset, MiniGameStats, Playlist, PlaylistTrack, PanelAudit, PanelRoleAccess, sequelize } = db;

  await test('migration adds the new columns to an older database', async () => {
    const cols = async (t) => (await sequelize.query(`PRAGMA table_info(${t});`))[0].map((c) => c.name);
    const pt = await cols('playlist_tracks'); ['artist', 'album', 'addedBy', 'addedAt'].forEach((c) => assert(pt.includes(c), `playlist_tracks.${c}`));
    const pl = await cols('playlists'); assert(pl.includes('scope') && pl.includes('guildId'), 'playlists scope/guildId');
    const pa = await cols('panel_audit'); ['targetSection', 'beforeJson', 'afterJson', 'rollbackOfId'].forEach((c) => assert(pa.includes(c), `panel_audit.${c}`));
    assert((await cols('panel_role_access')).includes('syncWithPreset'), 'syncWithPreset');
    const p = await Playlist.findOne({ where: { name: 'old' } });
    assert(p && p.scope === 'personal', 'an old playlist is personal');
  });

  await test('GuildPreset: unique per guild + scope + name, scope checked', async () => {
    await GuildPreset.create({ guildId: 'G', scope: 'mod_reasons', name: 'Спам', payloadJson: '{"reason":"spam"}' });
    await GuildPreset.create({ guildId: 'G', scope: 'automod', name: 'Спам' });
    await GuildPreset.create({ guildId: 'G2', scope: 'mod_reasons', name: 'Спам' });
    let dup = false; try { await GuildPreset.create({ guildId: 'G', scope: 'mod_reasons', name: 'Спам' }); } catch { dup = true; }
    assert(dup, 'duplicate rejected');
    let bad = false; try { await GuildPreset.create({ guildId: 'G', scope: 'nope', name: 'X' }); } catch { bad = true; }
    assert(bad, 'unknown scope rejected');
  });

  await test('MiniGameStats: one row per guild + user + game', async () => {
    await MiniGameStats.create({ guildId: 'G', userId: 'U', game: 'rps', wins: 1 });
    await MiniGameStats.create({ guildId: 'G', userId: 'U', game: 'dice' });
    let dup = false; try { await MiniGameStats.create({ guildId: 'G', userId: 'U', game: 'rps' }); } catch { dup = true; }
    assert(dup, 'duplicate rejected');
  });

  await test('PanelAudit and PanelRoleAccess take the new fields', async () => {
    const a = await PanelAudit.create({ guildId: 'G', userId: 'U', action: 'settings.update', targetSection: 'mod', beforeJson: '{"a":1}', afterJson: '{"a":2}' });
    const b = await PanelAudit.create({ guildId: 'G', userId: 'U', action: 'settings.rollback', targetSection: 'mod', rollbackOfId: a.id });
    assert(b.rollbackOfId === a.id, 'rollbackOfId');
    const r = await PanelRoleAccess.create({ guildId: 'G', targetType: 'role', targetId: '500000000000000001', presetId: 'custom:3', syncWithPreset: true });
    assert(r.syncWithPreset === true, 'syncWithPreset');
  });

  await test('playlist tracks keep artist / album / addedBy / addedAt', async () => {
    const pls = require('../bot/modules/music/playlists');
    const p = await pls.create ? await pls.create('U9', 'mix') : await Playlist.create({ ownerId: 'U9', name: 'mix' });
    await pls.addTracks('U9', p.id ?? 'mix', [{ title: 'Song', url: 'https://youtu.be/x', artist: 'Band', album: 'LP' }], 'U10');
    const t = await PlaylistTrack.findOne({ where: { playlistId: p.id } });
    assert(t.artist === 'Band' && t.album === 'LP' && t.addedBy === 'U10' && t.addedAt, JSON.stringify(t.toJSON()));
  });

  const mc = require('../bot/utils/moduleConfig');
  await test('modConfig: an older server gets punishRoles from muteRoleId / quarantineRoleId / restrictRoles', async () => {
    const s = { modConfig: JSON.stringify({ muteRoleId: '111111111111111111', quarantineRoleId: '222222222222222222', restrictRoles: [{ label: 'Медиа', roleId: '333333333333333333' }] }) };
    const c = mc.read(s, 'mod');
    assert(c.punishRoles.length === 3, `3 roles, got ${c.punishRoles.length}`);
    assert(c.punishRoles[0].kind === 'role_mute' && c.punishRoles[0].roleId === '111111111111111111', 'mute');
    assert(c.punishRoles[1].kind === 'quarantine' && c.punishRoles[1].stripExistingRoles, 'quarantine strips roles');
    assert(c.punishRoles[2].kind === 'restrict' && c.punishRoles[2].label === 'Медиа', 'restrict');
    assert(c.muteRoleId === '111111111111111111', 'old field kept');
  });

  await test('modConfig: punishRoles written back to the old fields, and the old fields to punishRoles', async () => {
    const s = { modConfig: '{}' };
    mc.write(s, 'mod', { punishRoles: [
      { id: 'a', roleId: '444444444444444444', kind: 'role_mute', label: 'Тишина', perms: { SendMessages: false } },
      { id: 'b', roleId: '555555555555555555', kind: 'restrict', label: 'Без картинок', perms: { AttachFiles: false } },
      { id: 'c', roleId: '666666666666666666', kind: 'restrict', label: 'Без голоса' }
    ] });
    const raw = JSON.parse(s.modConfig);
    assert(raw.muteRoleId === '444444444444444444' && raw.quarantineRoleId === null, 'mute derived');
    assert(raw.restrictRoles.length === 2, 'restrict derived');
    assert(mc.read(s, 'mod').punishRoles[0].perms.SendMessages === false, 'perms kept');
    mc.write(s, 'mod', { quarantineRoleId: '777777777777777777' });
    const c = mc.read(s, 'mod');
    assert(c.punishRoles.some((r) => r.id === 'a'), 'own roles stay');
    assert(c.punishRoles.some((r) => r.id === 'quarantine_default' && r.roleId === '777777777777777777'), 'quarantine added');
  });

  await test('modConfig: up to 30 punish roles and 50 ladder steps, «points» and ids accepted', async () => {
    const s = { modConfig: JSON.stringify({
      punishRoles: Array.from({ length: 35 }, (_, i) => ({ roleId: String(800000000000000000n + BigInt(i)), kind: 'restrict', label: `R${i}` })),
      ladder: Array.from({ length: 60 }, (_, i) => ({ points: i + 1, action: 'warn', reason: `шаг ${i + 1}` }))
    }) };
    const c = mc.read(s, 'mod');
    assert(c.punishRoles.length === 30, `30 roles, got ${c.punishRoles.length}`);
    assert(c.punishRoles.every((r) => r.id), 'ids given');
    assert(c.ladder.length === 50, `50 steps, got ${c.ladder.length}`);
    assert(c.ladder[4].at === 5 && c.ladder[4].id === 'step_5' && c.ladder[4].reason === 'шаг 5', JSON.stringify(c.ladder[4]));
  });

  const ap = require('../bot/modules/appearance');
  await test('appearance v2 reads the v1 look, brandConfig and pollConfig', async () => {
    const s = { appearance: JSON.stringify({ theme: 'ocean', accent: '#112233', targets: { profile: { card: false } } }), brandConfig: JSON.stringify({ colorError: '#FF0000', footer: 'Мой сервер' }), pollConfig: JSON.stringify({ color: '#00ff00' }), levelUpEmbed: false };
    const v = ap.v2(s);
    assert(v.version === 2 && v.theme === 'ocean' && v.palette.accent === '#112233', 'theme/accent');
    // stage 3 gave v2 its final shape: the statuses in the palette, the footer and marks in messageStyle (read from brandConfig)
    assert(v.palette.danger === '#ff0000' && v.polls.color === '#00ff00' && v.messageStyle.footer === 'Мой сервер', JSON.stringify(v.messageStyle));
    assert(v.targets.profile.card === false && v.targets.levelUp.frame === false, 'targets from v1');
    assert(v.cardStyle.radius === 'soft' && v.cardStyle.avatarShape === 'rounded' && v.cardStyle.bgImageUrl === null, 'card defaults');
    const v2b = ap.v2({ appearance: JSON.stringify({ cardStyle: { radius: 99, avatarShape: 'hex', background: 'javascript:x', dim: -5 } }) });
    assert(v2b.cardStyle.radius === 'pill' && v2b.cardStyle.avatarShape === 'hexagon' && v2b.cardStyle.bgImageUrl === null && v2b.cardStyle.bgDim === 0, JSON.stringify(v2b.cardStyle));
  });

  const tm = require('../bot/modules/music/trackMeta');
  await test('track metadata: «Artist - Title», the source, addedAt from createdAt', async () => {
    const a = tm.meta({ title: 'Linkin Park - Numb', url: 'https://www.youtube.com/watch?v=1', durationSec: 187, createdAt: '2025-03-01T00:00:00Z' });
    assert(a.artist === 'Linkin Park' && a.title === 'Numb' && a.source === 'YouTube' && a.duration === '3:07' && a.addedAt.getUTCFullYear() === 2025, JSON.stringify(a));
    const b = tm.meta({ title: 'Untitled', source: 'spotify', artist: 'X', album: 'Y', addedAt: '2026-01-02' });
    assert(b.artist === 'X' && b.album === 'Y' && b.title === 'Untitled', JSON.stringify(b));
    const c = tm.meta({ title: 'Lonely', url: 'https://example.com/a.mp3' });
    assert(c.artist === null && c.album === null && c.duration === null, JSON.stringify(c));
  });

  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.l}${r.ok ? '' : `\n      ${r.e}`}`));
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  await sequelize.close();
  process.exit(bad.length ? 1 : 0);
})();
