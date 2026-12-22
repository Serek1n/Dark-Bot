// Защита от сноса сервера (bot/modules/antiNuke.js): счёт по автору записи журнала аудита, порог в окне, ответ —
// снять опасные роли / выгнать бота / тревожный режим, если бот не достаёт; владелец, бот и доверенные не считаются;
// одна реакция на нарушителя в 5 минут; настройки в панели. Discord заменён заглушками.
process.env.DATABASE_PATH = './data/test_anti_nuke.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { PermissionFlagsBits: P } = require('discord.js');
const G = '777000000000000091'; const OWNER = '100000000000000090'; const BOT = '100000000000000099';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

const perm = (list) => ({ has: (bit) => list.some((n) => P[n] === BigInt(bit)) });
function fakeGuild() {
  const sent = [];
  const role = (id, name, position, perms = [], extra = {}) => ({ id, name, position, managed: false, permissions: perm(perms), ...extra });
  const roles = new Map([
    [G, role(G, '@everyone', 0)],
    ['400000000000000001', role('400000000000000001', 'Модератор', 3, ['BanMembers', 'ManageChannels'])],
    ['400000000000000002', role('400000000000000002', 'Игрок', 2, [])],
    ['400000000000000003', role('400000000000000003', 'Старший админ', 9, ['Administrator'])],
    ['400000000000000004', role('400000000000000004', 'Хелпер', 1, ['ModerateMembers'])],
    ['400000000000000005', role('400000000000000005', 'Бот-интеграция', 4, ['Administrator'], { managed: true })]
  ]);
  const g = { id: G, ownerId: OWNER, client: { user: { id: BOT } }, sent, removed: [], kicked: [] };
  g.roles = { cache: roles };
  const mk = (id, roleIds, extra = {}) => {
    const rs = new Map(roleIds.map((r) => [r, roles.get(r)]));
    const highest = [...rs.values()].sort((a, b) => b.position - a.position)[0] || roles.get(G);
    return { id, guild: g, user: { bot: false }, kickable: true, roles: { cache: rs, highest, remove: async (ids) => { g.removed.push([id, ids]); } },
      kick: async () => { g.kicked.push(id); }, ...extra };
  };
  const members = new Map([
    ['200000000000000001', mk('200000000000000001', ['400000000000000001', '400000000000000002', '400000000000000004'])],
    ['200000000000000002', mk('200000000000000002', ['400000000000000003'])],
    ['200000000000000003', mk('200000000000000003', ['400000000000000005'], { user: { bot: true } })],
    ['200000000000000004', mk('200000000000000004', ['400000000000000001'])],
    [OWNER, mk(OWNER, ['400000000000000003'])]
  ]);
  g.members = { me: { id: BOT, roles: { highest: { id: '400000000000000008', position: 5 } } }, fetch: async (id) => members.get(id) || null };
  const log = { id: '300000000000000001', send: async (p) => { sent.push(p); return { id: '1' }; } };
  g.channels = { cache: new Map([['300000000000000001', log]]) };
  return g;
}
const entry = (action, executorId, extra = {}) => ({ action, executorId, ...extra });

(async () => {
  const db = require('../db'); await db.init();
  const mc = require('../bot/utils/moduleConfig');
  const nuke = require('../bot/modules/antiNuke');
  const settings = await db.GuildSettings.create({ guildId: G, moderationEnabled: true, modLogChannelId: '300000000000000001' });
  const setCfg = async (o) => { mc.write(settings, 'mod', { antiNuke: true, nukeChannels: 3, nukeRoles: 3, nukeBans: 5, nukeWindowSec: 60, nukeLockdown: true, nukeTrusted: [], ...o }); await settings.save(); };
  const bus = require('../bot/utils/domainEvents');

  await test('off by default: nothing is counted', async () => {
    nuke._reset();
    assert.strictEqual(mc.read(settings, 'mod').antiNuke, false);
    for (let i = 0; i < 10; i++) assert.strictEqual(await nuke.onAuditEntry(entry(12, '200000000000000001'), fakeGuild(), settings), null);
  });

  await test('below the threshold nothing; the third channel deletion strips only the dangerous roles the bot can remove', async () => {
    nuke._reset(); await setCfg({});
    const g = fakeGuild(); const seen = []; const off = bus.on('nuke.detected', (e) => seen.push(e));
    assert.strictEqual(await nuke.onAuditEntry(entry(12, '200000000000000001'), g, settings), null);
    assert.strictEqual(await nuke.onAuditEntry(entry(12, '200000000000000001'), g, settings), null);
    const r = await nuke.onAuditEntry(entry(12, '200000000000000001'), g, settings);
    assert.strictEqual(r.action, 'stripped'); assert.strictEqual(r.kind, 'channels');
    assert.deepStrictEqual(g.removed, [['200000000000000001', ['400000000000000001', '400000000000000004']]], 'not «Игрок»');
    assert.ok(g.sent.length === 1 && /Защита от сноса сервера/.test(JSON.stringify(g.sent[0])) && /Модератор/.test(JSON.stringify(g.sent[0])), 'the moderators are told');
    await bus.drain(); off();
    assert.strictEqual(seen.length, 1); assert.strictEqual(seen[0].action, 'stripped');
  });

  await test('one answer per offender in 5 minutes', async () => {
    const g = fakeGuild();
    for (let i = 0; i < 6; i++) assert.strictEqual(await nuke.onAuditEntry(entry(12, '200000000000000001'), g, settings), null);
  });

  await test('kinds are counted apart: 2 channels + 2 roles is not 3 of anything', async () => {
    nuke._reset(); const g = fakeGuild();
    for (const a of [12, 12, 32, 32]) assert.strictEqual(await nuke.onAuditEntry(entry(a, '200000000000000004'), g, settings), null);
    assert.ok((await nuke.onAuditEntry(entry(32, '200000000000000004'), g, settings)).kind === 'roles');
  });

  await test('bans and kicks count together; a prune counts as many', async () => {
    nuke._reset(); const g = fakeGuild();
    assert.strictEqual(await nuke.onAuditEntry(entry(22, '200000000000000004'), g, settings), null);
    assert.strictEqual(await nuke.onAuditEntry(entry(20, '200000000000000004'), g, settings), null);
    const r = await nuke.onAuditEntry(entry(21, '200000000000000004', { extra: { removed: 40 } }), g, settings);
    assert.strictEqual(r.kind, 'bans'); assert.strictEqual(r.action, 'stripped');
  });

  await test('the window: actions older than it are forgotten', async () => {
    nuke._reset(); const g = fakeGuild();
    const real = Date.now;
    try {
      Date.now = () => real() - 120_000;
      await nuke.onAuditEntry(entry(12, '200000000000000004'), g, settings); await nuke.onAuditEntry(entry(12, '200000000000000004'), g, settings);
    } finally { Date.now = real; }
    assert.strictEqual(await nuke.onAuditEntry(entry(12, '200000000000000004'), g, settings), null);
  });

  await test('out of reach (a role above the bot): the lockdown of the server', async () => {
    nuke._reset(); const g = fakeGuild(); let started = null;
    const ld = require('../bot/modules/lockdown'); const real = ld.start;
    ld.start = async (guild, o) => { started = o; return { ok: true }; };
    try {
      for (let i = 0; i < 2; i++) await nuke.onAuditEntry(entry(32, '200000000000000002'), g, settings);
      const r = await nuke.onAuditEntry(entry(32, '200000000000000002'), g, settings);
      assert.strictEqual(r.action, 'lockdown'); assert.ok(started && started.auto && started.pauseInvites && /удаление ролей/.test(started.reason));
      assert.ok(!g.removed.length, 'nothing stripped');
    } finally { ld.start = real; }
  });

  await test('out of reach with the lockdown off: only the message', async () => {
    nuke._reset(); await setCfg({ nukeLockdown: false }); const g = fakeGuild();
    for (let i = 0; i < 2; i++) await nuke.onAuditEntry(entry(32, '200000000000000002'), g, settings);
    assert.strictEqual((await nuke.onAuditEntry(entry(32, '200000000000000002'), g, settings)).action, 'alert');
    assert.ok(/ничего не смог/.test(JSON.stringify(g.sent[0])));
    await setCfg({});
  });

  await test('a bot doing it (its role is an integration one) is kicked', async () => {
    nuke._reset(); const g = fakeGuild();
    for (let i = 0; i < 2; i++) await nuke.onAuditEntry(entry(12, '200000000000000003'), g, settings);
    const r = await nuke.onAuditEntry(entry(12, '200000000000000003'), g, settings);
    assert.strictEqual(r.action, 'kicked'); assert.deepStrictEqual(g.kicked, ['200000000000000003']);
  });

  await test('the owner, the bot itself, trusted people and members of trusted roles are not counted', async () => {
    nuke._reset(); await setCfg({ nukeTrusted: ['200000000000000004', '400000000000000004'] }); const g = fakeGuild();
    for (const who of [OWNER, BOT, '200000000000000004', '200000000000000001']) {
      for (let i = 0; i < 5; i++) assert.strictEqual(await nuke.onAuditEntry(entry(12, who), g, settings), null, who);
    }
    assert.ok(!g.removed.length && !g.sent.length);
    await setCfg({});
  });

  await test('the audit log event: only counted kinds read the settings', async () => {
    const ev = require('../bot/events/antiNuke');
    assert.strictEqual(ev.name, 'guildAuditLogEntryCreate');
    let read = 0; const lv = require('../bot/modules/leveling'); const real = lv.getOrCreateSettings;
    lv.getOrCreateSettings = async (...a) => { read++; return real(...a); };
    try {
      await ev.execute(entry(10, '200000000000000004'), fakeGuild()); // ChannelCreate
      assert.strictEqual(read, 0);
      await ev.execute(entry(12, '200000000000000004'), fakeGuild());
      assert.strictEqual(read, 1);
    } finally { lv.getOrCreateSettings = real; }
  });

  await test('panel: the settings are saved (thresholds, trusted roles and people)', async () => {
    const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
    stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
    stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: OWNER }; q.access = { full: true, scopes: new Set() }; n(); } });
    stub('discordApi.js', { getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [], getGuildRoles: async () => [{ id: '400000000000000001', name: 'Модератор', position: 3 }],
      getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: { get: async () => ({ data: [] }) } });
    const express = require('express');
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use((q, s, n) => { s.locals.t = (x) => x; n(); });
    require('../web/modules');
    app.use('/dashboard', require('../web/routes/dashboard/moderation'));
    const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
    try {
      const body = new URLSearchParams([['_fields', 'antiNuke,nukeChannels,nukeRoles,nukeBans,nukeWindowSec,nukeLockdown,nukeTrusted'], ['antiNuke', 'on'], ['nukeChannels', '4'], ['nukeRoles', '5'], ['nukeBans', '7'], ['nukeWindowSec', '90'],
        ['nukeTrusted', '400000000000000001'], ['nukeTrusted', '200000000000000004 200000000000000005']]);
      const r = await fetch(`${base}/moderation/modcfg`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
      assert.strictEqual(r.status, 302);
      const c = mc.read(await db.GuildSettings.findByPk(G), 'mod');
      assert.ok(c.antiNuke && c.nukeChannels === 4 && c.nukeRoles === 5 && c.nukeBans === 7 && c.nukeWindowSec === 90 && !c.nukeLockdown, JSON.stringify(c));
      assert.deepStrictEqual(c.nukeTrusted.sort(), ['200000000000000004', '200000000000000005', '400000000000000001']);
      const page = await (await fetch(`${base}/moderation-settings`)).text();
      assert.ok(/Защита от сноса сервера/.test(page) && /id="antinuke"/.test(page) && /200000000000000004 200000000000000005/.test(page), 'the page shows it');
    } finally { server.close(); }
  });

  await test('while the answer is fresh, the next entries of the attack make no requests to Discord; all dangerous roles go', async () => {
    nuke._reset(); await setCfg({});
    const g = fakeGuild(); let asked = 0; const real = g.members.fetch;
    const who = '200000000000000001';
    g.roles.cache.set('400000000000000006', { id: '400000000000000006', name: 'Пинги', position: 1, managed: false, permissions: perm(['MentionEveryone']) });
    (await real(who)).roles.cache.set('400000000000000006', g.roles.cache.get('400000000000000006'));
    g.members.fetch = async (id) => { asked++; return real(id); };
    for (let i = 0; i < 12; i++) await nuke.onAuditEntry(entry(12, who), g, settings);
    assert.strictEqual(asked, 1, 'asked once: ' + asked); assert.strictEqual(g.removed.length, 1);
    assert(g.removed[0][1].includes('400000000000000006') && !g.removed[0][1].includes('400000000000000002'), String(g.removed[0][1]));
    nuke._reset(); g.removed.length = 0;
    await Promise.all(Array.from({ length: 6 }, () => nuke.onAuditEntry(entry(12, who), g, settings)));
    assert.strictEqual(g.removed.length, 1, 'entries at the same moment — one answer');
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  await db.sequelize.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
