// Снимки структуры (bot/modules/structureSnapshots.js): снимок ролей, категорий, каналов и прав; одинаковый не хранится;
// глубина (бесплатно и с Support Pack); план восстановления; шаги — роли, категории, каналы (в свои категории, права
// на новые роли), права; повтор шага ничего не дублирует; сутки — автоснимок; страницы панели. Discord заменён заглушками.
process.env.DATABASE_PATH = './data/test_snapshots.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { PermissionFlagsBits: P } = require('discord.js');
const G = '777000000000000092'; const OWNER = '100000000000000080'; const BOT = '100000000000000089';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

let seq = 500000000000000000n;
const nextId = () => String(++seq);
const pf = (v) => ({ bitfield: BigInt(v) });
function fakeGuild({ admin = true } = {}) {
  const g = { id: G, ownerId: OWNER, made: [] };
  const roles = new Map();
  const channels = new Map();
  const mkRole = (id, o) => {
    const r = { id, name: o.name, color: o.color || 0, hoist: Boolean(o.hoist), mentionable: Boolean(o.mentionable), position: o.position || 1, managed: Boolean(o.managed), permissions: pf(o.permissions || 0n), editable: o.editable !== false,
      setPermissions: async (p) => { r.permissions = pf(p); } };
    roles.set(id, r); return r;
  };
  const mkChannel = (id, o) => {
    const ows = new Map();
    for (const w of o.permissionOverwrites || []) ows.set(w.id, { id: w.id, type: w.type, allow: pf(w.allow), deny: pf(w.deny) });
    const c = { id, name: o.name, type: o.type, parentId: o.parent || o.parentId || null, rawPosition: o.position || 0, topic: o.topic || null, nsfw: Boolean(o.nsfw), rateLimitPerUser: o.rateLimitPerUser || 0,
      bitrate: o.bitrate || null, userLimit: o.userLimit || 0, isThread: () => false,
      permissionOverwrites: { cache: ows, set: async (list) => { ows.clear(); for (const w of list) ows.set(w.id, { id: w.id, type: w.type, allow: pf(w.allow), deny: pf(w.deny) }); } } };
    channels.set(id, c); return c;
  };
  mkRole(G, { name: '@everyone', position: 0, permissions: P.ViewChannel | P.SendMessages });
  mkRole('600000000000000001', { name: 'Модератор', position: 3, permissions: P.BanMembers | P.ManageMessages, color: 0xff0000, hoist: true });
  mkRole('600000000000000002', { name: 'Игрок', position: 2, permissions: 0n });
  mkRole('600000000000000003', { name: 'Бот-интеграция', position: 4, permissions: P.Administrator, managed: true });
  mkChannel('700000000000000001', { name: 'Основное', type: 4, position: 0 });
  mkChannel('700000000000000002', { name: 'чат', type: 0, parent: '700000000000000001', topic: 'общение', position: 1,
    permissionOverwrites: [{ id: G, type: 0, allow: 0n, deny: P.SendMessages }, { id: '600000000000000002', type: 0, allow: P.SendMessages, deny: 0n }] });
  mkChannel('700000000000000003', { name: 'Голос', type: 2, parent: '700000000000000001', bitrate: 64000, userLimit: 5, position: 2 });
  g.roles = { cache: roles, create: async (o) => { const r = mkRole(nextId(), { ...o, position: 1 }); g.made.push(['role', o.name, o.permissions]); return r; } };
  g.channels = { cache: channels, create: async (o) => { const c = mkChannel(nextId(), o); g.made.push(['channel', o.name, o.parent || null]); return c; } };
  g.members = { me: { id: BOT, permissions: pf(admin ? P.Administrator : P.ManageRoles | P.ManageChannels | P.SendMessages) } };
  return g;
}

(async () => {
  const db = require('../db'); await db.init();
  const snaps = require('../bot/modules/structureSnapshots');
  const mc = require('../bot/utils/moduleConfig');
  const sp = require('../bot/modules/supportPack');

  await test('a snapshot keeps roles, categories, channels and their rights; the same one is not stored twice', async () => {
    snaps._reset(); const g = fakeGuild();
    const r = await snaps.take(g, { reason: 'auto' });
    assert.ok(!r.same && r.snap.roleCount === 4 && r.snap.channelCount === 3);
    const data = JSON.parse(r.snap.data);
    assert.strictEqual(data.channels[0].type, 4, 'categories first');
    const chat = data.channels.find((c) => c.name === 'чат');
    assert.strictEqual(chat.parentId, '700000000000000001');
    assert.deepStrictEqual(chat.overwrites.map((o) => o.id).sort(), [G, '600000000000000002'].sort());
    assert.strictEqual(data.roles.find((x) => x.name === 'Модератор').permissions, String(P.BanMembers | P.ManageMessages));
    const again = await snaps.take(g, { reason: 'auto' });
    assert.ok(again.same && again.snap.id === r.snap.id && again.snap.checkedAt);
    assert.strictEqual((await snaps.list(G)).length, 1);
  });

  await test('from the panel: not more often than once a minute', async () => {
    snaps._reset(); const g = fakeGuild();
    g.roles.cache.get('600000000000000002').name = 'Игрок 2';
    const t0 = new Date('2026-12-16T10:00:00Z');
    assert.ok(!(await snaps.take(g, { now: t0 })).error);
    assert.strictEqual((await snaps.take(g, { now: new Date(+t0 + 30_000) })).error, 'often');
    assert.ok(!(await snaps.take(g, { now: new Date(+t0 + 61_000) })).error);
  });

  await test('the depth: free servers keep the last 3, with Support Pack the last 20', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} });
    const g = fakeGuild();
    for (let i = 0; i < 5; i++) { g.roles.cache.get('600000000000000002').name = `Игрок ${i}`; await snaps.take(g, { reason: 'auto', now: new Date(Date.now() + i * 1000) }); }
    const rows = await snaps.list(G);
    assert.strictEqual(rows.length, snaps.FREE_DEPTH);
    assert.strictEqual(JSON.parse((await snaps.get(G, rows[0].id)).data).roles.find((r) => r.id === '600000000000000002').name, 'Игрок 4', 'the newest kept');
    const was = sp.ownerHasSp; sp.ownerHasSp = async (id) => id === OWNER;
    try {
      assert.strictEqual(await snaps.depthOf(g), snaps.SP_DEPTH);
      for (let i = 5; i < 9; i++) { g.roles.cache.get('600000000000000002').name = `Игрок ${i}`; await snaps.take(g, { reason: 'auto', now: new Date(Date.now() + i * 1000) }); }
      assert.strictEqual((await snaps.list(G)).length, 7);
    } finally { sp.ownerHasSp = was; }
  });

  await test('the plan: what is gone and what rights changed', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} }); snaps._reset();
    const g = fakeGuild(); const { snap } = await snaps.take(g, { reason: 'auto' });
    assert.strictEqual(snaps.plan(g, snap).total, 0);
    g.roles.cache.delete('600000000000000001'); g.roles.cache.delete('600000000000000002');
    g.channels.cache.delete('700000000000000001'); g.channels.cache.delete('700000000000000002');
    g.roles.cache.get(G).permissions = pf(P.ViewChannel | P.SendMessages | P.MentionEveryone);
    const p = snaps.plan(g, snap);
    assert.deepStrictEqual(p.roles.map((r) => r.name).sort(), ['Игрок', 'Модератор']);
    assert.deepStrictEqual(p.categories.map((c) => c.name), ['Основное']);
    assert.deepStrictEqual(p.channels.map((c) => c.name), ['чат']);
    assert.deepStrictEqual(p.perms.roles.map((r) => r.name), ['@everyone']);
    assert.ok(!p.roles.some((r) => r.managed), 'roles of integrations are not made by hand');
  });

  await test('the steps: roles, categories, channels in their category with rights on the new roles, then the rights; a repeat makes nothing twice', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} }); snaps._reset();
    const g = fakeGuild(); const { snap } = await snaps.take(g, { reason: 'auto' });
    g.roles.cache.delete('600000000000000001'); g.roles.cache.delete('600000000000000002');
    g.channels.cache.delete('700000000000000001'); g.channels.cache.delete('700000000000000002');
    g.roles.cache.get(G).permissions = pf(P.ViewChannel | P.SendMessages | P.MentionEveryone);
    let r = await snaps.runStep(g, snap, 'roles'); await r.done;
    assert.strictEqual(snaps.status(G).done, 2);
    const mod = [...g.roles.cache.values()].find((x) => x.name === 'Модератор');
    assert.ok(mod && mod.id !== '600000000000000001' && mod.permissions.bitfield === (P.BanMembers | P.ManageMessages) && mod.hoist && mod.color === 0xff0000);
    assert.strictEqual((await snaps.runStep(g, snap, 'roles')).error, 'empty', 'made roles count as there');
    r = await snaps.runStep(g, snap, 'categories'); await r.done;
    r = await snaps.runStep(g, snap, 'channels'); await r.done;
    const cat = [...g.channels.cache.values()].find((c) => c.name === 'Основное');
    const chat = [...g.channels.cache.values()].find((c) => c.name === 'чат');
    assert.strictEqual(chat.parentId, cat.id, 'in its new category');
    assert.strictEqual(chat.topic, 'общение');
    const player = [...g.roles.cache.values()].find((x) => x.name === 'Игрок');
    assert.ok(chat.permissionOverwrites.cache.has(player.id) && chat.permissionOverwrites.cache.get(player.id).allow.bitfield === P.SendMessages, 'the right goes to the new role');
    assert.ok(chat.permissionOverwrites.cache.get(G).deny.bitfield === P.SendMessages);
    r = await snaps.runStep(g, snap, 'perms'); await r.done;
    assert.strictEqual(g.roles.cache.get(G).permissions.bitfield, P.ViewChannel | P.SendMessages);
    assert.strictEqual(snaps.plan(g, await snaps.get(G, snap.id)).total, 0, 'the server is like the snapshot');
    assert.strictEqual(g.made.filter((m) => m[0] === 'role').length, 2);
    assert.strictEqual(g.made.filter((m) => m[0] === 'channel').length, 2);
  });

  await test('a failed checkpoint stops creation and a retry does not duplicate the role', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} }); snaps._reset();
    const g = fakeGuild(); const { snap } = await snaps.take(g, { reason: 'auto' });
    g.roles.cache.delete('600000000000000001'); g.roles.cache.delete('600000000000000002');
    snap.update = async () => { throw new Error('test checkpoint failure'); };
    let result = await snaps.runStep(g, snap, 'roles'); await result.done;
    assert.strictEqual(g.made.filter(([type]) => type === 'role').length, 1, 'stops after the unsaved role');
    assert.strictEqual(snaps.status(G).failed, 1);
    const create = g.roles.create;
    g.roles.create = async (option) => {
      const current = await snaps.get(G, snap.id);
      assert.strictEqual(Object.keys(JSON.parse(current.restoreMap)).length, 1, 'first role is persisted before creating the next');
      return create(option);
    };
    result = await snaps.runStep(g, await snaps.get(G, snap.id), 'roles'); await result.done;
    assert.strictEqual(snaps.status(G).done, 1);
    assert.strictEqual(g.made.filter(([type]) => type === 'role').length, 2);
    assert.strictEqual(snaps.plan(g, await snaps.get(G, snap.id)).roles.length, 0);
  });

  await test('without Administrator the bot gives only the rights it has; one step at a time', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} }); snaps._reset();
    const g = fakeGuild({ admin: false }); const { snap } = await snaps.take(g, { reason: 'auto' });
    g.roles.cache.delete('600000000000000001'); g.channels.cache.delete('700000000000000003');
    const r = await snaps.runStep(g, snap, 'roles');
    assert.strictEqual((await snaps.runStep(g, snap, 'channels')).error, 'busy');
    await r.done;
    const made = g.made.find((m) => m[1] === 'Модератор');
    assert.strictEqual(made[2], 0n, 'Ban and Manage messages are not the bot\'s');
    assert.strictEqual((await snaps.runStep(g, snap, 'nope')).error, 'step');
  });

  await test('a failing item does not stop the step and is shown', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} }); snaps._reset();
    const g = fakeGuild(); const { snap } = await snaps.take(g, { reason: 'auto' });
    g.roles.cache.delete('600000000000000001'); g.roles.cache.delete('600000000000000002');
    const create = g.roles.create; g.roles.create = async (o) => { if (o.name === 'Модератор') throw new Error('Missing Permissions'); return create(o); };
    const r = await snaps.runStep(g, snap, 'roles'); await r.done;
    const st = snaps.status(G);
    assert.ok(st.done === 1 && st.failed === 1 && /Модератор: Missing Permissions/.test(st.errors[0]) && st.finishedAt);
  });

  await test('once a day: servers with the switch or with the wipe protection', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} }); snaps._reset();
    const g = fakeGuild(); const other = { ...fakeGuild(), id: '777000000000000093' };
    const settings = await require('../bot/modules/leveling').getOrCreateSettings(G);
    await require('../bot/modules/leveling').getOrCreateSettings(other.id);
    const client = { guilds: { cache: new Map([[G, g], [other.id, other]]) } };
    assert.strictEqual(await snaps.autoAll(client), 0, 'nobody wants it');
    mc.write(settings, 'mod', { antiNuke: true }); await settings.save();
    const t0 = new Date();
    assert.strictEqual(await snaps.autoAll(client, t0), 1);
    assert.strictEqual(await snaps.autoAll(client, new Date(+t0 + 3600_000)), 0, 'not again within a day');
    g.roles.cache.get('600000000000000002').name = 'Игрок новый';
    assert.strictEqual(await snaps.autoAll(client, new Date(+t0 + 25 * 3600_000)), 1);
    assert.strictEqual((await snaps.list('777000000000000093')).length, 0);
    mc.write(settings, 'mod', { antiNuke: false, snapAuto: true }); await settings.save();
    g.roles.cache.get('600000000000000002').name = 'Игрок ещё новее';
    assert.strictEqual(await snaps.autoAll(client, new Date(+t0 + 50 * 3600_000)), 1);
  });

  await test('panel: take a snapshot, the page with the steps, a step, rights in the panel', async () => {
    await db.GuildStructureSnapshot.destroy({ where: {} }); snaps._reset();
    const g = fakeGuild();
    require('../web/botBridge').setClient({ guilds: { cache: new Map([[G, g]]) } });
    const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
    stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
    stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: OWNER }; q.access = { full: true, scopes: new Set() }; n(); } });
    stub('discordApi.js', { getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [], getGuildRoles: async () => [],
      getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({ [OWNER]: { name: 'Владелец' } }), botApi: { get: async () => ({ data: [] }) } });
    const express = require('express');
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use((q, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 10); n(); });
    require('../web/modules');
    app.use('/dashboard', require('../web/routes/dashboard/moderation'));
    const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
    try {
      let r = await fetch(`${base}/moderation/snapshots`, { method: 'POST', redirect: 'manual' });
      assert.ok(/saved=1#snapshots/.test(r.headers.get('location')), r.headers.get('location'));
      r = await fetch(`${base}/moderation/snapshots`, { method: 'POST', redirect: 'manual' });
      assert.ok(/snap=often/.test(r.headers.get('location')));
      const [snap] = await snaps.list(G);
      assert.ok(snap && snap.by === OWNER);
      let page = await (await fetch(`${base}/moderation-settings`)).text();
      assert.ok(/id="snapshots"/.test(page) && page.includes(`/moderation-snapshot/${snap.id}`) && /Снимок можно делать не чаще/.test(await (await fetch(`${base}/moderation-settings?snap=often`)).text()));
      page = await (await fetch(`${base}/moderation-snapshot/${snap.id}`)).text();
      assert.ok(/восстанавливать нечего/.test(page) && /Владелец/.test(page), 'nothing to do yet');
      g.roles.cache.delete('600000000000000001');
      page = await (await fetch(`${base}/moderation-snapshot/${snap.id}`)).text();
      assert.ok(/1\. Роли: 1/.test(page) && /Модератор/.test(page), 'the plan');
      r = await fetch(`${base}/moderation-snapshot/${snap.id}/step/roles`, { method: 'POST', redirect: 'manual' });
      assert.ok(/started=1/.test(r.headers.get('location')));
      await new Promise((res) => setTimeout(res, 50));
      page = await (await fetch(`${base}/moderation-snapshot/${snap.id}`)).text();
      assert.ok(/Шаг выполнен/.test(page) && /Сделано: 1 из 1/.test(page));
      r = await fetch(`${base}/moderation-snapshot/999999/step/roles`, { method: 'POST', redirect: 'manual' });
      assert.ok(/invalid=1/.test(r.headers.get('location')));
      const access = require('../web/utils/access');
      assert.deepStrictEqual([].concat(access.scopeFor('POST', `/moderation-snapshot/${snap.id}/step/roles`)), ['settings.core']);
      assert.deepStrictEqual([].concat(access.scopeFor('POST', '/moderation/snapshots')), ['settings.core']);
      assert.deepStrictEqual([].concat(access.scopeFor('GET', `/moderation-snapshot/${snap.id}`)), ['moderation.read']);
      r = await fetch(`${base}/moderation-snapshot/${snap.id}/delete`, { method: 'POST', redirect: 'manual' });
      assert.strictEqual((await snaps.list(G)).length, 0);
    } finally { server.close(); }
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  await db.sequelize.close();
  process.exit(failed ? 1 : 0);
})();
