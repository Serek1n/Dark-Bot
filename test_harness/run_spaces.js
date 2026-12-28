// Project spaces (/space) and the cleanup of idle threads and channels: the settings and their checks, creating a space
// with its limits and its private channels, inviting and removing, the idle warning and the deletion a day later (a
// message or someone in voice saves it), the cleanup of threads and channels with its exceptions, and the panel tab.
process.env.DATABASE_PATH = './data/test_spaces.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000009', STAFF = '600000000000000021', OWNER = '300000000000000011', FRIEND = '300000000000000012', OTHER = '300000000000000013';
const FROM = '810000000000000001', TO = '810000000000000002', FORUM = '810000000000000003', SYS = '810000000000000004';
const DAY = 24 * 3600 * 1000;
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
// a Discord ID made at a given time
const idAt = (ms, n = 0) => String(((BigInt(ms) - 1420070400000n) << 22n) + BigInt(n));

function makeWorld() {
  const channels = new Map(); let seq = 0;
  const mkChannel = (id, extra = {}) => {
    const sent = []; const ow = new Map();
    const ch = { id, guildId: G, sent, type: 0, parentId: null, lastMessageId: null, createdTimestamp: Date.now(), ...extra,
      send: async (p) => { sent.push(p); return { id: idAt(Date.now(), ++seq) }; },
      delete: async () => { channels.delete(id); },
      setParent: async (to, o) => { ch.parentId = to; ch.locked = o && o.lockPermissions; },
      permissionOverwrites: { cache: ow, edit: async (uid, perms) => { ow.set(uid, { id: uid, type: 1, perms }); }, delete: async (uid) => { ow.delete(uid); } } };
    (extra.permissionOverwrites || []).forEach((o) => ow.set(o.id, { ...o, type: o.type ?? 0 }));
    ch.permissionOverwrites.edit = async (uid, perms) => { ow.set(uid, { id: uid, type: 1, perms }); };
    channels.set(id, ch); return ch;
  };
  const cache = channels;
  cache.filter = (fn) => { const m = new Map([...channels].filter(([, c]) => fn(c))); return m; };
  const member = (id, extra = {}) => ({ id, user: { id, bot: false }, permissions: { has: () => false }, roles: { cache: new Map() }, voice: {}, ...extra });
  const members = new Map([[OWNER, member(OWNER)], [FRIEND, member(FRIEND)], [OTHER, member(OTHER)]]);
  const threads = new Map();
  const guild = { id: G, systemChannelId: SYS, roles: { everyone: { id: G }, cache: new Map([[STAFF, { id: STAFF }]]) },
    members: { me: { permissions: { has: () => true } }, fetch: async (id) => members.get(id) || null },
    channels: { cache, create: async (o) => mkChannel(String(900000000000000000n + BigInt(++seq)), { name: o.name, type: o.type, parentId: o.parent || null, permissionOverwrites: o.permissionOverwrites }),
      fetch: async (id) => channels.get(id) || null, fetchActiveThreads: async () => ({ threads }) } };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[G, guild]]) } };
  return { guild, client, channels, members, threads, mkChannel, member };
}
function slash(world, userId, channelId, member) {
  const out = { replies: [] };
  const i = { guild: world.guild, client: world.client, user: { id: userId, tag: 'u' + userId.slice(-2) }, member: member || world.members.get(userId), channelId,
    channel: world.channels.get(channelId) || { id: channelId, parentId: null },
    deferred: false, replied: false,
    reply: async (p) => { i.replied = true; out.replies.push(p); }, deferReply: async () => { i.deferred = true; }, editReply: async (p) => { out.replies.push(p); } };
  return { i, out };
}
const text = (p) => JSON.stringify(p && p.embeds ? p.embeds.map((e) => (e.toJSON ? e.toJSON() : e)) : p);
const last = (out) => text(out.replies[out.replies.length - 1]);

(async () => {
  const db = require('../db'); await db.init();
  const sp = require('../bot/modules/spaces');
  const mc = require('../bot/utils/moduleConfig');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const setCfg = async (key, v) => { const s = await getOrCreateSettings(G); mc.write(s, key, { ...mc.read(s, key), ...v }); await s.save(); };
  const world = makeWorld();

  await test('settings: spaces are off by default; the limits and the days are checked', async () => {
    const c = mc.read(await getOrCreateSettings(G), 'spaces');
    assert(c.enabled === false && c.maxPerUser === 1 && c.idleDays === 14, JSON.stringify(c));
    assert(mc.fromForm('spaces', { maxPerUser: '9' }).fieldErrors.maxPerUser, 'more than 5 a member is refused');
    const k = mc.read(await getOrCreateSettings(G), 'cleanup');
    assert(k.threadsDays === 0 && k.channelsDays === 0 && k.archiveCategoryId === null, JSON.stringify(k));
    assert(mc.fromForm('cleanup', { channelsDays: '400' }).fieldErrors.channelsDays);
    assert(sp.idTime(idAt(1700000000000)) === 1700000000000 && sp.idTime('bad') === 0);
    assert(sp.textName('Мой  Проект!') === 'мой-проект' && sp.textName('!!!') === 'проект');
  });

  let space;
  await test('create: refused while off and for a member without the chosen role; made private with a category, text and voice', async () => {
    let { i, out } = slash(world, OWNER, 'X');
    await sp.createSpace(i, 'Игра');
    assert(/выключены/.test(last(out)), last(out));
    await setCfg('spaces', { enabled: true, creatorRoles: [STAFF], staffRoles: [STAFF] });
    ({ i, out } = slash(world, OWNER, 'X'));
    await sp.createSpace(i, 'Игра');
    assert(/только участники/.test(last(out)), last(out));
    await setCfg('spaces', { creatorRoles: [] });
    ({ i, out } = slash(world, OWNER, 'X'));
    await sp.createSpace(i, 'Игра');
    assert(/создано/.test(last(out)), last(out));
    space = await db.ProjectSpace.findOne({ where: { guildId: G, ownerId: OWNER } });
    const cat = world.channels.get(space.categoryId); const txt = world.channels.get(space.textId); const vc = world.channels.get(space.voiceId);
    assert(cat.type === 4 && txt.parentId === cat.id && vc.type === 2 && txt.name === 'игра', JSON.stringify([cat.type, txt.parentId, vc.type, txt.name]));
    const ow = cat.permissionOverwrites.cache;
    assert(ow.get(G).deny && ow.has(OWNER) && ow.has(STAFF) && ow.has('BOT'), 'everyone denied, owner, staff and the bot allowed');
    assert(txt.sent.length === 1, 'a welcome note in the text channel');
  });

  await test('limits: one space a member by default, the server total too', async () => {
    let { i, out } = slash(world, OWNER, 'X');
    await sp.createSpace(i, 'Ещё');
    assert(/1 из 1/.test(last(out)), last(out));
    await setCfg('spaces', { maxTotal: 1 });
    ({ i, out } = slash(world, OTHER, 'X'));
    await sp.createSpace(i, 'Чужое');
    assert(/на сервере уже 1 из 1/i.test(last(out)), last(out));
    assert.strictEqual(await db.ProjectSpace.count({ where: { guildId: G } }), 1);
  });

  await test('invite and remove: only the owner or the staff; the friend gets all three channels, then loses them', async () => {
    let { i, out } = slash(world, OTHER, space.textId);
    await sp.setAccess(i, { id: FRIEND, bot: false }, true);
    assert(/только владелец/.test(last(out)), last(out));
    ({ i, out } = slash(world, OWNER, space.textId));
    await sp.setAccess(i, { id: FRIEND, bot: false }, true);
    assert(/теперь видит/.test(last(out)), last(out));
    for (const id of [space.categoryId, space.textId, space.voiceId]) assert(world.channels.get(id).permissionOverwrites.cache.has(FRIEND), id);
    ({ i, out } = slash(world, OWNER, space.textId));
    await sp.infoSpace(i);
    assert(last(out).includes(`<@${FRIEND}>`), 'info lists the invited');
    world.members.get(FRIEND).voice = { channelId: space.voiceId, disconnect: async () => { world.members.get(FRIEND).voice = {}; } };
    ({ i, out } = slash(world, OWNER, space.textId));
    await sp.setAccess(i, { id: FRIEND, bot: false }, false);
    assert(!world.channels.get(space.textId).permissionOverwrites.cache.has(FRIEND) && !world.members.get(FRIEND).voice.channelId, 'removed and taken out of voice');
    ({ i, out } = slash(world, OWNER, space.textId));
    await sp.setAccess(i, { id: OWNER, bot: false }, false);
    assert(/нельзя убрать/.test(last(out)));
  });

  await test('idle: warned after the days, a message after the warning saves it, a quiet day after it deletes it', async () => {
    await setCfg('spaces', { idleDays: 3 });
    const t0 = new Date(space.createdAt).getTime();
    let r = await sp.sweepSpaces(world.client, t0 + 2 * DAY);
    assert(r.warned === 0, 'not yet');
    r = await sp.sweepSpaces(world.client, t0 + 4 * DAY);
    await space.reload();
    assert(r.warned === 1 && space.warnedAt, 'warned');
    const txt = world.channels.get(space.textId);
    assert(/не было активности/.test(text(txt.sent[txt.sent.length - 1])));
    // the warning itself is the last message: it is not activity
    txt.lastMessageId = idAt(new Date(space.warnedAt).getTime() + 1000);
    r = await sp.sweepSpaces(world.client, t0 + 4 * DAY + 3600e3);
    await space.reload();
    assert(space.warnedAt, 'the warning does not count');
    // someone writes: saved
    txt.lastMessageId = idAt(t0 + 4 * DAY + 7200e3);
    await sp.sweepSpaces(world.client, t0 + 4 * DAY + 8000e3);
    await space.reload();
    assert(!space.warnedAt, 'a message after the warning saves it');
    // quiet again: warned, then deleted a day later; someone in voice would have saved it
    await sp.sweepSpaces(world.client, t0 + 8 * DAY);
    await space.reload(); assert(space.warnedAt);
    world.channels.get(space.voiceId).members = { size: 1 };
    await sp.sweepSpaces(world.client, t0 + 9 * DAY + 1000);
    await space.reload(); assert(!space.warnedAt, 'someone in voice is activity');
    world.channels.get(space.voiceId).members = { size: 0 };
    await sp.sweepSpaces(world.client, t0 + 13 * DAY);
    await space.reload(); assert(space.warnedAt);
    r = await sp.sweepSpaces(world.client, t0 + 14 * DAY + 1000);
    assert(r.deleted === 1 && !(await db.ProjectSpace.count({ where: { guildId: G } })) && !world.channels.has(space.categoryId), 'deleted with its channels');
  });

  await test('delete by hand: a space whose channels were all removed in Discord is forgotten', async () => {
    const s = await db.ProjectSpace.create({ guildId: G, ownerId: OTHER, name: 'x', categoryId: '1', textId: '2', voiceId: '3' });
    const r = await sp.sweepSpaces(world.client);
    assert(r.deleted === 1 && !(await db.ProjectSpace.findByPk(s.id)));
  });

  await test('a failed channel deletion keeps the space and its remaining channels for retry', async () => {
    const category = world.mkChannel('900000000000000101');
    const textChannel = world.mkChannel('900000000000000102', { parentId: category.id });
    const voice = world.mkChannel('900000000000000103', { parentId: category.id });
    const saved = await db.ProjectSpace.create({ guildId: G, ownerId: OWNER, name: 'Retry', categoryId: category.id, textId: textChannel.id, voiceId: voice.id });
    const removeText = textChannel.delete;
    textChannel.delete = async () => { throw Object.assign(new Error('Discord refused'), { code: 50013 }); };
    const { i, out } = slash(world, OWNER, textChannel.id);
    await sp.deleteSpace(i);
    assert(last(out).includes('Не удалось удалить все каналы пространства.'));
    assert(await db.ProjectSpace.findByPk(saved.id));
    assert(world.channels.has(category.id) && world.channels.has(textChannel.id) && !world.channels.has(voice.id));
    textChannel.delete = removeText;
    assert(await sp.destroy(world.guild, saved, 'retry'));
    assert(!(await db.ProjectSpace.findByPk(saved.id)) && !world.channels.has(category.id) && !world.channels.has(textChannel.id));
  });

  await test('cleanup: idle threads archived (and locked), excluded channels and pinned posts kept, at most 20 a run', async () => {
    const now = Date.now();
    const th = (id, parentId, ageDays, extra = {}) => { const t = { id, parentId, lastMessageId: idAt(now - ageDays * DAY), locked: false, archived: false, flags: { has: () => false }, ...extra,
      setLocked: async (v) => { t.locked = v; }, setArchived: async (v) => { t.archived = v; } }; world.threads.set(id, t); return t; };
    const old = th('t1', '5', 10); const fresh = th('t2', '5', 1); const excl = th('t3', FORUM, 10); const pinned = th('t4', '5', 10, { flags: { has: (f) => f === 'Pinned' } });
    for (let n = 0; n < 25; n++) th('m' + n, '6', 30);
    const r = await sp.cleanupGuild(world.guild, { ...mc.read({}, 'cleanup'), threadsDays: 7, lockThreads: true, threadExclude: [FORUM] }, now);
    assert(old.archived && old.locked && !fresh.archived && !excl.archived && !pinned.archived, 'the right ones');
    assert.strictEqual(r.threads, sp.LIMIT);
    assert.strictEqual(sp.lastCleanup.get(G).threads, sp.LIMIT);
  });

  await test('cleanup: idle channels of one category go to the archive with a note; system channel and open tickets stay', async () => {
    const now = Date.now();
    world.mkChannel(FROM, { type: 4 }); world.mkChannel(TO, { type: 4 });
    const idle = world.mkChannel('c1', { parentId: FROM, lastMessageId: idAt(now - 40 * DAY) });
    const busy = world.mkChannel('c2', { parentId: FROM, lastMessageId: idAt(now - 2 * DAY) });
    const sys = world.mkChannel(SYS, { parentId: FROM, lastMessageId: idAt(now - 40 * DAY) });
    const tk = world.mkChannel('c3', { parentId: FROM, lastMessageId: idAt(now - 40 * DAY) });
    await db.Ticket.create({ guildId: G, channelId: 'c3', userId: OTHER, number: 1, status: 'open' });
    const r = await sp.cleanupGuild(world.guild, { ...mc.read({}, 'cleanup'), channelsDays: 30, channelsCategoryId: FROM, archiveCategoryId: TO }, now);
    assert(r.channels === 1 && idle.parentId === TO && idle.locked && /архив/.test(text(idle.sent[0])), JSON.stringify(r));
    assert(busy.parentId === FROM && sys.parentId === FROM && tk.parentId === FROM, 'kept');
    const same = await sp.cleanupGuild(world.guild, { ...mc.read({}, 'cleanup'), channelsDays: 30, channelsCategoryId: FROM, archiveCategoryId: FROM }, now);
    assert.strictEqual(same.channels, 0, 'the same category does nothing');
  });

  await test('the command: five subcommands with Russian names', async () => {
    const cmd = require('../bot/commands/utility/space');
    const subs = cmd.data.toJSON().options.map((o) => o.name);
    assert.deepStrictEqual(subs, ['create', 'invite', 'remove', 'delete', 'info']);
    const names = require('../i18n/commandNames');
    assert(JSON.stringify(names).includes('пространство') || require('fs').readFileSync('i18n/commandNames.js', 'utf8').includes("space: 'пространство'"));
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: 'ADMIN' }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async (ids) => Object.fromEntries(ids.map((id) => [id, { name: 'Владелец' }])), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: FROM, name: 'проекты', type: 4 }, { id: TO, name: 'архив', type: 4 }, { id: FORUM, name: 'форум', type: 15 }],
    getGuildRoles: async () => [{ id: STAFF, name: 'Команда', position: 2 }]
  });
  stub('botBridge.js', { getClient: () => world.client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((q, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/tempVoice')); app.use((e, q, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: the tab shows the forms and the spaces; saving checks the two categories', async () => {
    await setCfg('spaces', { maxTotal: 10 });
    const s = await db.ProjectSpace.create({ guildId: G, ownerId: OWNER, name: 'Панельное', categoryId: '11', textId: '12', voiceId: '13' });
    let html = await (await fetch(base + '/temp-voice-spaces')).text();
    for (const x of ['name="idleDays"', 'name="threadsDays"', 'name="archiveCategoryId"', 'Панельное', 'Владелец', `/temp-voice/spaces/${s.id}/delete`, 'data-confirm']) assert(html.includes(x), x);
    let r = await post('/temp-voice/cleanup', { _fields: 'channelsDays,channelsCategoryId,archiveCategoryId', channelsDays: '30', channelsCategoryId: FROM, archiveCategoryId: '' });
    assert(/err=archiveCategoryId/.test(r.headers.get('location')), 'one category is not enough');
    r = await post('/temp-voice/cleanup', { _fields: 'channelsDays,channelsCategoryId,archiveCategoryId', channelsDays: '30', channelsCategoryId: FROM, archiveCategoryId: FROM });
    assert(/err=archiveCategoryId/.test(r.headers.get('location')), 'the same category is refused');
    r = await post('/temp-voice/cleanup', { _fields: 'channelsDays,channelsCategoryId,archiveCategoryId', channelsDays: '30', channelsCategoryId: FROM, archiveCategoryId: TO });
    assert.strictEqual(r.status, 302);
    const c = mc.read(await getOrCreateSettings(G), 'cleanup');
    assert(c.channelsDays === 30 && c.archiveCategoryId === TO && c.channelsCategoryId === FROM, JSON.stringify(c));
    r = await post('/temp-voice/spaces', { _fields: 'enabled,idleDays', idleDays: '0' });
    const k = mc.read(await getOrCreateSettings(G), 'spaces');
    assert(k.enabled === false && k.idleDays === 0 && k.staffRoles[0] === STAFF, JSON.stringify(k));
    r = await post(`/temp-voice/spaces/${s.id}/delete`, {});
    assert(!(await db.ProjectSpace.findByPk(s.id)), 'deleted from the panel');
    html = await (await fetch(base + '/temp-voice-spaces')).text();
    assert(html.includes('Пространств пока нет'));
  });

  await test('panel: the tab is in the module and the access rule covers it', async () => {
    const M = require('../web/modules');
    assert(M.moduleOfPage('temp-voice-spaces'), 'belongs to a module');
    const src = fs.readFileSync('web/utils/access.js', 'utf8');
    assert(src.includes('temp-voice-spaces'));
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
