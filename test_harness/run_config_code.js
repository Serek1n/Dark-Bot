// Settings as a file, version 2, and the language of a channel: the lists of the server in the file (custom commands,
// achievements, shop, level roles, panel rights), JSON and YAML both ways, IDs of the lists matched like the settings,
// the dry run (shows, writes nothing), loading merges by the natural key and deletes nothing, a list is loaded only with
// its panel right (panel rights only with full access), old files of version 1 still load; a channel's own language over
// the server's, a thread follows its channel, a person's own language for what only they see.
process.env.DATABASE_PATH = './data/test_config_code.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'c'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000031'; const CH = '800000000000000031'; const CH2 = '800000000000000032'; const ROLE = '600000000000000031';
const OLD_CH = '810000000000000031'; const OLD_ROLE = '610000000000000031';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const owner = { full: true, reason: 'owner' };
  const P = require('../web/utils/portability');
  const yaml = require('js-yaml');
  const { getOrCreateSettings } = require('../bot/modules/leveling');

  // a server with its lists
  await db.CustomCommand.create({ guildId: G, trigger: 'привет', response: 'Здравствуй', createdBy: 'A', kind: 'command', actionsJson: JSON.stringify([{ type: 'reply', channelId: CH }]) });
  await db.Achievement.create({ guildId: G, name: 'Первый шаг', description: 'Написать', condType: 'messages', condValue: 1, createdBy: 'A' });
  await db.ShopItem.create({ guildId: G, name: 'VIP', price: 500, type: 'role', roleId: ROLE });
  await db.LevelRole.create({ guildId: G, level: 5, roleId: ROLE });
  await db.PanelRoleAccess.create({ guildId: G, targetType: 'role', targetId: ROLE, scopes: JSON.stringify(['overview.view']), presetId: 'custom:9', syncWithPreset: true, updatedBy: 'A' });

  await test('export v2: the lists are in the file, JSON fields as objects; YAML reads back to the same file', async () => {
    const s = await getOrCreateSettings(G); s.channelLanguages = JSON.stringify({ [CH]: 'en' }); await s.save();
    const collections = await P.exportCollections(db, G, owner);
    const file = P.exportSettings(s, { access: owner, guild: { id: G, name: 'Old' }, channels: [{ id: CH, name: 'общий', type: 0 }], roles: [{ id: ROLE, name: 'VIP' }], collections });
    assert.strictEqual(file.format, 'dark-settings/2');
    assert.deepStrictEqual(file.collections.customCommands[0].actionsJson, [{ type: 'reply', channelId: CH }]);
    assert.strictEqual(file.collections.shopItems[0].roleId, ROLE);
    assert.deepStrictEqual(file.settings.channelLanguages, { [CH]: 'en' });
    const back = P.parseFile(yaml.dump(file, { lineWidth: 120, noRefs: true }));
    assert.deepStrictEqual(back, JSON.parse(JSON.stringify(file)));
    assert.throws(() => P.parseFile('просто: [текст'), /не файл настроек/);
    assert.throws(() => P.parseFile('x'.repeat(2 * 1024 * 1024 + 1)), /2 МБ/);
    assert.throws(() => P.parseFile(JSON.stringify({ value: 'я'.repeat(1024 * 1024) })), { status: 413 });
    // a YAML tag of code is not run, the file is refused
    assert.throws(() => P.parseFile('a: !!js/function "function(){}"'), /не файл настроек/);
  });

  // a file from another server: its channel and role, and their names
  const foreign = () => ({
    format: 'dark-settings/2', guild: { id: '1', name: 'Другой' },
    settings: { welcomeChannelId: OLD_CH, channelLanguages: { [OLD_CH]: 'en', '899999999999999999': 'ru' } },
    collections: {
      customCommands: [{ trigger: 'привет', response: 'Новый ответ', kind: 'command', actionsJson: [{ type: 'reply', channelId: OLD_CH }] }, { trigger: 'правила', response: 'Читай', kind: 'command' }, { response: 'без ключа' }],
      achievements: [{ name: 'Новая', condType: 'messages', condValue: 100 }],
      shopItems: [{ name: 'VIP', price: 900, type: 'role', roleId: OLD_ROLE }],
      levelRoles: [{ level: 10, track: 'general', roleId: OLD_ROLE, keep: true }],
      panelAccess: [{ targetType: 'role', targetId: OLD_ROLE, scopes: ['overview.view', 'tickets.manage'], presetId: 'custom:3', syncWithPreset: true }],
      unknownList: [{ a: 1 }]
    },
    names: { channels: { [OLD_CH]: { n: 'общий', t: 0 }, '899999999999999999': { n: 'нет-такого', t: 0 } }, roles: { [OLD_ROLE]: 'VIP' } }
  });
  const here = { access: owner, attributes: db.GuildSettings.rawAttributes, channels: [{ id: CH, name: 'общий', type: 0 }, { id: CH2, name: 'другой', type: 0 }], roles: [{ id: ROLE, name: 'VIP' }] };

  await test('an owner can transfer strict mode without changing any default module settings', async () => {
    const source = db.GuildSettings.build({ guildId: G, panelStrict: true });
    const file = P.exportSettings(source, here);
    const { values } = P.importSettings(file, here);
    assert.strictEqual(values.panelStrict, true);
    assert(require('../web/utils/portableFields').validate(values, source, here.channels, here.roles));
    for (const [k, v] of Object.entries(values)) assert.deepStrictEqual(v, source[k], k);
  });
  await test('import v2: IDs in the lists and in the keys of channel languages matched by name; items without a key and unknown lists left out', async () => {
    const r = P.importSettings(foreign(), here);
    assert.strictEqual(r.values.welcomeChannelId, CH);
    assert.deepStrictEqual(JSON.parse(r.values.channelLanguages), { [CH]: 'en' });
    assert.strictEqual(r.collections.customCommands.length, 2);
    assert.deepStrictEqual(JSON.parse(r.collections.customCommands[0].actionsJson), [{ type: 'reply', channelId: CH }]);
    assert.strictEqual(r.collections.shopItems[0].roleId, ROLE);
    assert.strictEqual(r.collections.levelRoles[0].roleId, ROLE);
    assert(r.collections.panelAccess[0].presetId === null && r.collections.panelAccess[0].syncWithPreset === false, 'a set of the old server dropped');
    assert(!('unknownList' in r.collections));
    assert(r.report.dropped.some((d) => d.name === 'нет-такого'));
  });

  await test('the plan: settings field by field, lists by added / changed / same; nothing written', async () => {
    const r = P.importSettings(foreign(), here);
    const lists = {};
    for (const c of P.COLLECTIONS) if (r.collections[c.key]) lists[c.key] = await db[c.model].findAll({ where: { guildId: G }, raw: true });
    const p = P.plan(r, await getOrCreateSettings(G), lists);
    assert(p.settings.some((x) => x.field === 'welcomeChannelId'));
    const cc = p.collections.find((c) => c.key === 'customCommands');
    assert(cc.added === 1 && cc.changed === 1 && cc.same === 0, JSON.stringify(cc));
    const shop = p.collections.find((c) => c.key === 'shopItems');
    assert(shop.changed === 1 && shop.added === 0, JSON.stringify(shop));
    assert.strictEqual((await db.CustomCommand.findOne({ where: { guildId: G, trigger: 'привет' } })).response, 'Здравствуй');
  });

  // ---- the panel route ----
  let access = { full: true, scopes: new Set() };
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: 'ADMIN' }; q.access = access; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => here.channels, getGuildRoles: async () => here.roles
  });
  const guild = { id: G, ownerId: 'ADMIN', members: { me: { permissions: { has: () => true }, roles: { highest: { position: 10 } } } },
    roles: { cache: new Map([[ROLE, { id: ROLE, position: 1, permissions: { bitfield: 0n } }]]) } };
  stub('botBridge.js', { getClient: () => ({ guilds: { cache: new Map([[G, guild]]) } }), settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(/^\/dashboard\/\d+\/settings\/import\/?$/, express.urlencoded({ extended: true, limit: '7mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/dashboard', require('../web/routes/dashboard/features'));
  app.use('/dashboard', require('../web/routes/dashboard/customCommands'));
  app.use('/dashboard', require('../web/routes/dashboard/customCode'));
  app.use((e, q, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: the file as JSON and as YAML', async () => {
    const j = await fetch(base + '/settings/export');
    assert(j.headers.get('content-disposition').includes('.json'));
    assert.strictEqual((await j.json()).format, 'dark-settings/2');
    const y = await fetch(base + '/settings/export?format=yaml');
    assert(y.headers.get('content-type').includes('yaml') && y.headers.get('content-disposition').includes('.yaml'));
    const f = yaml.load(await y.text());
    assert(f.format === 'dark-settings/2' && f.collections.achievements[0].name === 'Первый шаг');
  });
  await test('settings import reports the decoded file limit as HTTP 413', async () => {
    const file = JSON.stringify({ value: 'я'.repeat(1024 * 1024) });
    const response = await post('/settings/import', { json: file });
    assert.strictEqual(response.status, 413);
    assert.match(await response.text(), /Файл больше 2 МБ/);
  });

  await test('panel: a YAML file shows what would change and writes nothing; loading merges the chosen lists, deletes nothing', async () => {
    const text = yaml.dump(foreign());
    let r = await post('/settings/import', { json: text, mapDone: '1' });
    const html = await r.text();
    assert(r.status === 200 && html.includes('Что изменится') && html.includes('name="apply_customCommands"') && html.includes('name="confirm"'), html.slice(0, 300));
    assert.strictEqual((await db.CustomCommand.count({ where: { guildId: G } })), 1, 'the dry run writes nothing');
    r = await post('/settings/import', { json: text, mapDone: '1', confirm: '1', apply_customCommands: 'on', apply_shopItems: 'on', apply_achievements: 'on' });
    assert(r.status === 302 && r.headers.get('location').includes('importdone=1'), String(r.status));
    const cmds = await db.CustomCommand.findAll({ where: { guildId: G }, order: [['id', 'ASC']] });
    assert(cmds.length === 2 && cmds[0].response === 'Новый ответ' && cmds[0].createdBy === 'A' && cmds[1].createdBy === 'ADMIN', cmds.map((c) => c.response).join());
    const shop = await db.ShopItem.findAll({ where: { guildId: G } });
    assert(shop.length === 1 && shop[0].price === 900 && shop[0].roleId === ROLE);
    assert.strictEqual(await db.Achievement.count({ where: { guildId: G } }), 2, 'the old achievement kept');
    assert.strictEqual(await db.LevelRole.count({ where: { guildId: G } }), 1, 'level roles not chosen — not loaded');
    const s = await getOrCreateSettings(G);
    assert(s.welcomeChannelId === CH && JSON.parse(s.channelLanguages)[CH] === 'en');
  });

  await test('panel: a list needs its panel right; panel rights only with full access', async () => {
    access = { full: false, scopes: new Set(['settings.core', 'leveling.manage']) };
    const text = JSON.stringify(foreign());
    let r = await post('/settings/import', { json: text, mapDone: '1' });
    const html = await r.text();
    assert(/name="apply_shopItems"[^>]*disabled/.test(html) && /name="apply_panelAccess"[^>]*disabled/.test(html) && !/name="apply_levelRoles"[^>]*disabled/.test(html), 'disabled by right');
    r = await post('/settings/import', { json: text, mapDone: '1', confirm: '1', apply_levelRoles: 'on', apply_panelAccess: 'on', apply_shopItems: 'on' });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(await db.LevelRole.count({ where: { guildId: G } }), 2, 'level roles loaded');
    const acc = await db.PanelRoleAccess.findOne({ where: { guildId: G, targetId: ROLE } });
    assert.deepStrictEqual(JSON.parse(acc.scopes), ['overview.view'], 'panel rights untouched without full access');
    access = { full: true, scopes: new Set() };
    r = await post('/settings/import', { json: text, mapDone: '1', confirm: '1', apply_panelAccess: 'on' });
    await acc.reload();
    assert(JSON.parse(acc.scopes).includes('tickets.manage') && acc.updatedBy === 'ADMIN' && acc.presetId === null);
  });

  await test('importing achievements with currency requires economy access', async () => {
    access = { full: false, scopes: new Set(['settings.core', 'leveling.manage']) };
    const file = { format: 'dark-settings/2', settings: {}, names: { roles: {}, channels: {} },
      collections: { achievements: [{ name: 'Премия', condType: 'manual', rewardCoins: 50 }] } };
    try {
      const r = await post('/settings/import', { json: JSON.stringify(file), mapDone: '1', confirm: '1', apply_achievements: 'on' });
      assert.strictEqual(r.status, 403);
      assert(!(await db.Achievement.findOne({ where: { guildId: G, name: 'Премия' } })));
    } finally { access = owner; }
  });
  await test('panel: an old file of version 1 still loads', async () => {
    const r = await post('/settings/import', { json: JSON.stringify({ format: 'dark-settings/1', settings: { welcomeMessage: 'Старый файл' }, names: { channels: {}, roles: {} } }), confirm: '1' });
    assert(r.status === 302 && r.headers.get('location').includes('importdone=1'));
    assert.strictEqual((await getOrCreateSettings(G)).welcomeMessage, 'Старый файл');
  });
  await test('role guard checks both branches, edits, toggles, settings and selected lists after remapping', async () => {
    access = { full: false, scopes: new Set(['settings.core', 'leveling.manage', 'shop.manage']) };
    const { PermissionFlagsBits: P } = require('discord.js');
    const delegate = { id: 'ADMIN', roles: { highest: { position: 4 } }, permissions: { has: () => false } };
    guild.ownerId = 'OWNER';
    guild.members.fetch = async () => delegate;
    const role = guild.roles.cache.get(ROLE);
    const command = { kind: 'command', trigger: 'role', act_reply: 'on', response: 'OK' };
    const save = async (data) => (await post('/custom-commands', { ...command, ...data })).headers.get('location');
    assert.match(await save({ act_giveRole: ROLE }), /saved/);
    const row = await db.CustomCommand.findOne({ where: { guildId: G, trigger: 'role' } });
    assert.strictEqual(row.updatedBy, delegate.id);
    role.position = 5;
    assert.match(await save({ act_takeRole: ROLE }), /rolenotallowed/);
    role.position = 1;
    role.permissions.bitfield = P.ModerateMembers;
    for (const field of ['act_giveRole', 'act_takeRole', 'else_giveRole', 'else_takeRole']) {
      assert.match(await save({ [field]: ROLE }), /rolenotallowed/, field);
    }
    await row.update({ enabled: false });
    assert.match((await post('/custom-commands/toggle/' + row.id, {})).headers.get('location'), /rolenotallowed/);
    assert(!(await row.reload()).enabled);
    const load = async (file, key) => (await post('/settings/import', { json: JSON.stringify(file), mapDone: '1', confirm: '1', ['apply_' + key]: 'on' })).headers.get('location');
    for (const [key, item] of [
      ['customCommands', { trigger: 'role', actionsJson: { else: { takeRole: OLD_ROLE } } }],
      ['customCommands', { trigger: 'role', response: 'keeps the existing role' }],
      ['levelRoles', { level: 20, track: 'general', roleId: OLD_ROLE }],
      ['shopItems', { name: 'VIP', price: 100 }], ['achievements', { name: 'Новая', rewardRoleId: OLD_ROLE }]
    ]) {
      const file = foreign(); file.settings = { prefix: '~' }; file.collections = { [key]: [item] };
      assert.match(await load(file, key), /rolenotallowed/, key);
      assert.notStrictEqual((await db.GuildSettings.findByPk(G)).prefix, '~');
    }
    for (const settings of [{ autoRoleId: OLD_ROLE }, { onboardConfig: JSON.stringify({ passRoleId: ROLE }) }]) {
      assert.match(await load({ ...foreign(), settings }), /rolenotallowed/);
    }
    for (const settings of [{ xpPerMessageMin: 9999 }, { automodSpamMessages: 1 }, { automodAction: 'typo' }, { channelLanguages: { [CH]: 'de' } }]) {
      assert.match(await load({ ...foreign(), settings }), /invalid/);
    }
    const script = await db.GuildScript.create({ guildId: G, name: 'Тест', enabled: false, code: 'reply("ok")' });
    const toggle = () => post('/custom-code/toggle/' + script.id, {});
    assert.match((await toggle()).headers.get('location'), /invalid/);
    assert(!(await script.reload()).enabled);
    await script.update({ updatedBy: 'original' });
    await toggle();
    assert((await script.reload()).enabled);
    assert.strictEqual(script.updatedBy, 'original');
    const partial = { ...foreign(), settings: {}, collections: { scripts: [{ name: script.name, enabled: false }] } };
    assert.match(await load(partial, 'scripts'), /importdone/);
    assert.strictEqual((await script.reload()).updatedBy, 'original');
    assert(!script.enabled);
    guild.ownerId = 'ADMIN';
    assert.match(await save({ act_giveRole: ROLE }), /saved/);
    role.permissions.bitfield = P.Administrator;
    assert.match(await save({ act_giveRole: ROLE }), /rolenotallowed/);
  });
  server.close();

  // ---- the language of a channel ----
  const i18n = require('../i18n');
  const di = require('../i18n/discord');
  await test('channel language: over the server, a thread follows its channel, cleared when removed', async () => {
    const G2 = '777000000000000032'; const A = '800000000000000041'; const B = '800000000000000042'; const T = '800000000000000043';
    i18n.setGuildLang(G2, 'ru');
    i18n.setChannelLangs(G2, { [A]: 'en', bad: 'en', [B]: 'de' });
    assert.strictEqual(i18n.langOf(G2), 'ru');
    assert.strictEqual(i18n.langOf(G2, A), 'en');
    assert.strictEqual(i18n.langOf(G2, B), 'ru', 'an unknown language ignored');
    assert.strictEqual(i18n.langOf(G2, T, A), 'en', 'a thread in the channel');
    i18n.setChannelLangs(G2, '{}');
    assert.strictEqual(i18n.langOf(G2, A), 'ru');
  });
  await test('channel language: a public answer by the channel; a hidden one by the person first', async () => {
    const G3 = '777000000000000033'; const A = '800000000000000051';
    i18n.setGuildLang(G3, 'ru'); i18n.setChannelLangs(G3, { [A]: 'en' });
    i18n.setUserLang('U-ru', 'ru');
    const mk = (uid) => ({ guildId: G3, channelId: A, user: { id: uid }, get channel() { throw new Error('no cache'); } });
    const it = mk('U-ru');
    assert.strictEqual(di.byInteraction(it, [{ content: 'x' }], 'reply'), 'en');
    assert.strictEqual(di.byInteraction(it, [{ content: 'x', ephemeral: true }], 'reply'), 'ru');
    assert.strictEqual(di.byInteraction(mk('U-none'), [{ content: 'x', ephemeral: true }], 'reply'), 'en');
    assert.strictEqual(di.byGuild({ guildId: G3, channelId: A }), 'en');
    // saving the settings row keeps the map in step
    const s = await getOrCreateSettings(G3); s.channelLanguages = JSON.stringify({ [A]: 'ru' }); await s.save();
    assert.strictEqual(i18n.langOf(G3, A), 'ru');
  });

  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
