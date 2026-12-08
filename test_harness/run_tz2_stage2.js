// Master TZ, stage 2: the server's own presets (GuildPreset over /presets), lists of 0, 1 and 15+ records with no old
// limits (the ladder, the topics of tickets, the punish roles), several custom punish roles applied by punishments.js and
// /mod restrict, and «Права под роль» (system and own presets, «изменено», the sync of the roles that follow a preset).
process.env.DATABASE_PATH = './data/test_tz2_stage2.sqlite';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const ROLES = [{ id: '300000000000000001', name: 'Mute', position: 2 }, { id: '300000000000000002', name: 'Helpers', position: 3 }, { id: '300000000000000003', name: 'Mods', position: 4 }];
let ACCESS = { full: true, scopes: new Set(), reason: 'owner' };
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = q.user || { id: 'PANELMOD' }; q.access = ACCESS; n(); } });
stub('discordApi.js', {
  getBotGuildIds: async () => [], getGuildChannels: async () => [{ id: '123456789012345678', name: 'chat', type: 0 }, { id: '123456789012345679', name: 'voice', type: 2 }],
  getGuildRoles: async () => ROLES, getGuild: async (id) => ({ id, name: 'T', icon: null }),
  getUsers: async (ids) => Object.fromEntries(ids.map((i) => [i, { name: 'n' + i, avatar: '' }])), botApi: {}
});
const express = require('express');
const { makeUser, makeInteraction } = require('./mock');

(async () => {
  const db = require('../db'); await db.init();
  const { GuildSettings, GuildPreset, PanelRoleAccess, RolePunishment } = db;
  const P = require('../bot/modules/punishments');
  const mc = require('../bot/utils/moduleConfig');
  const cmd = require('../bot/commands/moderation/moderation');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };

  // ---- a fake server (as in run_stage5): roles with positions, members whose roles really change ----
  const S = {}; ['MUTE', 'QUAR', 'NOMEDIA', 'NOVOICE', 'R1', 'R2'].forEach((k, i) => { S[k] = String(500000000000000001n + BigInt(i)); });
  const client = { user: { id: 'BOT' }, users: { send: async () => {} }, guilds: { cache: new Map() } };
  const role = (name, position, o = {}) => ({ id: S[name] || name, name, position, managed: false, permissions: { bitfield: 0n }, comparePositionTo(x) { return position - x.position; }, ...o });
  const members = new Map();
  const G = { id: 'G6', name: 'Сервер', client, ownerId: 'OWNER', channels: { cache: new Map(), fetch: async () => null } };
  G.roles = { cache: new Map([role('G6', 0), role('MUTE', 3), role('QUAR', 3), role('NOMEDIA', 3), role('NOVOICE', 3), role('R1', 4), role('R2', 5)].map((r) => [r.id, r])) };
  G.roles.everyone = G.roles.cache.get('G6');
  G.members = { me: { id: 'BOT', permissions: { has: () => true }, roles: { highest: role('Dark', 10) } }, fetch: async (q) => { const id = typeof q === 'object' ? q.user : q; const m = members.get(id); if (!m) throw new Error('Unknown Member'); return m; } };
  client.guilds.cache.set(G.id, G);
  const mk = (id, ids = []) => {
    const cache = new Map(ids.map((r) => [r, G.roles.cache.get(r)]));
    const top = () => [...cache.values()].reduce((a, r) => (r.position > a.position ? r : a), role('none', 0));
    const m = { id, guild: G, client, user: { id, bot: false, username: 'u' + id }, permissions: { has: () => false }, moderatable: true, kickable: true, bannable: true, timeout: async () => {},
      roles: { cache, get highest() { return top(); },
        add: async (x) => { for (const r0 of [].concat(x)) { const r = typeof r0 === 'object' ? r0.id : r0; cache.set(r, G.roles.cache.get(r)); } },
        remove: async (r) => { cache.delete(r); },
        set: async (list) => { cache.clear(); for (const r of list) cache.set(r, G.roles.cache.get(r)); } } };
    members.set(id, m); return m;
  };
  await GuildSettings.create({ guildId: 'G6', modDmEnabled: false, modEscalateNeedsPerm: false });
  const setCfg = async (v) => { const s = await GuildSettings.findOne({ where: { guildId: 'G6' } }); mc.write(s, 'mod', { ...mc.read(s, 'mod'), ...v }); await s.save(); return s; };
  const cfgNow = async () => mc.read(await GuildSettings.findOne({ where: { guildId: 'G6' } }), 'mod');

  // ---- the panel ----
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: false }));
  app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
  app.use((q, s, n) => { s.locals.user = { id: 'PANELMOD', username: 'm' }; s.locals.guilds = []; s.locals.csrfToken = 't'; n(); });
  require('../web/botBridge').setClient(client);
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/G6`;
  const form = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) [].concat(v).forEach((x) => p.append(k, x)); return p; };
  const post = (u, o, fetchy = true) => fetch(base + u, { method: 'POST', body: form(o), redirect: 'manual', headers: fetchy ? { 'x-requested-with': 'fetch', accept: 'application/json' } : {} });
  const json = async (r) => ({ status: r.status, j: await r.json() });

  // ---- GuildPreset over /presets ----
  await test('presets: create, a duplicate name and an empty name are refused with the field named, list in order', async () => {
    const payload = JSON.stringify({ automodProfanity: true, automodSpamMessages: '5' });
    let r = await json(await post('/presets', { scope: 'automod', name: 'Ночной режим', description: 'строже ночью', payload }));
    assert(r.status === 200 && r.j.ok && r.j.preset.id && r.j.preset.payload.automodProfanity === true, JSON.stringify(r));
    r = await json(await post('/presets', { scope: 'automod', name: '  Ночной   режим ', payload }));
    assert(r.status === 422 && r.j.fieldErrors.name === 'Пресет с таким названием уже есть.', 'duplicate: ' + JSON.stringify(r));
    r = await json(await post('/presets', { scope: 'automod', name: '', payload }));
    assert(r.status === 422 && r.j.fieldErrors.name, 'empty name');
    r = await json(await post('/presets', { scope: 'automod', name: 'x'.repeat(65), payload }));
    assert(r.status === 422 && /64/.test(r.j.fieldErrors.name), 'long name');
    r = await json(await post('/presets', { scope: 'nope', name: 'a', payload }));
    assert(r.status === 422, 'unknown scope');
    r = await json(await post('/presets', { scope: 'automod', name: 'Пусто', payload: '{}' }));
    assert(r.status === 422, 'an empty form is not a preset');
    // the same name in another scope is fine
    r = await json(await post('/presets', { scope: 'mod_auto', name: 'Ночной режим', payload: JSON.stringify({ __lists: { ladder: [{ at: '3', action: 'timeout' }] } }) }));
    assert(r.j.ok, 'other scope');
    await post('/presets', { scope: 'automod', name: 'Дневной', payload });
    const list = await (await fetch(base + '/presets?scope=automod')).json();
    assert(list.ok && list.presets.map((p) => p.name).join() === 'Ночной режим,Дневной', JSON.stringify(list));
  });
  await test('presets: rename, update from the form, reorder, delete', async () => {
    const [a, b] = await GuildPreset.findAll({ where: { guildId: 'G6', scope: 'automod' }, order: [['sortOrder', 'ASC']] });
    let r = await json(await post(`/presets/${a.id}`, { name: 'Дневной' }));
    assert(r.status === 422 && r.j.fieldErrors.name, 'rename onto another name');
    r = await json(await post(`/presets/${a.id}`, { name: 'Ночь', description: '' }));
    assert(r.j.ok && r.j.preset.name === 'Ночь', 'renamed');
    r = await json(await post(`/presets/${a.id}`, { payload: JSON.stringify({ automodProfanity: false }) }));
    assert(r.j.ok && r.j.preset.payload.automodProfanity === false, 'payload updated');
    r = await json(await post('/presets/reorder', { scope: 'automod', ids: `${b.id},${a.id}` }));
    const list = await (await fetch(base + '/presets?scope=automod')).json();
    assert(r.j.ok && list.presets.map((p) => p.name).join() === 'Дневной,Ночь', JSON.stringify(list.presets.map((p) => p.name)));
    r = await json(await post(`/presets/${a.id}/delete`, {}));
    assert(r.j.ok && !(await GuildPreset.findByPk(a.id)), 'deleted');
    r = await json(await post(`/presets/${a.id}/delete`, {}));
    assert(r.status === 404, 'a second delete: not found');
  });
  await test('presets: the right of the form is needed; 50 per scope', async () => {
    ACCESS = { full: false, scopes: new Set(['settings.core']), reason: 'granted', member: { top: 1 } };
    let r = await json(await post('/presets', { scope: 'mod_auto', name: 'чужой', payload: '{"a":1}' }));
    assert(r.status === 403, 'no moderation.act: ' + r.status);
    r = await json(await post('/presets', { scope: 'automod', name: 'свой', payload: '{"a":1}' }));
    assert(r.j.ok, 'settings.core may keep automod presets');
    ACCESS = { full: true, scopes: new Set(), reason: 'owner' };
    for (let i = 0; i < 50; i++) await GuildPreset.create({ guildId: 'G6', scope: 'economy', name: 'e' + i, payloadJson: '{"a":1}', sortOrder: i });
    r = await json(await post('/presets', { scope: 'economy', name: 'лишний', payload: '{"a":1}' }));
    assert(r.status === 422 && /50/.test(r.j.error), '51st refused');
  });
  await test('presets: the pages carry their preset bars and the script', async () => {
    for (const [p, scope] of [['/automod', 'automod'], ['/moderation-auto', 'mod_auto'], ['/moderation-settings', 'mod_reasons'], ['/economy', 'economy'], ['/appearance', 'appearance'], ['/access', 'access_role']]) {
      const html = await (await fetch(base + p)).text();
      assert(html.includes(`data-preset-scope="${scope}"`), p + ' has no bar');
      assert(html.includes('/js/guild-presets.js'), p + ' has no script');
    }
  });

  // ---- lists of 0, 1 and 15+ records ----
  const ladderForm = (n) => { const o = { _page: 'auto', _fields: 'escalateBy,defaultPoints,decayDays,autoRevert,ladder', escalateBy: 'count', defaultPoints: '1', decayDays: '0' }; for (let i = 0; i < n; i++) Object.assign(o, { [`ladder_${i}_id`]: 'step_' + i, [`ladder_${i}_at`]: String(i + 1), [`ladder_${i}_action`]: 'timeout', [`ladder_${i}_minutes`]: '10', [`ladder_${i}_reason`]: 'r' + i }); return o; };
  await test('the ladder: 0, 1 and 20 steps save and render; 50 is the most', async () => {
    for (const n of [20, 1, 0, 50]) {
      await post('/moderation/modcfg', ladderForm(n), false);
      const c = await cfgNow();
      assert(c.ladder.length === n, `${n} steps saved as ${c.ladder.length}`);
      const html = await (await fetch(base + '/moderation-auto')).text();
      assert(html.includes('data-cv-max="50"') && (html.match(/name="ladder_\d+_at"/g) || []).length === n, `${n} steps rendered`);
    }
    await post('/moderation/modcfg', ladderForm(60), false);
    assert((await cfgNow()).ladder.length <= 50, 'over 50 is cut');
  });
  await test('tickets: 0, 1 and 25 topics; the topics render as a list with a template', async () => {
    const S2 = await GuildSettings.findOne({ where: { guildId: 'G6' } });
    for (const n of [0, 1, 25]) {
      const o = { _fields: 'categories' };
      for (let i = 0; i < n; i++) Object.assign(o, { [`categories_${i}_label`]: 'Тема ' + i, [`categories_${i}_questions_0_label`]: 'Ник?', [`categories_${i}_questions_0_required`]: 'on' });
      await post('/tickets/settings', o, false);
      await S2.reload();
      const c = mc.read(S2, 'tickets');
      assert(c.categories.length === n, `${n} topics saved as ${c.categories.length}`);
      if (n) assert(c.categories[n - 1].questions[0].label === 'Ник?', 'questions kept');
      const html = await (await fetch(base + '/tickets')).text();
      assert(html.includes('data-cv-max="25"') && html.includes('categories___i___label') && (html.match(/name="categories_\d+_label"/g) || []).length === n, `${n} topics rendered`);
    }
  });

  // ---- several custom punish roles ----
  await test('punish roles: three of them save from the panel with their deny boxes and strip flag', async () => {
    const o = { _fields: 'punishRoles,quarantineChannelId,silentDefault' };
    const list = [['role_mute_default', S.MUTE, 'role_mute', 'Мут ролью', 'mute', ['SendMessages', 'Speak'], false], ['pr_media', S.NOMEDIA, 'restrict', 'Без медиа', 'media', ['AttachFiles', 'EmbedLinks'], false], ['pr_hard', S.NOVOICE, 'restrict', 'Строгий', 'custom', ['Connect', 'SendMessages'], true]];
    list.forEach(([id, roleId, kind, label, preset, deny, strip], i) => Object.assign(o, { [`punishRoles_${i}_id`]: id, [`punishRoles_${i}_roleId`]: roleId, [`punishRoles_${i}_kind`]: kind, [`punishRoles_${i}_label`]: label, [`punishRoles_${i}_preset`]: preset, [`punishRoles_${i}_deny`]: deny, ...(strip ? { [`punishRoles_${i}_stripExistingRoles`]: 'on' } : {}) }));
    await post('/moderation/modcfg', o, false);
    const c = await cfgNow();
    assert(c.punishRoles.length === 3, 'three: ' + JSON.stringify(c.punishRoles));
    const hard = c.punishRoles.find((r) => r.id === 'pr_hard');
    assert(hard && hard.stripExistingRoles && hard.perms.Connect === false && hard.perms.SendMessages === false && hard.sortOrder === 2, JSON.stringify(hard));
    assert(c.punishRoles.find((r) => r.id === 'pr_media').perms.AttachFiles === false, 'media perms');
    assert(c.muteRoleId === S.MUTE, 'the legacy mute role follows');
  });
  await test('punishments.js: a punish role by its id; one that strips roles keeps and gives them back', async () => {
    const m = mk('U1', [S.R1, S.R2]);
    const a = await P.apply(G, m, 'restrict', { punishRoleId: 'pr_media', moderatorId: 'MOD', reason: 'мемы' });
    assert(m.roles.cache.has(S.NOMEDIA) && m.roles.cache.has(S.R1) && !a.row.savedRoles, 'media: roles stay');
    const b = await P.apply(G, m, 'restrict', { punishRoleId: 'pr_hard', moderatorId: 'MOD', reason: 'спам' });
    assert(m.roles.cache.has(S.NOVOICE) && !m.roles.cache.has(S.R1) && !m.roles.cache.has(S.R2), 'hard: roles taken ' + [...m.roles.cache.keys()]);
    assert(JSON.parse(b.row.savedRoles).includes(S.R1), 'saved');
    await P.lift(G, b.row, { by: 'MOD', announce: false });
    assert(!m.roles.cache.has(S.NOVOICE) && m.roles.cache.has(S.R1) && m.roles.cache.has(S.R2), 'given back ' + [...m.roles.cache.keys()]);
    const rows = await RolePunishment.count({ where: { guildId: 'G6', userId: 'U1', active: true } });
    assert(rows === 1, 'the media one still runs');
  });
  await test('/mod restrict lists the punish roles and gives the chosen one', async () => {
    const i0 = makeInteraction({ guild: G, subcommand: 'restrict', options: {}, user: makeUser('MOD') });
    i0.guildId = 'G6'; i0.guild = G; i0.options.getFocused = (full) => (full ? { name: 'kind', value: '' } : ''); i0.options.getSubcommand = () => 'restrict';
    let choices = null; i0.respond = async (c) => { choices = c; };
    if (cmd.autocomplete) await cmd.autocomplete(i0);
    assert(choices && choices.some((c) => c.value === 'pr_hard'), 'autocomplete: ' + JSON.stringify(choices));
    const t = mk('U2', [S.R1]);
    const mod = { id: 'MOD', permissions: { has: () => true }, roles: { highest: role('ModTop', 8), cache: new Map() } };
    const i = makeInteraction({ guild: G, subcommand: 'restrict', options: { user: t.user, kind: 'pr_hard', reason: 'x' }, user: makeUser('MOD'), member: mod });
    await cmd.execute(i);
    assert(t.roles.cache.has(S.NOVOICE) && !t.roles.cache.has(S.R1), 'given with strip: ' + JSON.stringify(i._replies));
  });
  await test('the ladder keeps a «punish role» step with its role and drops one without', async () => {
    const o = ladderForm(2);
    Object.assign(o, { ladder_0_action: 'punish_role', ladder_0_punishRoleId: 'pr_media', ladder_1_action: 'punish_role', ladder_1_punishRoleId: '' });
    await post('/moderation/modcfg', o, false);
    const c = await cfgNow();
    assert(c.ladder.length === 1 && c.ladder[0].action === 'punish_role' && c.ladder[0].punishRoleId === 'pr_media', JSON.stringify(c.ladder));
  });

  // ---- «Права под роль» ----
  await test('access: a system preset gives its rights; a manual change shows «изменено»', async () => {
    const A = require('../web/utils/access');
    assert(A.ROLE_PRESETS.map((p) => p[1]).join() === 'Администратор панели,Модератор,Комьюнити-менеджер,Экономист,Аналитик,Только просмотр', 'catalog');
    let r = await post('/access/save', { targetType: 'role', targetId: ROLES[2].id, presetId: 'moderator', usePreset: '1' }, false);
    let row = await PanelRoleAccess.findOne({ where: { guildId: 'G6', targetId: ROLES[2].id } });
    assert(row.presetId === 'moderator' && JSON.parse(row.scopes).length === 8, 'moderator: ' + row.scopes);
    // the entry's own form sends no presetId: the preset stays, the rights change
    r = await post('/access/save', { targetType: 'role', targetId: ROLES[2].id, scopes: ['overview.view', 'moderation.read'] }, false);
    await row.reload(); assert(r.status < 400 && row.presetId === 'moderator', 'preset kept');
    const html = await (await fetch(base + '/access')).text();
    assert(html.includes('На основе пресета «Модератор» (изменено)') && html.includes('Пресеты и роли') && html.includes('acc-matrix'), 'status shown');
  });
  await test('access: an own preset; the roles that follow it get its new rights; others keep theirs', async () => {
    let r = await json(await post('/presets', { scope: 'access_role', name: 'Хелпер', payload: JSON.stringify({ scopes: ['overview.view', 'tickets.manage', 'bogus'] }) }));
    assert(r.j.ok && r.j.preset.payload.scopes.join() === 'overview.view,tickets.manage', 'unknown rights dropped');
    const id = r.j.preset.id;
    await post('/access/save', { targetType: 'role', targetId: ROLES[1].id, presetId: 'custom:' + id, usePreset: '1', _sync: '1', syncWithPreset: 'on' }, false);
    await post('/access/save', { targetType: 'role', targetId: ROLES[0].id, presetId: 'custom:' + id, usePreset: '1', _sync: '1' }, false);
    const follow = await PanelRoleAccess.findOne({ where: { guildId: 'G6', targetId: ROLES[1].id } });
    const still = await PanelRoleAccess.findOne({ where: { guildId: 'G6', targetId: ROLES[0].id } });
    assert(follow.syncWithPreset && follow.presetId === 'custom:' + id && !still.syncWithPreset, 'sync flags');
    r = await json(await post(`/presets/${id}`, { payload: JSON.stringify({ scopes: ['overview.view', 'tickets.manage', 'logs.view'] }), sync: '1' }));
    assert(r.j.ok && r.j.synced === 1, 'synced: ' + JSON.stringify(r.j));
    await follow.reload(); await still.reload();
    assert(JSON.parse(follow.scopes).includes('logs.view') && !JSON.parse(still.scopes).includes('logs.view'), 'only the follower changed');
    // without «sync» nothing moves
    r = await json(await post(`/presets/${id}`, { payload: JSON.stringify({ scopes: ['overview.view'] }) }));
    await follow.reload(); assert(r.j.ok && !r.j.synced && JSON.parse(follow.scopes).includes('logs.view'), 'no sync asked');
    // deleting the preset unbinds its roles, their rights stay
    await post(`/presets/${id}/delete`, {});
    await follow.reload(); assert(follow.presetId === null && !follow.syncWithPreset && JSON.parse(follow.scopes).includes('logs.view'), 'unbound');
  });
  await test('access: a delegated manager cannot sync a preset onto rights he lacks', async () => {
    const r0 = await json(await post('/presets', { scope: 'access_role', name: 'Широкий', payload: JSON.stringify({ scopes: ['overview.view'] }) }));
    const id = r0.j.preset.id;
    await PanelRoleAccess.create({ guildId: 'G6', targetType: 'role', targetId: '300000000000000009', scopes: '["overview.view"]', presetId: 'custom:' + id, syncWithPreset: true });
    ACCESS = { full: false, scopes: new Set(['access.manage', 'overview.view']), reason: 'granted', member: { top: 9 } };
    const r = await json(await post(`/presets/${id}`, { payload: JSON.stringify({ scopes: ['overview.view', 'economy.manage'] }), sync: '1' }));
    ACCESS = { full: true, scopes: new Set(), reason: 'owner' };
    const row = await PanelRoleAccess.findOne({ where: { guildId: 'G6', targetId: '300000000000000009' } });
    assert(r.j.ok && r.j.synced === 0 && r.j.skipped === 1 && !JSON.parse(row.scopes).includes('economy.manage'), JSON.stringify(r.j));
  });

  // ---- the client pieces exist ----
  await test('client: CollectionView get/set for presets, the filterable table, the punishments page in one table', async () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    const cv = read('web/public/js/collection-mode.js');
    assert(/__cvGet = function/.test(cv) && /__cvSet = function/.test(cv) && /window\.darkCv = function/.test(cv) && /table\[data-ft\]/.test(cv), 'cv api');
    assert(/name === '__lists'/.test(['ui-select', 'ui-nav', 'ui-modal', 'ui-forms', 'ui-tables'].map((n) => require('fs').readFileSync(require('path').join(__dirname, '..', 'web', 'public', 'js', n + '.js'), 'utf8')).join('\n')), 'lists in the preset handler');
    const gp = read('web/public/js/guild-presets.js');
    assert(/\+ Создать пресет/.test(gp) && /Свой/.test(gp) && /Обновить из текущей формы/.test(gp), 'preset bar');
    const html = await (await fetch(base + '/moderation-punishments')).text();
    assert(html.includes('data-ft-kind="mute"') && html.includes('data-ft-search') && (html.match(/<table/g) || []).length === 1, 'one table');
  });

  srv.close();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.l}${r.ok ? '' : '\n   ' + r.e}`));
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
