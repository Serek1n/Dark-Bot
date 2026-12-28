// Master TZ, stage 6: the server's health (/diagnostics, «Обзор»), the alarm mode (/lockdown) with an exact restore, the
// anti-raid detector (a flood of joins, one message in many channels), the journal of the key settings with «Было → Стало»
// and the restore, the import with the matching of channels and roles, the real names of punish roles.
process.env.DATABASE_PATH = './data/test_tz2_stage6.sqlite';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = q.user || { id: '100000000000000009', username: 'admin' }; q.access = q.access || { full: true, scopes: new Set(), reason: 'owner' }; n(); } });
const CH = [{ id: '300000000000000001', name: 'general', type: 0 }, { id: '300000000000000002', name: 'mod-log', type: 0 }];
const RO = [{ id: '400000000000000001', name: 'Модераторы', position: 5 }, { id: '400000000000000002', name: 'Mute', position: 2 }];
stub('discordApi.js', { getBotGuildIds: async () => [], getBotGuilds: async () => new Map(), getGuildChannels: async () => CH, getGuildRoles: async () => RO, getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: { get: async (url) => {
  if (url === '/guilds/' + G) return { data: { owner_id: '100000000000000009', roles: [...RO, { id: 'bot', position: 10, permissions: String(P.ManageRoles) }] } };
  if (url.startsWith('/guilds/' + G + '/members/')) return { data: { roles: ['bot'] } };
  throw new Error('offline');
} } });
const express = require('express');
const { PermissionFlagsBits: P, ChannelType } = require('discord.js');

const G = '777000000000000066';
const BOT = '100000000000000001';

// ---- a small Discord server in memory: roles, channels with @everyone's overwrites, the bot's member ----
function fakeGuild({ botPerms = [], botTop = 10, channels = [], roles = [] } = {}) {
  const bits = (list) => list.reduce((a, p) => a | P[p], 0n);
  const mkPerms = (b) => ({ bitfield: b, has: (bit) => (b & BigInt(bit)) === BigInt(bit) || (b & P.Administrator) === P.Administrator });
  const guild = { id: G, name: 'Тест', features: [], invitesOff: false, edits: [] };
  guild.disableInvites = async (on) => { guild.invitesOff = on; };
  guild.roles = { cache: new Map(roles.map((r) => [r.id, r])), everyone: { id: G } };
  guild.members = { me: { id: BOT, permissions: mkPerms(bits(botPerms)), roles: { highest: { position: botTop } } } };
  guild.client = { user: { id: BOT } };
  const base = bits(['ViewChannel', 'SendMessages', 'SendMessagesInThreads', 'AddReactions', 'CreatePublicThreads', 'CreatePrivateThreads']);
  guild.channels = { cache: new Map() };
  for (const c of channels) {
    const ow = new Map();
    if (c.everyone) ow.set(G, { allow: { bitfield: bits(c.everyone.allow || []) }, deny: { bitfield: bits(c.everyone.deny || []) } });
    const ch = {
      id: c.id, name: c.id, type: c.type ?? ChannelType.GuildText, rateLimitPerUser: c.rate || 0, messages: { delete: async (id) => { guild.edits.push(['del', c.id, id]); } },
      permissionsFor(target) {
        if (target && (target.id === BOT || target === BOT)) return mkPerms(bits(c.bot || botPerms));
        const o = ow.get(G); let b = base; if (o) b = (b & ~o.deny.bitfield) | o.allow.bitfield; return mkPerms(b);
      },
      async setRateLimitPerUser(n) { ch.rateLimitPerUser = n; guild.edits.push(['rate', c.id, n]); },
      permissionOverwrites: {
        cache: ow,
        async edit(id, obj) {
          if (c.refuse) throw new Error('Missing Permissions');
          const cur = ow.get(id) || { allow: { bitfield: 0n }, deny: { bitfield: 0n } };
          let a = cur.allow.bitfield; let d = cur.deny.bitfield;
          for (const [k, v] of Object.entries(obj)) { const bit = P[k]; if (v === true) { a |= bit; d &= ~bit; } else if (v === false) { d |= bit; a &= ~bit; } else { a &= ~bit; d &= ~bit; } }
          ow.set(id, { allow: { bitfield: a }, deny: { bitfield: d } }); guild.edits.push(['edit', c.id, id]);
        },
        async delete(id) { ow.delete(id); guild.edits.push(['delete', c.id, id]); }
      }
    };
    guild.channels.cache.set(c.id, ch);
  }
  return guild;
}
const owOf = (g, id) => { const o = g.channels.cache.get(id).permissionOverwrites.cache.get(G); return o ? `${o.allow.bitfield}/${o.deny.bitfield}` : 'none'; };

(async () => {
  const db = require('../db'); await db.init();
  const { GuildSettings, PanelAudit, LevelRole, RolePunishment } = db;
  const mc = require('../bot/utils/moduleConfig');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const settings = await GuildSettings.create({ guildId: G, moderationEnabled: true, levelingEnabled: true });

  // ---- health ----
  const health = require('../bot/modules/health');
  await test('health: a deleted channel, a channel without rights, a role above the bot, a missing server right', async () => {
    settings.modLogChannelId = '300000000000000099'; // deleted
    settings.welcomeEnabled = true; settings.welcomeChannelId = '300000000000000002';
    await settings.save();
    await LevelRole.create({ guildId: G, level: 5, roleId: '400000000000000001' });
    const g = fakeGuild({ botPerms: ['ManageRoles', 'KickMembers', 'BanMembers'], botTop: 3, roles: [{ id: '400000000000000001', name: 'Модераторы', position: 5 }],
      channels: [{ id: '300000000000000002', bot: ['ViewChannel'] }] });
    const r = await health.inspect(g, settings);
    const by = (k) => r.items.find((i) => i.key === k);
    assert(by('ch:modLogChannelId')?.fix?.type === 'clear' && by('ch:modLogChannelId').level === 'bad', 'deleted channel');
    const w = by('ch:welcomeChannelId');
    assert(w?.fix?.type === 'allow' && w.fix.perms.includes('SendMessages') && w.fix.perms.includes('AttachFiles'), JSON.stringify(w));
    assert(/выше роли бота/.test(by('role:400000000000000001')?.text || '') && !by('role:400000000000000001').fix, 'role above: steps only');
    assert(by('perm:server')?.level === 'warn' && by('perm:server').perms.includes('ModerateMembers') && r.items.filter((i) => i.key.startsWith('perm:')).length === 1, 'server rights in one line');
    assert(r.bad >= 3 && r.items[0].level === 'bad', 'bad ones first');
  });
  await test('S6: roles with moderation rights out of the bot\'s reach — listed in the health report, /setup and «Быстрая настройка»', async () => {
    const perm = (list) => ({ has: (bit) => list.some((n) => P[n] === BigInt(bit)) });
    const g = fakeGuild({ botPerms: ['ManageRoles', 'BanMembers'], botTop: 5, roles: [
      { id: '400000000000000011', name: 'Админы', position: 9, permissions: perm(['Administrator']) },
      { id: '400000000000000012', name: 'Модераторы', position: 5, permissions: perm(['BanMembers', 'KickMembers']) },
      { id: '400000000000000013', name: 'VIP', position: 8, permissions: perm([]) },
      { id: '400000000000000014', name: 'Хелперы', position: 2, permissions: perm(['ModerateMembers']) }
    ] });
    const out = health.unreachableStaff(g);
    assert(out.map((r) => r.name).join() === 'Админы,Модераторы', 'only rights holders at or above the bot, highest first: ' + JSON.stringify(out));
    assert(out[1].perms.length === 2, 'rights named');
    const r = await health.inspect(g, settings);
    const it = r.items.find((i) => i.key === 'hier:staff');
    assert(it && it.level === 'warn' && /«Админы», «Модераторы»/.test(it.text) && /тревожный режим/.test(it.text) && it.roles.length === 2, JSON.stringify(it));
    assert(health.unreachableStaff({ id: G }) === null, 'no bot: no answer, not «all fine»');
    const ok = fakeGuild({ botTop: 20, roles: [{ id: '400000000000000011', name: 'Админы', position: 9, permissions: perm(['Administrator']) }] });
    assert(!(await health.inspect(ok, settings)).items.some((i) => i.key === 'hier:staff'), 'the bot above everyone: nothing');
    const pv = require('../bot/commands/utility/setup').previewPayload(g, settings, 'hub', false);
    const f = (pv.embeds[0].data.fields || []).find((x) => /Роль бота/.test(x.name));
    assert(f && /«Админы»/.test(f.value) && /тревожный режим/.test(f.value), '/setup shows it');
  });
  await test('health: «fix automatically» forgets a deleted channel and gives the bot the rights in a channel', async () => {
    const g = fakeGuild({ botPerms: ['ManageRoles'], botTop: 30, roles: [{ id: '400000000000000001', name: 'М', position: 5 }], channels: [{ id: '300000000000000002', bot: ['ViewChannel'] }] });
    const report = await health.inspect(g, settings);
    assert(report.items.filter((item) => item.fix).map(health.fixDescription).some((entry) => entry.includes('выдать боту права')));
    assert(await health.autofix(g, settings, null, 'old-plan') === null && settings.modLogChannelId, 'an outdated confirmation cannot mutate settings');
    const done = await health.autofix(g, settings, null, health.fixPlanId(report.items));
    assert(done.length === 2 && done.every((d) => d.ok), JSON.stringify(done));
    assert(settings.modLogChannelId === null, 'cleared');
    const ow = g.channels.cache.get('300000000000000002').permissionOverwrites.cache.get(BOT);
    assert(ow && (ow.allow.bitfield & P.SendMessages) && (ow.allow.bitfield & P.AttachFiles), 'overwrite for the bot');
    const refused = fakeGuild({ channels: [{ id: '300000000000000002', bot: ['ViewChannel'], refuse: true }] });
    const d2 = await health.autofix(refused, settings, ['ch:welcomeChannelId']);
    assert(d2.length === 1 && !d2[0].ok && d2[0].error, 'a refusal is reported');
  });
  await test('/diagnostics: the report with the fix button; nothing wrong — a green line', async () => {
    const diag = require('../bot/commands/utility/diagnostics');
    const g = fakeGuild({ channels: [{ id: '300000000000000002', bot: ['ViewChannel'] }] });
    const p = diag.reportPayload(g, await health.inspect(g, settings));
    assert(p.components[0].components[0].custom_id === 'health:fix' && /Исправить/.test(p.components[0].components[0].label), 'button');
    const ok = diag.reportPayload(g, { items: [], bad: 0, warn: 0, checked: 7 });
    assert(!ok.components.length && /Проблем не найдено/.test(ok.embeds[0].data.description), 'green');
    assert(diag.data.toJSON().default_member_permissions === String(P.ManageGuild), 'only for Manage Server');
  });

  // ---- lockdown ----
  const ld = require('../bot/modules/lockdown');
  await test('lockdown: closes the open channels, keeps what was, «off» puts every overwrite back exactly', async () => {
    const g = fakeGuild({ channels: [
      { id: '300000000000000011' }, // no overwrite of @everyone
      { id: '300000000000000012', everyone: { allow: ['AttachFiles'], deny: ['EmbedLinks'] } }, // its own overwrite
      { id: '300000000000000013', everyone: { deny: ['ViewChannel'] } }, // a closed channel: not touched
      { id: '300000000000000014', type: ChannelType.GuildVoice } // not a text channel
    ] });
    const before12 = owOf(g, '300000000000000012');
    const r = await ld.start(g, { reason: 'тест', by: '100000000000000009', pauseInvites: true });
    assert(r.ok && r.changed === 2 && g.invitesOff, JSON.stringify({ changed: r.changed }));
    assert(!g.channels.cache.get('300000000000000011').permissionsFor({ id: G }).has(P.SendMessages), 'closed');
    assert(owOf(g, '300000000000000013') === `0/${P.ViewChannel}`, 'the hidden channel untouched');
    assert((await ld.start(g, {})).already, 'twice');
    const st = await ld.stateOf(G);
    assert(st.active && JSON.parse(st.channelsJson).length === 2, 'state');
    const off = await ld.lift(g, { by: '100000000000000009' });
    assert(off.ok && off.restored === 2 && !g.invitesOff, JSON.stringify(off));
    assert(owOf(g, '300000000000000011') === 'none' && owOf(g, '300000000000000012') === before12, `${owOf(g, '300000000000000011')} ${owOf(g, '300000000000000012')} vs ${before12}`);
    assert((await ld.lift(g)).notActive, 'not active any more');
  });
  await test('lockdown: slowmode keeps each channel\'s own slowmode; an automatic one is lifted after its time (also after a restart)', async () => {
    const g = fakeGuild({ channels: [{ id: '300000000000000021', rate: 0 }, { id: '300000000000000022', rate: 5 }, { id: '300000000000000023', rate: 120 }] });
    const r = await ld.start(g, { mode: 'slowmode', slowmodeSec: 30, auto: true, minutes: 30 });
    assert(r.changed === 2 && g.channels.cache.get('300000000000000021').rateLimitPerUser === 30 && g.channels.cache.get('300000000000000023').rateLimitPerUser === 120, 'slowmode');
    await (await ld.stateOf(G)).update({ endsAt: new Date(Date.now() - 1000) });
    await ld.resume({ guilds: { cache: new Map([[G, g]]) } });
    assert(!(await ld.stateOf(G)).active && g.channels.cache.get('300000000000000022').rateLimitPerUser === 5 && g.channels.cache.get('300000000000000021').rateLimitPerUser === 0, 'lifted by itself');
  });

  await test('lockdown saves each channel before writing to Discord and retains failed restores across restarts', async () => {
    const first = '300000000000000041'; const second = '300000000000000042';
    const g = fakeGuild({ channels: [{ id: first }, { id: second }] });
    const channel = g.channels.cache.get(first);
    const change = channel.permissionOverwrites.edit.bind(channel.permissionOverwrites);
    channel.permissionOverwrites.edit = async (...args) => {
      const state = await ld.stateOf(G);
      assert(state.active && JSON.parse(state.channelsJson).some((entry) => entry.id === first), 'restoration point must exist before the change');
      return change(...args);
    };
    const start = await ld.start(g, {});
    assert(start.ok && start.changed === 2, JSON.stringify(start.failed));
    const restore = channel.permissionOverwrites.delete.bind(channel.permissionOverwrites);
    channel.permissionOverwrites.delete = async () => { throw new Error('Temporary Discord failure'); };
    const partial = await ld.lift(g, {});
    assert(!partial.ok && partial.restored === 1 && partial.failed[0].id === first, JSON.stringify(partial));
    const saved = await ld.stateOf(G);
    assert(saved.active && JSON.parse(saved.channelsJson).map((entry) => entry.id).join() === first, saved.channelsJson);
    channel.permissionOverwrites.delete = restore;
    await saved.update({ endsAt: new Date(Date.now() - 1000) });
    await ld.resume({ guilds: { cache: new Map([[G, g]]) } });
    assert(!(await ld.stateOf(G)).active && owOf(g, first) === 'none' && owOf(g, second) === 'none', 'resumes the remaining restore');
  });

  await test('lockdown rolls back previous changes if the next restoration point cannot be saved', async () => {
    const first = '300000000000000043'; const second = '300000000000000044';
    const g = fakeGuild({ channels: [{ id: first }, { id: second }] });
    const model = require('../db').GuildLockdownState;
    const update = model.prototype.update;
    let failed = false;
    model.prototype.update = function (values, ...args) {
      if (values.channelsJson && JSON.parse(values.channelsJson).length === 2) throw new Error('test checkpoint failure');
      return update.call(this, values, ...args);
    };
    try {
      await ld.start(g, {});
    } catch (err) {
      failed = err.message === 'test checkpoint failure';
    } finally {
      model.prototype.update = update;
    }
    assert(failed && !(await ld.stateOf(G)).active, 'start failed and rollback closed the state');
    assert(owOf(g, first) === 'none' && owOf(g, second) === 'none', 'previous changes restored and no change attempted without a checkpoint');
  });

  // ---- anti-raid ----
  const ar = require('../bot/modules/antiRaid');
  await test('anti-raid: a flood of joins starts the alarm mode once; off — nothing', async () => {
    ar._reset();
    const g = fakeGuild({ channels: [{ id: '300000000000000031' }] });
    const member = (i) => ({ id: `50000000000000000${i}`, guild: g, user: { createdTimestamp: Date.now() - 400 * 86400000 } });
    mc.write(settings, 'mod', { antiRaid: false, raidJoins: 3, raidSeconds: 10, raidAction: 'lockdown', raidPauseInvites: false, raidLiftMinutes: 0 });
    for (let i = 0; i < 5; i++) await ar.onJoin(member(i), settings);
    assert(!(await ld.stateOf(G)).active, 'off: no alarm');
    mc.write(settings, 'mod', { antiRaid: true });
    const t0 = Date.now();
    assert(await ar.onJoin(member(1), settings, t0) === null && await ar.onJoin(member(2), settings, t0 + 100) === null, 'under the limit');
    assert(await ar.onJoin(member(3), settings, t0 + 200) === 'raid', 'the third join within 10 s');
    const st = await ld.stateOf(G);
    assert(st.active && st.auto && /Анти-рейд/.test(st.reason), JSON.stringify(st && st.reason));
    await ar.onJoin(member(4), settings, t0 + 300);
    assert(JSON.parse(st.channelsJson).length === 1, 'started once');
    await ld.lift(g);
    // joins spread over time are not a raid
    ar._reset();
    for (let i = 0; i < 6; i++) assert(await ar.onJoin(member(i), settings, t0 + i * 6000) === null, `slow join ${i}`);
  });
  await test('anti-raid alert leaves invite settings alone', async () => {
    ar._reset();
    const g = fakeGuild({ channels: [] });
    let changes = 0;
    g.disableInvites = async () => { changes++; };
    const alert = { ...settings.get({ plain: true }) };
    mc.write(alert, 'mod', { raidAction: 'alert', raidPauseInvites: true });
    assert(await ar.trigger(g, alert, 'test'), 'the alert was sent');
    assert(changes === 0 && !(await ld.stateOf(G)).active, 'alert leaves the server state untouched');
    ar._reset();
  });
  await test('anti-raid: the same message in many channels — deleted everywhere, a timeout; a moderator is not touched', async () => {
    ar._reset();
    mc.write(settings, 'mod', { antiRaid: true, spamChannels: 3 });
    const g = fakeGuild({ channels: [1, 2, 3].map((i) => ({ id: `30000000000000004${i}` })) });
    let timedOut = 0;
    const msg = (ch, i, mod = false) => ({ id: `60000000000000000${i}`, guild: g, channelId: ch, content: 'FREE NITRO http://x', author: { id: '500000000000000077', bot: false },
      member: { permissions: { has: () => mod }, timeout: async () => { timedOut++; } } });
    const t = Date.now();
    assert(await ar.onMessage(msg('300000000000000041', 1), settings, t) === null, 'one channel');
    assert(await ar.onMessage(msg('300000000000000042', 2), settings, t + 50) === null, 'two channels');
    assert(await ar.onMessage(msg('300000000000000043', 3), settings, t + 90) === 'spam', 'three channels');
    assert(timedOut === 1 && g.edits.filter((e) => e[0] === 'del').length === 3, JSON.stringify(g.edits));
    ar._reset();
    for (let i = 1; i <= 3; i++) assert(await ar.onMessage(msg(`30000000000000004${i}`, i, true), settings, t + i) === null, 'moderator');
  });

  // ---- the panel: the journal of changes, the restore, the import, the pages ----
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));
  app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
  app.use((q, s, n) => { q.user = { id: '100000000000000009', username: 'admin' }; q.access = { full: true, scopes: new Set(), reason: 'owner' }; s.locals.user = q.user; s.locals.guilds = []; n(); });
  app.use(require('../web/middleware/panelAudit').panelAudit);
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', redirect: 'manual', body: new URLSearchParams(body) });
  const settle = () => new Promise((r) => setTimeout(r, 150)); // the journal is written when the answer has gone

  await test('the journal: a save of the mini-games keeps «Было → Стало»; the restore puts it back and is journaled too', async () => {
    let r = await post('/config/fun', { _fields: 'pvpMoveSec,pvp', pvpMoveSec: '120' });
    assert(r.status === 302, `save ${r.status}`); await settle();
    const e = await PanelAudit.findOne({ where: { guildId: G, targetSection: 'fun' }, order: [['id', 'DESC']] });
    assert(e && e.beforeJson && e.afterJson && e.userId === '100000000000000009', 'entry');
    const H = require('../web/utils/configHistory');
    const d = H.diff(JSON.parse(e.beforeJson), JSON.parse(e.afterJson));
    assert(d.some((x) => x.path === 'funConfig.pvpMoveSec' && x.after === 120) && d.some((x) => x.path === 'funConfig.pvp' && x.after === false), JSON.stringify(d));
    const page = await (await fetch(`${base}/audit`)).text();
    assert(page.includes('funConfig.pvpMoveSec') && page.includes('Восстановить версию до изменения'), 'page shows the diff');
    r = await post(`/audit/${e.id}/restore`, {});
    assert(/restored=ok/.test(r.headers.get('location')), r.headers.get('location')); await settle();
    const fun = mc.read(await GuildSettings.findByPk(G), 'fun');
    assert(fun.pvpMoveSec === 60 && fun.pvp === true, JSON.stringify({ m: fun.pvpMoveSec, p: fun.pvp }));
    const back = await PanelAudit.findOne({ where: { guildId: G, rollbackOfId: e.id } });
    assert(back && back.action === 'config.restore', 'the restore is in the journal');
  });
  await test('the journal: the access rules and the anti-raid are kept too; an unchanged save writes nothing', async () => {
    const n0 = await PanelAudit.count({ where: { guildId: G } });
    await post('/moderation/modcfg', { _fields: 'raidJoins', raidJoins: '25' }); await settle();
    const e = await PanelAudit.findOne({ where: { guildId: G, targetSection: 'mod' }, order: [['id', 'DESC']] });
    assert(e && /raidJoins/.test(e.afterJson), 'mod section');
    const n1 = await PanelAudit.count({ where: { guildId: G } });
    await post('/moderation/modcfg', { _fields: 'raidJoins', raidJoins: '25' }); await settle();
    assert(await PanelAudit.count({ where: { guildId: G } }) === n1 && n1 > n0, 'no empty entries');
    const H = require('../web/utils/configHistory');
    const snap = await H.snapshot(G);
    assert(Array.isArray(snap.access.rules) && 'automodEnabled' in snap.automod && 'appearance' in snap.appearance, 'sections');
  });
  await test('import: an unknown channel and role ask for a match (a guess by name); the choice is applied', async () => {
    const file = { format: 'dark-settings/1', settings: { modLogChannelId: '310000000000000001', autoRoleId: '410000000000000001', welcomeChannelId: '310000000000000002' },
      names: { channels: { '310000000000000001': { n: 'Mod-Log', t: 0 }, '310000000000000002': { n: 'привет', t: 0 } }, roles: { '410000000000000001': 'mute' } } };
    let r = await post('/settings/import', { json: JSON.stringify(file) });
    const html = await r.text();
    assert(r.status === 200 && html.includes('Сопоставление каналов и ролей') && html.includes('name="map_310000000000000001"'), `step: ${r.status}`);
    assert(/value="300000000000000002" selected/.test(html) && /value="400000000000000002" selected/.test(html), 'guessed by name in any case');
    const mapped = { json: JSON.stringify(file), mapDone: '1', map_310000000000000001: '300000000000000002', map_410000000000000001: '400000000000000002', map_310000000000000002: '' };
    // the dry run first: what would change, the choices carried on; nothing saved yet
    r = await post('/settings/import', mapped);
    const preview = await r.text();
    assert(r.status === 200 && preview.includes('Что изменится') && preview.includes('modLogChannelId') && preview.includes('name="map_310000000000000001" value="300000000000000002"'), `preview: ${r.status}`);
    assert(!(await GuildSettings.findByPk(G)).modLogChannelId, 'not saved by the dry run');
    r = await post('/settings/import', { ...mapped, confirm: '1' });
    assert(r.status === 302 && /importdone=1/.test(r.headers.get('location')), r.headers.get('location'));
    const s = await GuildSettings.findByPk(G);
    assert(s.modLogChannelId === '300000000000000002' && s.autoRoleId === '400000000000000002' && !s.welcomeChannelId, JSON.stringify({ m: s.modLogChannelId, a: s.autoRoleId, w: s.welcomeChannelId }));
  });
  await test('pages: the anti-raid and the alarm mode on «Настройки» of punishments, the chips of punishments', async () => {
    const ms = await (await fetch(`${base}/moderation-settings`)).text();
    assert(ms.includes('id="antiraid"') && ms.includes('Тревожный режим') && ms.includes('name="raidJoins"'), 'moderation settings');
    const pp = await (await fetch(`${base}/moderation-punishments`)).text();
    assert(pp.includes('data-ft-chip="today"') && pp.includes('Без причины'), 'chips');
    const ov = await fetch(`${base}`); assert(ov.status === 200, `overview ${ov.status}`);
  });

  // ---- the names of punish roles ----
  await test('a case by a punish role is called by its name, not «restrict»', async () => {
    mc.write(settings, 'mod', { punishRoles: [{ id: 'r1', roleId: '400000000000000002', kind: 'restrict', label: 'Без медиа', preset: 'media', perms: {}, sortOrder: 0 }] });
    await settings.save();
    const P2 = require('../bot/modules/punishments');
    assert(P2.labelOf(mc.read(settings, 'mod'), 'restrict', '400000000000000002') === 'Без медиа', 'label');
    await RolePunishment.create({ guildId: G, userId: '500000000000000001', kind: 'restrict', roleId: '400000000000000002', caseNumber: 41, reason: 'r', givenBy: BOT });
    const map = await P2.caseLabels(G, [41, 42], settings);
    assert(map.get(41) === 'Без медиа' && !map.has(42), 'by case');
    const e = require('../bot/utils/modlog').caseEmbed({ action: 'restrict', caseNumber: 41, reason: 'r', userId: '500000000000000001', moderatorId: BOT, punishLabel: 'Без медиа' });
    assert(/Ограничение «Без медиа» · дело #41/.test(e.data.title), e.data.title);
  });

  srv.close();
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(failed ? 1 : 0);
})();
