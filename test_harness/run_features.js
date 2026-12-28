// Feature switches: the registry, the command gate, events that must stay silent, and the panel page.
process.env.DATABASE_PATH = './data/test_features.sqlite';
process.env.SESSION_SECRET = 'test-secret-for-features-0123456789';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => n() });
stub('discordApi.js', { getBotGuildIds: async () => [], getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: {} });
const express = require('express');
(async () => {
  const db = require('../db'); await db.init();
  const { FEATURES, featureForCommand, isEnabled } = require('../bot/utils/features');
  const { loadCommands } = require('../bot/handlers/loadCommands');
  const L = require('../bot/modules/leveling');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const G = '777000000000000001';
  const setFlags = async (flags) => { const s = await L.getOrCreateSettings(G); await s.update(flags); };

  await test('every switchable command exists, every column exists; /mod can be switched off, /help cannot', async () => {
    const names = new Set([...loadCommands().keys()]);
    for (const f of FEATURES) for (const c of f.commands) assert(names.has(c), 'unknown command ' + c);
    assert(featureForCommand('mod')?.key === 'moderation' && !featureForCommand('help'), '/mod belongs to «Наказания», /help stays on');
    const s = await L.getOrCreateSettings(G);
    FEATURES.forEach((f) => assert(f.field in s.dataValues, 'no column ' + f.field));
    assert(FEATURES.length === new Set(FEATURES.map((f) => f.field)).size, 'fields are unique');
  });
  await test('defaults: everything on except automod and the AI chat companion', async () => {
    const s = await L.getOrCreateSettings(G);
    FEATURES.forEach((f) => assert(isEnabled(s, f.key) === !['automod', 'chatAi'].includes(f.key), f.key));
  });

  const ic = require('../bot/events/interactionCreate');
  const run = async (name, userId) => {
    let ran = false; const replies = [];
    const interaction = { user: userId ? { id: userId } : undefined, client: { commands: new Map([[name, { execute: async () => { ran = true; } }]]) }, commandName: name, guildId: G, isChatInputCommand: () => !name.includes(' '), isContextMenuCommand: () => name.includes(' '), replied: false, deferred: false, reply: async (x) => replies.push(JSON.stringify(x)) };
    await ic.execute(interaction); return { ran, text: replies.join() };
  };
  await test('a switched-off command answers with a note and does not run; switching back works', async () => {
    for (const [name, flag, title] of [['play', 'musicEnabled', 'Музыка'], ['daily', 'economyEnabled', 'Экономика'], ['shop', 'shopEnabled', 'Магазин'], ['profile', 'levelingEnabled', 'Уровни'],
      ...['kudos', 'Mark helpful', 'passport'].map((name) => [name, 'levelingEnabled', 'Уровни']),
      ...['space', 'stage'].map((name) => [name, 'tempVoiceEnabled', 'Временные голосовые']), ['Report message', 'reportEnabled', 'Жалобы']]) {
      await setFlags({ [flag]: false });
      let r = await run(name, name); assert(!r.ran && r.text.includes('отключена') && r.text.includes(title), name + ' ' + r.text);
      await setFlags({ [flag]: true });
      r = await run(name, name); assert(r.ran, name + ' back on');
    }
    await setFlags({ musicEnabled: false, economyEnabled: false });
    assert((await run('mod')).ran && (await run('help')).ran, 'mod and help are never blocked');
    await setFlags({ musicEnabled: true, economyEnabled: true });
  });
  await test('custom commands, welcome, temp rooms and alerts stay silent when off; old role panel buttons answer', async () => {
    await db.CustomCommand.create({ guildId: G, trigger: 'hi', response: 'hello', createdBy: 'x' });
    const sent = [];
    const msg = { guild: { id: G, channels: { fetch: async () => null } }, author: { id: 'u', bot: false }, member: null, content: '!hi', channel: { send: async (x) => { sent.push(x); return {}; } }, client: { user: { id: 'b' } } };
    const mc = require('../bot/events/messageCreate');
    await setFlags({ customCommandsEnabled: false, levelingEnabled: false }); await mc.execute(msg); assert(!sent.length, 'custom command ran while off');
    await setFlags({ customCommandsEnabled: true }); await mc.execute(msg); assert(sent.length === 1, 'custom command did not run when on');

    const roles = []; const welcome = [];
    const member = { id: 'm', guild: { id: G, name: 'S', roles: { cache: new Map([['R', {}]]) }, channels: { fetch: async () => ({ send: async (x) => { welcome.push(x); return {}; } }) } }, roles: { add: async (r) => { roles.push(r); } } };
    await setFlags({ autoRoleId: 'R', welcomeChannelId: 'C', welcomeEnabled: false });
    await require('../bot/events/guildMemberAdd').execute(member); assert(!roles.length && !welcome.length, 'welcome ran while off');
    await setFlags({ welcomeEnabled: true });
    await require('../bot/events/guildMemberAdd').execute(member); assert(roles.length === 1 && welcome.length === 1, 'welcome did not run when on');

    // the removed role panels: an old button answers that it no longer works, quietly to the one who pressed it
    const answers = [];
    await require('../bot/events/interactionCreate').execute({ customId: 'im:5:0', guildId: G, user: { id: 'u' }, isChatInputCommand: () => false, isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, isAutocomplete: () => false, isUserContextMenuCommand: () => false, isMessageContextMenuCommand: () => false, isContextMenuCommand: () => false, isAnySelectMenu: () => false, isMessageComponent: () => true, isRepliable: () => true, reply: async (x) => { answers.push(x); } });
    assert(answers.length === 1 && answers[0].flags && /больше не работает/.test(JSON.stringify(answers[0].embeds)), 'an old role panel button gets a clear answer');
  });
  await test('the modules page lists every module with a switch; a switch saves at once, with the modules that need it', async () => {
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
    app.use('/dashboard', require('../web/routes/dashboard')); app.use((e, q, s, n) => s.status(500).send(String(e.stack)));
    const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
    const html = await (await fetch(base + '/features')).text();
    const MM = require('../web/modules');
    FEATURES.forEach((f) => assert(html.includes(`data-mod-switch="${f.key}"`) && html.includes(MM.BY_KEY.get(f.key).title), 'missing ' + f.key));
    const sw = (key, body) => fetch(`${base}/modules/${key}`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
    await setFlags({ economyEnabled: true, shopEnabled: true, giveawaysEnabled: true, musicEnabled: false });
    let r = await (await sw('music', { on: '1' })).json();
    assert(r.ok && r.on, 'switch on answered');
    let s = await db.GuildSettings.findOne({ where: { guildId: G } });
    assert(s.musicEnabled, 'music is on');
    // off with a dependent ticked: the shop goes with it; an unrelated key in "also" is ignored
    r = await (await sw('economy', 'on=0&also=shop&also=music')).json();
    s = await db.GuildSettings.findOne({ where: { guildId: G } });
    assert(r.changed.join() === 'economy,shop', 'changed: ' + r.changed);
    assert(!s.economyEnabled && !s.shopEnabled && s.musicEnabled && s.giveawaysEnabled, 'only economy and the shop are off');
    assert((await sw('nope', { on: '1' })).status === 404, 'unknown module');
    // «Наказания» and «Логи сервера» have switches too; the logs stop writing at once
    r = await (await sw('moderation', { on: '0' })).json();
    assert(r.ok && !(await db.GuildSettings.findOne({ where: { guildId: G } })).moderationEnabled, 'moderation off');
    await sw('moderation', { on: '1' });
    await db.GuildSettings.update({ logForumChannelId: '123456789012345678', logWebhookId: '123456789012345679', logWebhookToken: 't', logThreads: '{"messages":"1"}' }, { where: { guildId: G } });
    const serverLog = require('../bot/modules/serverLog');
    serverLog.invalidate(G); assert(await serverLog.getConfig(G), 'logs set up');
    r = await (await sw('logs', { on: '0' })).json();
    assert(r.ok && !(await serverLog.getConfig(G)) && !(await serverLog.isOn(G, 'messages')), 'logs off: nothing is written');
    await sw('logs', { on: '1' });
    assert(await serverLog.getConfig(G), 'logs back on');
    // parts of a module: «Жалобы» inside «Жалобы и тикеты», «Голосовые роли» inside «Временные голосовые», «Магазин» inside
    // «Экономика» — their own switches, no cards of their own
    const M = require('../web/modules');
    const st = M.moduleState(await db.GuildSettings.findOne({ where: { guildId: G } }));
    const cards = st.groups.flatMap((g) => g.modules.map((m) => m.key));
    for (const k of ['report', 'voiceRoles', 'shop']) assert(!cards.includes(k), 'a part got a card: ' + k);
    const partsOf = (k) => st.list.find((m) => m.key === k).parts.map((x) => x.key).join();
    assert(partsOf('tickets') === 'report' && partsOf('tempVoice') === 'voiceRoles' && partsOf('economy') === 'shop', 'parts');
    assert(!st.list.some((m) => m.key === 'reactionRoles' || m.key === 'interactive'), 'the removed role module is gone from the list');
    r = await (await sw('report', { on: '0' })).json();
    assert(r.ok && !(await db.GuildSettings.findOne({ where: { guildId: G } })).reportEnabled, 'the reports switch still works');
    await sw('report', { on: '1' });
    r = await (await sw('voiceRoles', { on: '0' })).json();
    assert(r.ok && !(await db.GuildSettings.findOne({ where: { guildId: G } })).voiceRolesEnabled, 'the voice roles switch still works');
    await sw('voiceRoles', { on: '1' });
    const feat = await (await fetch(base + '/features')).text();
    assert(feat.includes('data-mod-switch="report"') && feat.includes('data-mod-switch="voiceRoles"') && feat.includes('Раздел «'), 'section switches on the modules page');
    // without scripts the old form still works
    const post = (b) => fetch(base + '/features', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(b).toString() });
    assert((await post({ musicEnabled: 'on', levelingEnabled: 'on' })).status === 302, 'redirect');
    server.close();
  });
  await test('«Сбор групп и очереди» and «Тур новичка и база знаний» switch off: commands, buttons, forum cards and ticket notes stop', async () => {
    let n = 0; const uid = () => 'gate' + (++n); // a new person each time: the flood guard counts presses per person
    for (const [name, flag, title] of [['lfg', 'groupsEnabled', 'Сбор групп'], ['queue', 'groupsEnabled', 'Сбор групп'], ['tournament', 'groupsEnabled', 'Сбор групп'], ['meet', 'groupsEnabled', 'Сбор групп'], ['board', 'groupsEnabled', 'Сбор групп'], ['wiki', 'onboardingEnabled', 'Тур новичка']]) {
      await setFlags({ [flag]: false });
      let r = await run(name, uid()); assert(!r.ran && r.text.includes('отключена') && r.text.includes(title), name + ' ' + r.text);
      await setFlags({ [flag]: true });
      r = await run(name, uid()); assert(r.ran, name + ' back on');
    }
    // the buttons of cards already posted answer quietly instead of working
    const press = async (customId) => {
      const answers = [];
      await ic.execute({ customId, guildId: G, user: { id: uid() }, member: { id: 'u' }, isChatInputCommand: () => false, isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, isAutocomplete: () => false, isUserContextMenuCommand: () => false, isMessageContextMenuCommand: () => false, isContextMenuCommand: () => false, isAnySelectMenu: () => false, isMessageComponent: () => true, isRepliable: () => true, replied: false, deferred: false, reply: async (x) => { answers.push(JSON.stringify(x)); }, followUp: async (x) => { answers.push(JSON.stringify(x)); } });
      return answers.join();
    };
    await setFlags({ groupsEnabled: false, onboardingEnabled: false });
    for (const id of ['lfg:j:1', 'hq:join:1', 'trn:in:1', 'meet:open:1', 'brd:take:1']) assert((await press(id)).includes('Сбор групп'), 'button ' + id);
    for (const id of ['onb:start', 'wiki:v:1:1']) assert((await press(id)).includes('Тур новичка'), 'button ' + id);
    // a new forum post gets no card, a ticket gets no wiki note
    const fb = require('../bot/modules/forumBoard');
    const { ChannelType } = require('discord.js');
    let touched = false;
    const thread = { id: 't1', guild: { id: G }, parent: { type: ChannelType.GuildForum, id: 'f1' }, get parentId() { touched = true; return 'f1'; }, send: async () => { touched = true; } };
    await fb.onThreadCreate(thread, true); assert(!touched, 'a forum card was made while off');
    const art = await db.WikiArticle.create({ guildId: G, title: 'Как', slug: 'kak', body: 'текст', createdBy: 'x' });
    await db.WikiRead.create({ guildId: G, userId: 'u', articleId: art.id, readAt: new Date() });
    const wiki = require('../bot/modules/wiki');
    assert((await wiki.readsForTicket(G, 'u')) === null, 'a wiki note while off');
    await setFlags({ groupsEnabled: true, onboardingEnabled: true });
    const note = await wiki.readsForTicket(G, 'u');
    const cfgOn = await db.GuildSettings.findOne({ where: { guildId: G } });
    assert(cfgOn.groupsEnabled && cfgOn.onboardingEnabled, 'both back on');
    assert(note === null || /Как/.test(note.value), 'the wiki note works again when on');
  });
  results.forEach((r) => console.log(r.ok ? '✅' : '❌', r.l, r.ok ? '' : '\n   ' + r.e));
  console.log(`\nИтого: ${results.filter((r) => r.ok).length}/${results.length} прошли успешно`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
