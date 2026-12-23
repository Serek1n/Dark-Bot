// Master TZ, stage 7: custom commands v2 («Когда → Условия → Действия»), quests, the DJ role and the vote to skip, the live
// player of the panel (state, queue moves with a key, adding by link), the server's playlists, the setup wizard (/setup and
// «Быстрая настройка»): a new server configured «from scratch», and a second run that changes nothing.
process.env.DATABASE_PATH = './data/test_tz2_stage7.sqlite';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = q.user || { id: '100000000000000009', username: 'admin' }; q.access = q.access || { full: true, scopes: new Set(), reason: 'owner' }; n(); } });
const CH = [{ id: '300000000000000001', name: 'general', type: 0 }, { id: '300000000000000002', name: 'mod-log', type: 0 }];
const RO = [{ id: '400000000000000001', name: 'Модераторы', position: 5 }, { id: '400000000000000002', name: 'Участник', position: 2 }, { id: '400000000000000003', name: 'DJ', position: 3 }];
stub('discordApi.js', { getBotGuildIds: async () => [], getBotGuilds: async () => new Map(), getGuildChannels: async () => CH, getGuildRoles: async () => RO, getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: { get: async (url) => {
  if (url === '/guilds/' + G) return { data: { owner_id: '100000000000000009', roles: [...RO, { id: 'bot', position: 10, permissions: String(P.ManageRoles) }] } };
  if (url.startsWith('/guilds/' + G + '/members/')) return { data: { roles: ['bot'] } };
  throw new Error('offline');
} } });
const express = require('express');
const { PermissionFlagsBits: P, ChannelType } = require('discord.js');

const G = '777000000000000077';
const U1 = '500000000000000001'; const U2 = '500000000000000002';

/** A member with roles and rights. */
function member(id, { roles = [], perms = 0n, guild } = {}) {
  const set = new Map(roles.map((r) => [r, { id: r }]));
  const m = { id, user: { id, username: 'u' + id.slice(-2), bot: false, displayAvatarURL: () => null, sent: [], send: async (p) => { m.user.sent.push(p); } }, displayName: 'u' + id.slice(-2), guild,
    permissions: { has: (b) => (perms & BigInt(b)) === BigInt(b) },
    roles: { cache: set, add: async (role) => { const rid = role.id || role; set.set(rid, { id: rid }); m.given.push(rid); }, remove: async (rid) => { set.delete(rid.id || rid); m.taken.push(rid.id || rid); } },
    given: [], taken: [] };
  return m;
}
function fakeGuild() {
  const g = { id: G, name: 'Тест', ownerId: '100000000000000009', created: [] };
  const roleObj = (id, name, extra = {}) => ({ id, name, position: 2, managed: false, editable: true, permissions: { bitfield: 0n }, ...extra });
  g.roles = { cache: new Map([['400000000000000002', roleObj('400000000000000002', 'Участник')], ['400000000000000009', roleObj('400000000000000009', 'Админ', { permissions: { bitfield: P.Administrator } })]]) };
  const chan = (id, name, type = ChannelType.GuildText) => ({ id, name, type, sent: [], send: async (p) => { chan.last = p; g.sent = (g.sent || []).concat([[id, p]]); } });
  g.channels = { cache: new Map([['300000000000000001', chan('300000000000000001', 'general')], ['300000000000000002', chan('300000000000000002', 'mod-log')]]),
    create: async (o) => { const id = String(300000000000000100n + BigInt(g.created.length)); const c = chan(id, o.name, o.type); g.channels.cache.set(id, c); g.created.push(o); return c; } };
  g.members = { me: { id: '100000000000000001', permissions: { has: () => true }, roles: { highest: { position: 10 } } } };
  g.iconURL = () => null;
  return g;
}

(async () => {
  const db = require('../db'); await db.init();
  const { GuildSettings, CustomCommand, MemberProfile, MemberQuest, Playlist } = db;
  const mc = require('../bot/utils/moduleConfig');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const settings = await GuildSettings.create({ guildId: G, customCommandsEnabled: true, prefix: '!' });
  const balance = async (id) => Number((await MemberProfile.findOne({ where: { guildId: G, userId: id } }))?.balance || 0);

  // ---- the panel ----
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
  let full = true;
  app.use((q, s, n) => { q.user = { id: '100000000000000009', username: 'admin' }; q.access = { full, scopes: new Set(), reason: full ? 'owner' : 'scopes' }; s.locals.user = q.user; s.locals.guilds = []; s.locals.access = { full, scopes: [] }; n(); });
  app.use(require('../web/middleware/panelAudit').panelAudit);
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/${G}`;
  const post = (p, body, json = false) => fetch(`${base}${p}`, { method: 'POST', redirect: 'manual', body: new URLSearchParams(body), headers: json ? { accept: 'application/json', 'x-requested-with': 'fetch' } : {} });

  // ---- custom commands v2 ----
  const cc = require('../bot/modules/customCommands');
  await test('custom commands v2: the panel saves «Когда → Условия → Действия»; the same command saved again replaces it', async () => {
    let r = await post('/custom-commands', { kind: 'command', trigger: '!правила', response: 'Правила: {member.mention}', act_reply: 'on', act_coins: '15', act_xp: '20', cooldownSec: '60' });
    assert(r.status === 302 && !/invalid/.test(r.headers.get('location')), `save ${r.status} ${r.headers.get('location')}`);
    r = await post('/custom-commands', { kind: 'command', trigger: 'правила', response: 'Правила v2', act_reply: 'on', act_coins: '15', act_xp: '20', cooldownSec: '60' });
    const rows = await CustomCommand.findAll({ where: { guildId: G } });
    assert(rows.length === 1 && rows[0].trigger === 'правила' && rows[0].response === 'Правила v2', JSON.stringify(rows.map((x) => x.trigger)));
    const rule = cc.normalize(rows[0].get({ plain: true }));
    assert(rule.kind === 'command' && rule.actions.coins === 15 && rule.cooldownSec === 60 && rule.actions.reply, JSON.stringify(rule));
    // nothing to do: refused
    r = await post('/custom-commands', { kind: 'keyword', trigger: 'привет' });
    assert(/invalid/.test(r.headers.get('location')), 'a rule with no action is refused');
    await post('/custom-commands', { kind: 'keyword', trigger: 'Помогите', response: 'Откройте тикет: /ticket', act_reply: 'on', cond_roles: '400000000000000002', cooldownSec: '30' });
    await post('/custom-commands', { kind: 'join', act_reply: 'on', response: 'Добро пожаловать!', act_giveRole: '400000000000000002' });
    await post('/custom-commands', { kind: 'role', roleKey: '400000000000000002', act_reply: 'on', response: 'Роль получена', act_coins: '5' });
    assert((await CustomCommand.count({ where: { guildId: G } })) === 4, 'four rules');
  });

  await test('custom commands v2: a command answers, pays coins once per cooldown; a keyword needs its role; a role rule does not loop', async () => {
    cc._reset();
    const g = fakeGuild();
    const channel = { id: '300000000000000001', parentId: null, sent: [], send: async (p) => { channel.sent.push(p); } };
    const msg = (content, m) => ({ guild: g, member: m, author: m.user, channelId: channel.id, channel, content });
    const m1 = member(U1, { guild: g });
    assert(await cc.onMessage(msg('!правила тест', m1), settings), 'command ran');
    assert(channel.sent.length === 1 && channel.sent[0].content === 'Правила v2' && channel.sent[0].allowedMentions.parse.join() === 'users', JSON.stringify(channel.sent[0]));
    assert(await balance(U1) === 15, `coins ${await balance(U1)}`);
    assert(Number((await MemberProfile.findOne({ where: { guildId: G, userId: U1 } })).xp) === 20, 'xp given');
    assert(!(await cc.onMessage(msg('!правила', m1), settings)), 'cooldown holds');
    assert(await balance(U1) === 15, 'paid once');
    // keyword: only with the role «Участник»
    assert(!(await cc.onMessage(msg('ПОМОГИТЕ пожалуйста', m1), settings)), 'no role — no answer');
    const m2 = member(U2, { guild: g, roles: ['400000000000000002'] });
    assert(await cc.onMessage(msg('ой, помогите', m2), settings), 'with the role');
    // join: a DM (no channel chosen) and the role; the role it gave does not start the «role» rule
    const m3 = member('500000000000000003', { guild: g });
    assert(await cc.onJoin(m3, settings) === 1, 'join rule');
    assert(m3.user.sent.length === 1 && m3.given.includes('400000000000000002'), 'DM + role');
    assert(await cc.onRolesAdded(m3, ['400000000000000002'], settings) === 0, 'a role given by a rule does not loop');
    const m4 = member('500000000000000004', { guild: g });
    assert(await cc.onRolesAdded(m4, ['400000000000000002'], settings) === 1 && await balance('500000000000000004') === 5, 'a role given by someone: the rule runs');
    // a role with the management rights is never given by a rule
    const row = await CustomCommand.findOne({ where: { guildId: G, kind: 'join' } });
    await row.update({ actionsJson: JSON.stringify({ reply: false, giveRole: '400000000000000009' }) });
    cc._reset();
    const m5 = member('500000000000000005', { guild: g });
    await cc.onJoin(m5, settings);
    assert(!m5.given.includes('400000000000000009'), 'admin role refused');
    // switched off: silent
    await CustomCommand.update({ enabled: false }, { where: { guildId: G, trigger: 'правила' } });
    cc._reset();
    assert(!(await cc.onMessage(msg('!правила', member('500000000000000006', { guild: g })), settings)), 'disabled rule');
  });

  await test('run history: done, failed with the reason, skipped by a condition (once a minute); kept 14 days and 500 per server', async () => {
    const runs = require('../bot/modules/automationRuns');
    await runs.flush();
    const all = await runs.list(G, { limit: 200 });
    const ok = all.find((r) => r.outcome === 'ok' && r.ruleKey === 'правила');
    assert(ok && ok.done.includes('reply') && ok.done.includes('reward') && ok.userId === U1 && ok.channelId === '300000000000000001', 'ok run: ' + JSON.stringify(ok));
    const skip = all.filter((r) => r.outcome === 'skipped' && r.reason === 'roles');
    assert(skip.length === 1 && skip[0].ruleKey === 'помогите', 'skipped by the role: ' + JSON.stringify(skip));
    const failed = all.find((r) => r.outcome === 'failed' && r.ruleKind === 'join');
    assert(failed && failed.errors[0].action === 'giveRole' && failed.errors[0].code === 'unsafe', 'the admin role refused is a failure: ' + JSON.stringify(failed));
    assert(!all.some((r) => r.userId === '500000000000000006'), 'a switched off rule writes nothing');
    assert((await runs.list(G, { outcome: 'problems' })).every((r) => ['partial', 'failed'].includes(r.outcome)), 'the problems filter');
    const c = await runs.counts(G); assert(c.ok >= 3 && c.failed >= 1 && c.skipped === 1, JSON.stringify(c));
    // a second skip by the same member and rule within a minute is not kept
    const rule = { id: 999, kind: 'keyword', key: 'x' }; const t0 = Date.now();
    assert(runs.record({ guildId: G, rule, userId: U1, outcome: 'skipped', reason: 'channel' }, t0) && !runs.record({ guildId: G, rule, userId: U1, outcome: 'skipped', reason: 'channel' }, t0 + 1000), 'skip once a minute');
    assert(runs.record({ guildId: G, rule, userId: U1, outcome: 'skipped', reason: 'channel' }, t0 + 61_000), 'again after a minute');
    // retention: older than 14 days and above 500 per server go
    runs._reset();
    for (let i = 0; i < runs.PER_GUILD + 20; i++) runs.record({ guildId: '900000000000000077', rule, userId: U1, outcome: 'ok', done: ['reply'] }, t0);
    runs.record({ guildId: G, rule, userId: U1, outcome: 'ok' }, t0 - 15 * 86400_000);
    await runs.flush();
    await runs.prune(t0);
    assert(await db.AutomationRun.count({ where: { guildId: '900000000000000077' } }) === runs.PER_GUILD, 'capped per server');
    assert(await db.AutomationRun.count({ where: { guildId: G, ruleId: 999 } }) === 0, 'the old one is gone');
    assert(await db.AutomationRun.count({ where: { guildId: G } }) > 0, 'the fresh ones stay');
    // the buffer is capped: a flood drops the oldest unwritten runs, not the process' memory
    for (let i = 0; i < runs.MAX_BUFFER + 50; i++) runs.record({ guildId: G, rule, userId: U1, outcome: 'ok' });
    assert(runs._pending() === runs.MAX_BUFFER, 'buffer ' + runs._pending());
    runs._reset();
  });

  await test('otherwise, delays, the rate limit: «иначе» answers when the conditions fail; a delay survives in the database and pays once', async () => {
    cc._reset();
    const runs = require('../bot/modules/automationRuns'); runs._reset();
    const g = fakeGuild();
    const people = new Map();
    g.members.fetch = async (id) => { if (!people.has(id)) throw new Error('Unknown Member'); return people.get(id); };
    const client = { guilds: { cache: new Map([[G, g]]) } };
    const channel = g.channels.cache.get('300000000000000001');
    const msg = (content, m) => ({ guild: g, member: m, author: m.user, channelId: channel.id, channel, content });
    const lastSent = () => (g.sent || []).slice(-1)[0]?.[1];
    // «otherwise»: a keyword for the role «Участник»; without it the member is told so, and gets no coins
    let r = await post('/custom-commands', { kind: 'keyword', trigger: 'скидка', response: 'Ваша скидка 10%', act_reply: 'on', act_coins: '3', cond_roles: '400000000000000002', else_response: 'Только для участников, {member.mention}', cooldownSec: '5' });
    assert(!/invalid/.test(r.headers.get('location')), 'saved');
    const saved = cc.normalize((await CustomCommand.findOne({ where: { guildId: G, trigger: 'kw:скидка' } })).get({ plain: true }));
    assert(saved.actions.else && saved.actions.else.reply && /Только для участников/.test(saved.actions.else.response), 'else stored: ' + JSON.stringify(saved.actions.else));
    const page = await (await fetch(`${base}/custom-commands?edit=${saved.id}`)).text();
    assert(/4\. Иначе/.test(page) && /Только для участников, \{member\.mention\}/.test(page), 'the form shows «otherwise»');
    assert(/class="cc-scheme" data-cc-scheme data-prefix="/.test(page) && /src="\/js\/cc-scheme\.js\?v=/.test(page), 'the live scheme of the rule (js/cc-scheme.js)');
    const outsider = member('500000000000000021', { guild: g });
    assert(await cc.onMessage(msg('дайте скидка', outsider), settings), 'the otherwise branch ran');
    assert(/Только для участников, <@500000000000000021>/.test(lastSent()?.content), 'the otherwise answer: ' + JSON.stringify(lastSent()));
    assert(await balance('500000000000000021') === 0, 'no coins in «otherwise»');
    assert(!(await cc.onMessage(msg('скидка?', outsider), settings)), 'the cooldown holds for «otherwise» too');
    // a delay: nothing now, a job in the database; when due it runs once, for a member still on the server
    await post('/custom-commands', { kind: 'command', trigger: 'позже', response: 'Готово, {member.mention}', act_reply: 'on', act_coins: '7', act_delayMin: '5', act_thread: 'on', cooldownSec: '5' });
    const later = cc.normalize((await CustomCommand.findOne({ where: { guildId: G, trigger: 'позже' } })).get({ plain: true }));
    assert(later.actions.delayMin === 5 && later.actions.thread === false, 'a delayed rule opens no thread');
    const waiter = member('500000000000000022', { guild: g }); people.set(waiter.id, waiter);
    const gone = member('500000000000000023', { guild: g });
    g.sent = [];
    assert(await cc.onMessage(msg('!позже', waiter), settings) && await cc.onMessage(msg('!позже', gone), settings), 'accepted');
    assert(!lastSent() && await balance(waiter.id) === 0, 'nothing yet');
    assert(await db.AutomationJob.count({ where: { guildId: G } }) === 2, 'two jobs waiting');
    assert(await cc.runDueJobs(client, new Date(Date.now() + 60_000)) === 0, 'not due yet');
    const at = new Date(Date.now() + 6 * 60_000);
    const both = await Promise.all([cc.runDueJobs(client, at), cc.runDueJobs(client, at)]);
    assert(both[0] + both[1] === 2, 'each job taken once: ' + both);
    assert(await balance(waiter.id) === 7 && /Готово, <@500000000000000022>/.test(lastSent()?.content), 'paid and answered after the delay');
    assert(await balance(gone.id) === 0, 'the one who left gets nothing');
    assert(await db.AutomationJob.count({ where: { guildId: G } }) === 0, 'jobs gone');
    // the rate limit: at most RATE_PER_MIN runs a minute on a server
    await post('/custom-commands', { kind: 'command', trigger: 'правила2', response: 'ok', act_reply: 'on' });
    cc._reset(); let ran = 0;
    for (let i = 0; i < cc.RATE_PER_MIN + 5; i++) if (await cc.onMessage(msg('!правила2', member(String(600000000000000000n + BigInt(i)), { guild: g })), settings)) ran++;
    assert(ran === cc.RATE_PER_MIN, 'limited: ' + ran);
    await runs.flush();
    const all = await runs.list(G, { limit: 200 });
    assert(all.some((x) => x.reason === 'else:roles' && x.outcome === 'ok'), 'otherwise in the history');
    assert(all.filter((x) => x.outcome === 'delayed').length === 2, 'delayed in the history');
    assert(all.some((x) => x.reason === 'delay' && x.outcome === 'ok' && x.userId === waiter.id), 'the delayed run in the history');
    assert(all.some((x) => x.reason === 'delay' && x.outcome === 'failed' && x.errors[0].code === 'nomember'), 'the member who left');
    assert(all.some((x) => x.reason === 'ratelimit'), 'the rate limit in the history');
    await db.AutomationRun.destroy({ where: { guildId: G, ruleKey: 'правила2' } }); // the flood would push the rest off the page's 50
    const hist = await (await fetch(`${base}/custom-commands`)).text();
    assert(/Отложено/.test(hist) && /ветка «иначе»: нет нужной роли/.test(hist) && /участник ушёл с сервера/.test(hist) && /иначе: ответ/.test(hist), 'history and list texts');
    runs._reset(); cc._reset();
  });

  // ---- quests ----
  const quests = require('../bot/modules/quests');
  await test('quests: the same tasks for the same member and day; messages count once per 10 s; done pays once', async () => {
    quests._reset();
    const cfg = mc.read(settings, 'quests');
    const a = quests.generate(cfg, 'daily', G, U1, '2026-12-04'); const b = quests.generate(cfg, 'daily', G, U1, '2026-12-04');
    assert(a.length === 3 && JSON.stringify(a) === JSON.stringify(b), 'deterministic');
    assert(quests.generate({ ...cfg, tMessages: false, tVoice: false, tPvp: false, tGifts: false }, 'daily', G, U1, 'x').length === 0, 'no kinds — no tasks');
    assert(quests.weekKey(new Date('2026-12-06T10:00:00Z')) === '2026-11-30' && quests.weekKey(new Date('2026-11-30T00:00:00Z')) === '2026-11-30', 'week from Monday');
    // only messages, an easy target: 30 messages
    mc.write(settings, 'quests', { daily: 1, weekly: 0, tMessages: true, tVoice: false, tPvp: false, tGifts: false, coins: 100, xp: 10, crystals: 0 }); await settings.save();
    const t0 = new Date('2026-12-04T12:00:00Z');
    const view = await quests.listOf(G, U2, { settings, now: t0 });
    const q = view.daily[0];
    assert(view.daily.length === 1 && q.type === 'messages' && view.weekly.length === 0, JSON.stringify(view.daily));
    const before = await balance(U2);
    let done = [];
    for (let i = 0; i < q.target; i += 1) done = done.concat(await quests.progress(G, U2, 'messages', 1, { settings, now: new Date(t0.getTime() + i * 11000) }));
    assert(!(await quests.progress(G, U2, 'messages', 1, { settings, now: new Date(t0.getTime() + q.target * 11000 - 5000) })).length, 'flood ignored');
    assert(done.length === 1, `done ${done.length}`);
    assert(await balance(U2) === before + q.rewardCoins, 'reward paid');
    assert(Number((await MemberProfile.findOne({ where: { guildId: G, userId: U2 } })).xp) === q.rewardXp, 'quest xp');
    await quests.progress(G, U2, 'messages', 1, { settings, now: new Date(t0.getTime() + 999999) });
    assert(await balance(U2) === before + q.rewardCoins, 'paid only once');
    const row = await MemberQuest.findOne({ where: { guildId: G, userId: U2 } });
    assert(row.completedAt && row.progress === row.target, 'stored');
    // the /quests card
    const e = require('../bot/commands/economy/quests').questsEmbed(await quests.listOf(G, U2, { settings, now: t0 }), { name: 'Тест', cur: { coins: 'монет', crystals: 'кр.' } }).toJSON();
    assert(/За день · 1\/1/.test(e.fields[0].name) && /✅/.test(e.fields[0].value), JSON.stringify(e.fields));
    // the economy off: no quests
    settings.economyEnabled = false; await settings.save();
    assert(!(await quests.progress(G, U1, 'pvp', 1, { settings })).length && (await quests.listOf(G, U1, { settings })).daily.length === 0, 'economy off');
    settings.economyEnabled = true; await settings.save();
  });

  // ---- DJ and the vote ----
  const dj = require('../bot/modules/music/dj');
  await test('DJ: the requester and a DJ skip at once; others vote (50% of the listeners, rounded up); «only DJ» refuses the rest', async () => {
    mc.write(settings, 'music', { djRoleId: '400000000000000003', voteSkip: true, voteSkipPct: 50, djOnly: false }); await settings.save();
    const q = { playing: { title: 'A', url: 'u1', requestedBy: U1 }, listeners: () => 4 };
    assert(dj.decideSkip(q, member(U1), settings).skip, 'requester');
    assert(dj.decideSkip(q, member(U2, { roles: ['400000000000000003'] }), settings).skip, 'DJ role');
    let r = dj.decideSkip(q, member('500000000000000011'), settings);
    assert(!r.skip && r.votes === 1 && r.needed === 2, JSON.stringify(r));
    r = dj.decideSkip(q, member('500000000000000011'), settings);
    assert(!r.skip && r.votes === 1, 'one vote per person');
    r = dj.decideSkip(q, member('500000000000000012'), settings);
    assert(r.skip, 'second vote skips');
    q.playing = { title: 'B', url: 'u2', requestedBy: U1 };
    assert(dj.decideSkip(q, member('500000000000000011'), settings).votes === 1, 'votes belong to the track');
    mc.write(settings, 'music', { voteSkip: false, djOnly: true }); await settings.save();
    assert(dj.decideSkip(q, member('500000000000000013'), settings).refused, 'only DJ');
    assert(!dj.canControl(member('500000000000000013'), settings, q) && dj.canControl(member('500000000000000013', { perms: P.ManageGuild }), settings, q), 'controls');
    assert(dj.canControl(member('500000000000000013'), settings, { listeners: () => 1 }), 'alone with the bot');
    mc.write(settings, 'music', { voteSkip: false, djOnly: false }); await settings.save();
    assert(dj.decideSkip(q, member('500000000000000013'), settings).skip, 'default: anyone skips (as before)');
  });

  // ---- the live player ----
  const player = require('../bot/modules/music/player');
  await test('live player: the state as JSON; queue moves and removals name the track by key; adding by link', async () => {
    const mk = (n) => ({ title: 'T' + n, url: 'https://y/' + n, duration: '3:00', durationSec: 180 });
    const fake = { playing: { ...mk(0), requestedBy: U1 }, tracks: [mk(1), mk(2), mk(3)], paused: false, loop: 'off', volume: 0.5, voiceChannel: { id: 'v', name: 'Голос' }, playlist: null,
      position: () => 42, refreshPanel: () => { fake.refreshed = (fake.refreshed || 0) + 1; }, skip: () => { fake.skipped = true; },
      removeAt: player.GuildQueue.prototype.removeAt, move: player.GuildQueue.prototype.move, enqueue(t) { fake.tracks.push(t); }, setVolume(v) { fake.volume = v; } };
    const orig = player.getQueue; player.getQueue = (id) => (id === G ? fake : null);
    const origResolve = player.resolveQuery; player.resolveQuery = async () => [mk(9)];
    try {
      const st = await (await fetch(`${base}/music/state`)).json();
      assert(st.ok && st.now.title === 'T0' && st.now.position === 42 && st.now.next.length === 3 && st.now.next[1].key === 'https://y/2', JSON.stringify(st));
      let r = await post('/music/control', { action: 'remove', index: '1', key: 'https://y/1' }, true);
      assert(r.status === 400, 'a wrong key is refused');
      r = await post('/music/control', { action: 'move', index: '2', key: 'https://y/3', to: '0' }, true);
      let j = await r.json();
      assert(r.status === 200 && j.now.next.map((t) => t.title).join() === 'T3,T1,T2', JSON.stringify(j));
      r = await post('/music/control', { action: 'remove', index: '1', key: 'https://y/1' }, true); j = await r.json();
      assert(j.now.next.map((t) => t.title).join() === 'T3,T2', 'removed');
      r = await post('/music/control', { action: 'volume', volume: '80' }, true); j = await r.json();
      assert(j.now.volume === 80, 'volume');
      r = await post('/music/queue/add', { query: 'https://y/9' }, true); j = await r.json();
      assert(j.ok && j.now.total === 3 && j.now.next[2].title === 'T9', JSON.stringify(j.now.next));
      // the server's playlist from the queue
      r = await post('/music/server-playlists', { name: 'Вечер', fromQueue: '1' });
      assert(r.status === 302, `server playlist ${r.status}`);
      const p = await Playlist.findOne({ where: { ownerId: `guild:${G}` } });
      assert(p && p.scope === 'guild' && p.guildId === G && p.name === 'Вечер', 'stored as the server\'s');
      const pl = require('../bot/modules/music/playlists');
      assert((await pl.tracksOf(p.id)).length === 4, 'what plays + what waits');
      const found = await pl.playable(U2, 'вечер', G);
      assert(found.id === p.id, 'played by name from the server');
      let refused = false; try { await pl.playable(U2, 'вечер'); } catch { refused = true; }
      assert(refused, 'not without the server');
      const page = await (await fetch(`${base}/music`)).text();
      assert(/data-music-live=/.test(page) && /Плейлисты сервера/.test(page) && /Вечер/.test(page) && /DJ и голосование/.test(page), 'music page');
      const pp = await fetch(`${base}/music/playlist/${p.id}`); assert(pp.status === 200 && /Плейлисты сервера/.test(await pp.text()), 'server playlist page');
    } finally { player.getQueue = orig; player.resolveQuery = origResolve; }
    const none = await (await fetch(`${base}/music/state`)).json();
    assert(none.ok && none.now === null, 'nothing plays');
  });

  // ---- the setup wizard ----
  const wizard = require('../bot/modules/setupWizard');
  await test('setup wizard «from scratch»: modules, theme, automod, an empty ladder filled, channels bound or created; a second run changes nothing', async () => {
    const s = await GuildSettings.create({ guildId: '777000000000000078', economyEnabled: false, musicEnabled: false });
    const g = fakeGuild(); g.id = s.guildId;
    const plan = wizard.plan(g, s, 'gaming', { createChannels: true });
    assert(plan.find((i) => i.key === 'module:economy').change && plan.find((i) => i.key === 'channel:modLog').text.includes('привязать #mod-log'), JSON.stringify(plan));
    const r = await wizard.apply(g, s, 'gaming', { createChannels: true });
    assert(!r.failed.length, JSON.stringify(r.failed));
    await s.reload();
    assert(s.economyEnabled && s.musicEnabled && s.automodEnabled && s.automodBlockInvites && s.automodMentionLimit === 6, 'modules and automod');
    assert(JSON.parse(s.appearance).theme === 'neon', 'theme');
    assert(mc.read(s, 'mod').ladder.length === 2, 'ladder');
    assert(s.modLogChannelId === '300000000000000002', 'bound by name');
    assert(s.welcomeChannelId && s.tempVoiceJoinChannelId && s.tempVoiceCategoryId && g.created.some((c) => c.name === '➕ Создать комнату'), JSON.stringify(g.created));
    assert(s.setupProfile === 'gaming' && s.setupAt, 'profile kept');
    const again = wizard.plan(g, s, 'gaming', { createChannels: true });
    assert(again.every((i) => !i.change), JSON.stringify(again.filter((i) => i.change)));
    // the hub on top: stricter automod, the ladder not overwritten, anti-raid on
    const r2 = await wizard.apply(g, s, 'hub', { createChannels: false, skip: ['theme'] });
    await s.reload();
    assert(mc.read(s, 'mod').ladder.length === 2 && mc.read(s, 'mod').antiRaid && s.automodBlockLinks && JSON.parse(s.appearance).theme === 'neon' && r2.done.length > 0, 'hub on top');
    // «Творческий» no longer offers the removed «Доска почёта»: no step, no channel «лучшее»
    const cr = wizard.plan(g, s, 'creative', { createChannels: true });
    assert(!cr.some((i) => /starboard|лучш/i.test(i.key + i.text)), 'a step of the removed starboard: ' + JSON.stringify(cr.map((i) => i.key)));
    // the /setup preview
    const pv = require('../bot/commands/utility/setup').previewPayload(g, s, 'hub', true);
    assert(pv.components[0].components[0].data.custom_id === 'setup:apply:hub:1', 'buttons');
  });

  await test('«Быстрая настройка» in the panel: the page; only owners and administrators apply; unticked steps are skipped', async () => {
    const page = await (await fetch(`${base}/setup?profile=clan`)).text();
    assert(/Быстрая настройка/.test(page) && /Обучение \/ клан/.test(page) && /name="step"/.test(page), 'page');
    // S6: the bot on the server below a role with moderation rights — the page says so
    const bridge = require('../web/botBridge'); const was = bridge.getClient;
    const lg = fakeGuild(); lg.members.me.roles = { highest: { id: '400000000000000003', position: 1 } };
    lg.roles.cache.get('400000000000000009').position = 5;
    lg.roles.cache.get('400000000000000009').permissions = { has: (bit) => BigInt(bit) === P.Administrator };
    lg.roles.cache.get('400000000000000002').position = 0;
    lg.roles.cache.get('400000000000000002').permissions = { has: () => false };
    bridge.getClient = () => ({ guilds: { cache: new Map([[G, lg]]) } });
    try {
      const warned = await (await fetch(`${base}/setup?profile=clan&channels=0`)).text();
      assert(/id="suHierarchy"/.test(warned) && /«Админ»/.test(warned), 'the unreachable roles are shown');
    } finally { bridge.getClient = was; }
    assert(!/id="suHierarchy"/.test(page), 'no bot: no warning');
    full = false;
    let r = await post('/setup', { profile: 'clan', step: 'module:tickets' });
    assert(/noperm/.test(r.headers.get('location')), 'refused for scopes');
    full = true;
    settings.ticketsEnabled = false; settings.remindersEnabled = false; await settings.save();
    r = await post('/setup', { profile: 'clan', step: 'module:tickets' });
    assert(/done=1/.test(r.headers.get('location')), r.headers.get('location'));
    await settings.reload();
    assert(settings.ticketsEnabled && !settings.remindersEnabled && settings.setupProfile === 'clan', 'only the ticked step');
    const ov = await (await fetch(`${base}`)).text();
    assert(!/Быстрая настройка за 2 минуты/.test(ov), 'the overview card hides after a setup');
  });

  await test('pages: custom commands v2, quests, the economy tab', async () => {
    const c = await (await fetch(`${base}/custom-commands`)).text();
    assert(/Что запускает правило/.test(c) && /Ключевое слово/.test(c) && /Выключить|Включить/.test(c), 'custom commands page');
    assert(/История срабатываний/.test(c) && /badge-unban/.test(c) && /роль выше роли бота/.test(c), 'run history on the page');
    const pr = await (await fetch(`${base}/custom-commands?runs=problems`)).text();
    assert(/роль выше роли бота/.test(pr) && !/badge-unban">Выполнено/.test(pr), 'problems only');
    const e = await fetch(`${base}/custom-commands?edit=${(await CustomCommand.findOne({ where: { guildId: G, kind: 'keyword' } })).id}`);
    assert(e.status === 200 && /Изменить правило/.test(await e.text()), 'edit');
    const q = await (await fetch(`${base}/economy-quests`)).text();
    assert(/Квесты/.test(q) && /Заданий на день/.test(q) && /Как это выглядит у участника/.test(q), 'quests page');
    const r = await post('/config/quests', { _fields: 'daily,weekly', daily: '2', weekly: '1' });
    assert(r.status === 302, 'quests saved');
    await settings.reload();
    assert(mc.read(settings, 'quests').daily === 2 && mc.read(settings, 'quests').weekly === 1, 'stored');
  });

  await test('final acceptance: level roles and boosts sort by their columns', async () => {
    const l = await (await fetch(`${base}/leveling-rewards`)).text();
    assert(!/Ролей за уровни пока нет/.test(l) ? /data-ft-sort="0" data-ft-num>Уровень/.test(l) : true, 'level roles sort');
    const b = await (await fetch(`${base}/channel-boosts`)).text();
    assert(b.includes('class="ft-sort"') || /Бустов пока нет|пока нет/.test(b), 'boosts sort');
  });

  srv.close();
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(failed ? 1 : 0);
})();
