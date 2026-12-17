// Clusters of servers: only the owner of every server links them, a server is in one cluster at most, 3 servers free and
// 10 with Support Pack; a ban and an unban go to the other servers (switches), a ban the cluster made does not come back
// (no loop), an already banned member is not touched, a server whose owner changed neither sends nor takes; the main
// server leaves last; announcements go to each server's channel in its language, once a minute; the panel page and rights.
process.env.DATABASE_PATH = './data/test_clusters.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'k'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const OWNER = '300000000000000301'; const OTHER = '300000000000000302'; const BAD = '300000000000000399';
const ids = ['777000000000000301', '777000000000000302', '777000000000000303', '777000000000000304', '777000000000000305'];
const [A, B, C, D, E] = ids;
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const cl = require('../bot/modules/clusters');
  const sp = require('../bot/modules/supportPack');
  let hasSp = false; sp.ownerHasSp = async () => hasSp;

  // a fake Discord: servers with bans; a ban made through the API fires the ban event like Discord does
  const guilds = new Map(); const sent = [];
  const client = { guilds: { cache: guilds } };
  const flush = () => new Promise((r) => setTimeout(r, 30));
  const makeGuild = (id, name, ownerId) => {
    const bans = new Map(); const chId = `85${id.slice(2)}`;
    const ch = { id: chId, parentId: null, send: async (p) => { sent.push({ guild: id, ...p }); } };
    const g = { id, name, ownerId, client, canBan: true,
      members: { me: { permissions: { has: () => g.canBan } } },
      channels: { cache: new Map([[chId, ch]]), fetch: async (x) => (x === chId ? ch : null) },
      bans: {
        cache: bans,
        fetch: async ({ user }) => { const b = bans.get(user); if (!b) throw new Error('Unknown Ban'); return b; },
        create: async (user, { reason }) => { if (!g.canBan) throw new Error('Missing Permissions'); bans.set(user, { user: { id: user }, reason }); setImmediate(() => cl.onBanChange('ban', { guild: g, user: { id: user } })); },
        remove: async (user) => { bans.delete(user); setImmediate(() => cl.onBanChange('unban', { guild: g, user: { id: user } })); }
      },
      ch };
    guilds.set(id, g); return g;
  };
  makeGuild(A, 'Главный', OWNER); makeGuild(B, 'Разработка', OWNER); makeGuild(C, 'EN', OWNER); makeGuild(D, 'Четвёртый', OWNER); makeGuild(E, 'Чужой', OTHER);
  // a member banned by a moderator on a server: the bot sees the ban event
  const modBan = async (gid, user, reason = 'спам') => { const g = guilds.get(gid); g.bans.cache.set(user, { user: { id: user }, reason }); return cl.onBanChange('ban', { guild: g, user: { id: user }, reason }); };
  const modUnban = async (gid, user) => { const g = guilds.get(gid); g.bans.cache.delete(user); return cl.onBanChange('unban', { guild: g, user: { id: user } }); };

  let cluster;
  await test('create: only the owner of the server; a name; a server is in one cluster', async () => {
    await assert.rejects(cl.create({ client, guildId: A, userId: OTHER, name: 'Проект' }), /только владелец/);
    await assert.rejects(cl.create({ client, guildId: A, userId: OWNER, name: 'x' }), /от 2 символов/);
    cluster = await cl.create({ client, guildId: A, userId: OWNER, name: 'Проект' });
    assert.strictEqual(cluster.hubGuildId, A);
    await assert.rejects(cl.create({ client, guildId: A, userId: OWNER, name: 'Ещё' }), /уже в кластере/);
  });

  await test('add: only own servers where the bot is; 3 free, 10 with Support Pack; the candidates list', async () => {
    let cand = await cl.candidates(client, OWNER);
    assert.deepStrictEqual(cand.map((c) => c.id).sort(), [B, C, D]);
    await assert.rejects(cl.addNode({ client, clusterId: cluster.id, guildId: E, userId: OWNER }), /не владелец/);
    await assert.rejects(cl.addNode({ client, clusterId: cluster.id, guildId: B, userId: OTHER }), /только владелец/);
    await assert.rejects(cl.addNode({ client, clusterId: cluster.id, guildId: '777000000000000399', userId: OWNER }), /Бота нет/);
    await cl.addNode({ client, clusterId: cluster.id, guildId: B, userId: OWNER });
    await cl.addNode({ client, clusterId: cluster.id, guildId: C, userId: OWNER });
    await assert.rejects(cl.addNode({ client, clusterId: cluster.id, guildId: D, userId: OWNER }), /до 3 серверов, с Support Pack — до 10/);
    hasSp = true;
    await cl.addNode({ client, clusterId: cluster.id, guildId: D, userId: OWNER });
    cand = await cl.candidates(client, OWNER);
    assert.strictEqual(cand.length, 0);
    const found = await cl.clusterOf(B);
    assert.strictEqual(found.nodes.length, 4);
    assert(cl.status(client, found.cluster, found.nodes).every((n) => n.verified && n.inBot && n.canBan));
  });

  await test('a ban goes to the other servers once, with the reason; no loop; an already banned member untouched', async () => {
    const U = '400000000000000001';
    guilds.get(D).bans.cache.set(U, { user: { id: U }, reason: 'раньше' });
    const r = await modBan(B, U, 'спам');
    await flush();
    assert.deepStrictEqual(r, { ok: 2, failed: 0, skipped: 1 });
    assert(guilds.get(A).bans.cache.get(U).reason.includes('Кластер «Проект»: бан на сервере «Разработка»: спам'));
    assert.strictEqual(guilds.get(D).bans.cache.get(U).reason, 'раньше');
    const log = cl.logOf(await db.ServerCluster.findByPk(cluster.id));
    assert.strictEqual(log.length, 1, 'the echoes of the cluster\'s own bans did not start new rounds');
    assert.strictEqual(cl.echoes.size, 0, 'every echo taken');
  });

  await test('an unban goes too; switches off — nothing', async () => {
    const U = '400000000000000001';
    let r = await modUnban(A, U);
    await flush();
    assert(r.ok === 3 && ![B, C, D].some((g) => guilds.get(g).bans.cache.has(U)), JSON.stringify(r));
    await db.ServerCluster.update({ syncBans: false, syncUnbans: false }, { where: { id: cluster.id } });
    r = await modBan(A, '400000000000000002');
    assert.strictEqual(r, null);
    assert(!guilds.get(B).bans.cache.has('400000000000000002'));
    await db.ServerCluster.update({ syncBans: true, syncUnbans: true }, { where: { id: cluster.id } });
  });

  await test('a server without the right to ban counts as failed; a changed owner neither sends nor takes', async () => {
    const U = '400000000000000003';
    guilds.get(C).canBan = false;
    let r = await modBan(A, U);
    await flush();
    assert(r.ok === 2 && r.failed === 1, JSON.stringify(r));
    guilds.get(C).canBan = true;
    guilds.get(D).ownerId = BAD; // sold the server
    r = await modBan(D, '400000000000000004');
    assert.strictEqual(r, null, 'a server of another owner does not speak for the cluster');
    r = await modBan(A, '400000000000000005');
    await flush();
    assert(r.ok === 2 && r.failed === 1 && !guilds.get(D).bans.cache.has('400000000000000005'), JSON.stringify(r));
    const found = await cl.clusterOf(A);
    assert.strictEqual(cl.status(client, found.cluster, found.nodes).find((n) => n.guildId === D).verified, false);
  });

  await test('announcements: each server\'s channel, in its language; once a minute; only the owner', async () => {
    const i18n = require('../i18n');
    await db.ClusterNode.update({ announceChannelId: guilds.get(A).ch.id }, { where: { guildId: A } });
    await db.ClusterNode.update({ announceChannelId: guilds.get(C).ch.id }, { where: { guildId: C } });
    i18n.setChannelLangs(C, { [guilds.get(C).ch.id]: 'en' });
    await assert.rejects(cl.announce({ client, clusterId: cluster.id, userId: OTHER, ru: 'x' }), /только его владелец/);
    await assert.rejects(cl.announce({ client, clusterId: cluster.id, userId: OWNER }), /текст/);
    const r = await cl.announce({ client, clusterId: cluster.id, userId: OWNER, ru: 'Привет @everyone', en: 'Hello' });
    assert.deepStrictEqual(r, { sent: 2, failed: 0, noChannel: 2 });
    assert.strictEqual(sent.find((s) => s.guild === A).content, 'Привет @everyone');
    assert.strictEqual(sent.find((s) => s.guild === C).content, 'Hello');
    assert(sent.every((s) => s.allowedMentions.parse.length === 0), 'no pings');
    await assert.rejects(cl.announce({ client, clusterId: cluster.id, userId: OWNER, ru: 'ещё' }), /раза в минуту/);
    cl.lastAnnounce.clear();
  });

  // ---- the panel ----
  let viewer = OWNER; let access = { full: true, scopes: new Set() };
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: viewer }; q.access = access; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => { const g = guilds.get(id); return g ? { id, name: g.name, icon: null, owner_id: g.ownerId } : null; },
    getUsers: async () => ({}), getBotGuildIds: async () => new Set(ids),
    getGuildChannels: async (id) => { const g = guilds.get(id); return g ? [{ id: g.ch.id, name: 'новости', type: 0 }] : []; }, getGuildRoles: async () => []
  });
  stub('botBridge.js', { getClient: () => client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 10);
  app.use('/dashboard', require('../web/routes/dashboard/clusters'));
  app.use((e, q, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = (g) => `http://127.0.0.1:${server.address().port}/dashboard/${g}`;
  const post = (g, p, body) => fetch(base(g) + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: the page shows the servers, their state, the log; the owner sees the management', async () => {
    const r = await fetch(base(A) + '/moderation-cluster'); const html = await r.text();
    assert.strictEqual(r.status, 200, html.slice(0, 500));
    for (const m of ['Проект', 'Разработка', 'сменился владелец', 'Общие баны', 'Объявление на все серверы', 'Распустить кластер', 'Последние общие действия']) assert(html.includes(m), m);
    viewer = OTHER;
    const h2 = await (await fetch(base(B) + '/moderation-cluster')).text();
    assert(h2.includes('Канал объявлений этого сервера') && !h2.includes('Распустить кластер') && !h2.includes('Объявление на все серверы'), 'not the owner: no management');
    viewer = OWNER;
  });

  await test('panel: options, this server\'s channel, a foreign channel refused; not the owner refused', async () => {
    let r = await post(A, '/moderation-cluster/options', { name: 'Проект 2', syncBans: 'on' });
    assert(r.headers.get('location').includes('saved=1'));
    const c = await db.ServerCluster.findByPk(cluster.id);
    assert(c.name === 'Проект 2' && c.syncBans && !c.syncUnbans);
    r = await post(B, '/moderation-cluster/channel', { channelId: guilds.get(A).ch.id });
    assert(r.headers.get('location').includes('error='), 'a channel of another server');
    r = await post(B, '/moderation-cluster/channel', { channelId: guilds.get(B).ch.id });
    assert.strictEqual((await db.ClusterNode.findOne({ where: { guildId: B } })).announceChannelId, guilds.get(B).ch.id);
    viewer = OTHER;
    r = await post(A, '/moderation-cluster/options', { name: 'Захват' });
    assert(decodeURIComponent(r.headers.get('location')).includes('только владелец'));
    r = await post(A, '/moderation-cluster/announce', { ru: 'x' });
    assert(decodeURIComponent(r.headers.get('location')).includes('только его владелец'));
    viewer = OWNER;
    r = await post(B, '/moderation-cluster/announce', { ru: 'x' });
    assert(decodeURIComponent(r.headers.get('location')).includes('с основного сервера'));
    r = await post(A, '/moderation-cluster/announce', { ru: 'Новости' });
    assert(r.headers.get('location').includes('sent=3'), r.headers.get('location'));
  });

  await test('panel: the main server leaves last; a server of another owner may leave by itself; dissolve', async () => {
    let r = await post(A, '/moderation-cluster/remove', { guild: A });
    assert(decodeURIComponent(r.headers.get('location')).includes('уходит последним'));
    viewer = BAD; // the new owner of D takes it out
    r = await post(D, '/moderation-cluster/remove', { guild: D });
    assert(r.headers.get('location').includes('clusterleft'), r.headers.get('location'));
    viewer = OWNER;
    r = await post(A, '/moderation-cluster/remove', { guild: B });
    assert(r.headers.get('location').includes('clusterleft'));
    r = await post(A, '/moderation-cluster/dissolve', {});
    assert(r.headers.get('location').includes('clustergone'));
    assert.strictEqual(await db.ClusterNode.count(), 0);
    assert.strictEqual(await db.ServerCluster.count(), 0);
    const html = await (await fetch(base(A) + '/moderation-cluster')).text();
    assert(html.includes('Создать кластер'));
  });

  await test('the page is a tab of moderation; the rights: «Настройки сервера»', async () => {
    const access2 = require('../web/utils/access');
    assert.deepStrictEqual(access2.scopeFor('GET', '/moderation-cluster'), ['settings.core']);
    assert.deepStrictEqual(access2.scopeFor('POST', '/moderation-cluster/announce'), ['settings.core']);
    const M = require('../web/modules');
    assert.strictEqual(M.moduleOfPage('moderation-cluster')?.key, 'moderation');
    const bus = require('../bot/utils/domainEvents');
    assert(bus.EVENTS['cluster.joined'] && bus.EVENTS['cluster.synced']);
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
