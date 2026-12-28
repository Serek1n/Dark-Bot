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
      members: { me: { permissions: { has: () => g.canBan } },
        list: async ({ limit, after }) => new Map([...g.people].sort(([a], [b]) => a.localeCompare(b)).filter(([id]) => !after || id > after).slice(0, limit)),
        fetch: async (q) => { if (q && typeof q === 'object') return new Map(g.people); const m = g.people.get(String(q)); if (!m) throw new Error('Unknown Member'); return m; } },
      people: new Map(),
      roles: { cache: new Map() },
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

  // ---- the shared quarantine and linked roles ----
  const bus = require('../bot/utils/domainEvents');
  const role = (g, id, name, perms = 0n) => { guilds.get(g).roles.cache.set(id, { id, name, permissions: { bitfield: perms }, managed: false, editable: true, position: 1 }); return id; };
  const person = (g, id, roles = []) => {
    const set = new Set(roles);
    const m = { id, user: { id, bot: false }, guild: guilds.get(g), client, partial: false,
      roles: { cache: { has: (r) => set.has(r) }, add: async (r) => { set.add(r); }, remove: async (r) => { set.delete(r); } }, _set: set };
    guilds.get(g).people.set(id, m); return m;
  };
  guilds.get(D).ownerId = OWNER;
  const c2 = await cl.create({ client, guildId: A, userId: OWNER, name: 'Сеть' });
  await cl.addNode({ client, clusterId: c2.id, guildId: B, userId: OWNER });
  await cl.addNode({ client, clusterId: c2.id, guildId: C, userId: OWNER });
  cl.start(client);

  await test('quarantine: goes to servers where the member is; not back (echo); its lift too; switched off — nothing', async () => {
    const pun = require('../bot/modules/punishments');
    const calls = [];
    const origApply = pun.apply; const origLift = pun.lift;
    pun.apply = async (g, m, kind, o) => { calls.push(['apply', g.id, m.id, o.ms, o.reason]); const row = await db.RolePunishment.create({ guildId: g.id, userId: m.id, kind, roleId: '1', reason: o.reason, active: true }); bus.emit('modcase.created', { guildId: g.id, action: 'quarantine', userId: m.id, caseNumber: 1, duration: o.ms }); return { row }; };
    pun.lift = async (g, row) => { calls.push(['lift', g.id, row.userId]); await row.update({ active: false }); bus.emit('modcase.created', { guildId: g.id, action: 'unquarantine', userId: row.userId, caseNumber: 2 }); return { ok: true }; };
    const Q = '400000000000000050';
    person(A, Q); person(B, Q); // not on C
    bus.emit('modcase.created', { guildId: A, action: 'quarantine', userId: Q, caseNumber: 9, duration: 3600000 });
    await bus.drain(); await flush(); await bus.drain();
    assert.strictEqual(calls.length, 0, 'switched off: nothing');
    await db.ServerCluster.update({ syncQuarantine: true }, { where: { id: c2.id } });
    bus.emit('modcase.created', { guildId: A, action: 'quarantine', userId: Q, caseNumber: 10, duration: 3600000 });
    await bus.drain(); await flush(); await bus.drain(); await flush();
    assert.deepStrictEqual(calls.map((x) => x.slice(0, 4)), [['apply', B, Q, 3600000]], JSON.stringify(calls));
    assert(calls[0][4].includes('Кластер «Сеть»: карантин на сервере «Главный»'));
    let log = cl.logOf(await db.ServerCluster.findByPk(c2.id));
    assert.strictEqual(log.length, 1, 'the echo from B did not start a new round');
    assert(log[0].kind === 'quarantine' && log[0].ok === 1 && log[0].skipped === 1, JSON.stringify(log[0]));
    bus.emit('modcase.created', { guildId: A, action: 'unquarantine', userId: Q, caseNumber: 11 });
    await bus.drain(); await flush(); await bus.drain(); await flush();
    assert.deepStrictEqual(calls[1], ['lift', B, Q]);
    log = cl.logOf(await db.ServerCluster.findByPk(c2.id));
    assert.strictEqual(log.length, 2);
    pun.apply = origApply; pun.lift = origLift;
  });

  await test('linked roles: only safe roles; given on getting the source role and on joining; taken on losing it and on leaving', async () => {
    const VIP = role(A, '610000000000000071', 'VIP'); const CLOSED = role(B, '610000000000000072', 'Закрытые каналы');
    const MODR = role(B, '610000000000000073', 'Модер', 1n << 2n); // ban members
    await assert.rejects(cl.setLinks({ client, clusterId: c2.id, userId: OWNER, links: [{ fromGuild: A, fromRole: VIP, toGuild: B, toRole: MODR }] }), /права модерации|управления/);
    await assert.rejects(cl.setLinks({ client, clusterId: c2.id, userId: OWNER, links: [{ fromGuild: A, fromRole: VIP, toGuild: E, toRole: CLOSED }] }), /в кластере/);
    await assert.rejects(cl.setLinks({ client, clusterId: c2.id, userId: OTHER, links: [] }), /только владелец/);
    await cl.setLinks({ client, clusterId: c2.id, userId: OWNER, links: [{ fromGuild: A, fromRole: VIP, toGuild: B, toRole: CLOSED }] });
    const V = '400000000000000060';
    const oldA = person(A, V); const onB = person(B, V);
    const newA = person(A, V, [VIP]);
    assert.strictEqual(await cl.onMemberUpdate(oldA, newA), 1);
    assert(onB._set.has(CLOSED), 'given on B');
    const lost = person(A, V, []);
    await cl.onMemberUpdate(newA, lost);
    assert(!onB._set.has(CLOSED), 'taken when VIP is lost');
    // joins B later while holding VIP on A
    const W = '400000000000000061';
    person(A, W, [VIP]);
    const joined = person(B, W);
    assert.strictEqual(await cl.onMemberAdd(joined), 1);
    assert(joined._set.has(CLOSED));
    // leaves A: loses the role on B
    await cl.onMemberRemove({ id: W, guild: guilds.get(A), client });
    guilds.get(A).people.delete(W);
    assert(!joined._set.has(CLOSED));
    // «Проверить всех»: someone given the role by hand without VIP loses it; a VIP holder gets it
    const X = '400000000000000062'; const Y = '400000000000000063';
    const handX = person(B, X, [CLOSED]); person(A, Y, [VIP]); const y = person(B, Y);
    // The source-role holder below is past the first Discord REST page.
    for (let k = 0; k < 1000; k++) person(A, String(300000000000000000n + BigInt(k)));
    const source = guilds.get(A).members;
    const list = source.list;
    try {
      source.list = (opts) => opts.after ? Promise.reject(new Error('Discord unavailable')) : list(opts);
      await assert.rejects(cl.reconcile({ client, clusterId: c2.id, userId: OWNER }), /не вернул список участников/);
      assert(handX._set.has(CLOSED) && !y._set.has(CLOSED), 'a missing page prevents all role changes');
    } finally { source.list = list; }
    const r = await cl.reconcile({ client, clusterId: c2.id, userId: OWNER });
    assert.deepStrictEqual(r, { added: 1, removed: 1 }, JSON.stringify(r));
    assert(!handX._set.has(CLOSED) && y._set.has(CLOSED));
    // the owner of the target changed: no sync
    guilds.get(B).ownerId = BAD;
    const Z = '400000000000000064'; const zB = person(B, Z);
    await cl.onMemberUpdate(person(A, Z, []), person(A, Z, [VIP]));
    assert(!zB._set.has(CLOSED));
    guilds.get(B).ownerId = OWNER;
  });

  await test('the panel: the quarantine switch, the link rows, the check button', async () => {
    const server2 = app.listen(0); const b2 = `http://127.0.0.1:${server2.address().port}/dashboard/${A}`;
    const html = await (await fetch(b2 + '/moderation-cluster')).text();
    for (const m of ['Общий карантин', 'Связанные роли', 'name="link_0_from"', 'Проверить всех', 'Главный — @VIP']) assert(html.includes(m), m);
    assert(!/value="[0-9]+:610000000000000073"[^>]*>[^<]*Модер/.test(html.split('link_0_to')[1].split('</select>')[0]), 'a moderation role is not offered as the role given');
    const r = await fetch(b2 + '/moderation-cluster/roles', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ link_0_from: `${A}:610000000000000071` }).toString() });
    assert(decodeURIComponent(r.headers.get('location')).includes('обе роли'));
    server2.close();
  });

  await test('removing a server clears its role links even if it is added again', async () => {
    const [oldLink] = cl.linksOf(await db.ServerCluster.findByPk(c2.id));
    assert(oldLink, 'the link exists before removing the node');
    await cl.removeNode({ client, clusterId: c2.id, guildId: B, userId: OWNER });
    assert.deepStrictEqual(cl.linksOf(await db.ServerCluster.findByPk(c2.id)), []);
    assert(!cl.bySource.has(A) && !cl.byTarget.has(B), 'both role indexes refresh immediately');
    await cl.addNode({ client, clusterId: c2.id, guildId: B, userId: OWNER });
    const v = '400000000000000065';
    const target = person(B, v);
    await cl.onMemberUpdate(person(A, v, []), person(A, v, [oldLink.fromRole]));
    assert(!target._set.has(oldLink.toRole));
  });

  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
