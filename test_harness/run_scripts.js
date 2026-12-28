// «Свои команды» → «Код»: the server's own JavaScript in a sandbox (bot/modules/scripts.js + scriptWorker.js).
process.env.DATABASE_PATH = './data/test_scripts.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'b'.repeat(40);
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const G = '777000000000000101';
const BOT_ROLE_POS = 10;

function perms(list = []) { return { toArray: () => list, has: (p) => list.includes('Administrator') || list.includes(p) || typeof p === 'bigint' }; }
function makeGuild() {
  const roles = new Map();
  const addRole = (id, pos, list = [], extra = {}) => roles.set(id, { id, position: pos, managed: false, permissions: perms(list), ...extra });
  addRole('111111111111111111', 2); // a plain role
  addRole('222222222222222222', 20); // above the bot
  addRole('333333333333333333', 3, ['BanMembers']); // dangerous
  addRole('444444444444444444', 3, [], { managed: true });
  const sent = [];
  const channel = { id: '555555555555555555', name: 'общий', guildId: G, isTextBased: () => true, isThread: () => false, permissionsFor: () => perms(['SendMessages', 'ManageWebhooks']), send: async (p) => { sent.push({ ch: 'main', p }); return { id: 'm1' }; }, fetchWebhooks: async () => new Map(), createWebhook: async () => ({ owner: { id: 'BOT' }, name: 'Dark · код', send: async (p) => { sent.push({ ch: 'hook', p }); return {}; } }), client: { user: { id: 'BOT' } } };
  const other = { ...channel, id: '666666666666666666', name: 'другой', send: async (p) => { sent.push({ ch: 'other', p }); return {}; } };
  const foreign = { ...channel, id: '888888888888888888', guildId: '999', send: async () => { throw new Error('must not send'); } };
  const guild = { id: G, name: 'Тест', memberCount: 5, ownerId: 'OWN', roles: { cache: roles }, channels: { cache: new Map([[channel.id, channel], [other.id, other]]), fetch: async (id) => (id === foreign.id ? foreign : null) } };
  channel.guild = guild; other.guild = guild;
  guild.members = { me: { permissions: perms(['ManageRoles']), roles: { highest: { position: BOT_ROLE_POS } } }, cache: new Map(), fetch: async () => null };
  return { guild, channel, sent };
}
function makeMember(guild, id = '123456789012345678') {
  const roles = new Set();
  const user = { id, username: 'tester', bot: false, createdTimestamp: 1, displayAvatarURL: () => null, send: async (p) => { member._dms.push(p); } };
  const member = { id, user, guild, displayName: 'Тестер', joinedTimestamp: 2, permissions: perms([]), _dms: [], roles: { cache: new Map(), add: async (r) => roles.add(r.id), remove: async (r) => roles.delete(r.id) }, _roles: roles };
  guild.members.cache.set(id, member);
  return member;
}
function makeMessage(guild, channel, member, content) {
  const m = { id: 'msg' + Math.random(), guild, channel, member, author: member.user, content, mentions: { users: new Map(), roles: new Map(), channels: new Map() }, attachments: new Map(), deletable: true, _replies: [], _reacts: [], reply: async (p) => { m._replies.push(p); return {}; }, react: async (e) => { m._reacts.push(e); }, delete: async () => { m._deleted = true; } };
  return m;
}

(async () => {
  const db = require('../db'); await db.init();
  const scripts = require('../bot/modules/scripts');
  const settings = { customCommandsEnabled: true, prefix: '!' };
  const { guild, channel, sent } = makeGuild();
  const member = makeMember(guild);
  member.roles.highest = { position: 5 };

  await test('sandbox: no Node, no network, no timers; loops and memory are stopped', async () => {
    const r = await scripts.dryRun(G, 'reply(typeof require + typeof process + typeof fetch + typeof setTimeout)', {});
    assert(r.ok, r.error); assert.strictEqual(r.effects[0].message.content, 'undefinedundefinedundefinedundefined');
    const loop = await scripts.dryRun(G, 'while (true) {}', {});
    assert(!loop.ok && /долго/.test(loop.error), loop.error);
    const mem = await scripts.dryRun(G, 'let a = []; while (true) a.push("x".repeat(100000));', {});
    assert(!mem.ok, 'memory blow-up is stopped');
    const deep = await scripts.dryRun(G, 'function f() { return f() + 1 } f()', {});
    assert(!deep.ok, 'deep recursion is stopped');
    const err = await scripts.dryRun(G, 'let x = 1;\nthrow new Error("boom")', {});
    assert(/boom/.test(err.error) && /строка 2/.test(err.error), err.error);
    assert.strictEqual(await scripts.syntaxError('reply("ok")'), null);
    assert(await scripts.syntaxError('reply("ok"'), 'a syntax error is found before saving');
    assert.strictEqual(await scripts.syntaxError('while(true){}'), null, 'the check does not run the code');
  });

  await test('a command: the code answers with the name, counts with the store, reacts', async () => {
    await db.GuildScript.create({ guildId: G, updatedBy: member.id, name: 'Счётчик', trigger: 'command', key: '!счёт, count', code: 'const n = store.add("n:" + event.user.id, 1);\nreply(`${event.user.displayName}, раз ${n}, аргументы: ${event.args.join(" ")}`);\nreact("👍");' });
    const m = makeMessage(guild, channel, member, '!COUNT a b');
    assert.strictEqual(await scripts.onMessage(m, settings), 1);
    assert.strictEqual(m._replies[0].content, 'Тестер, раз 1, аргументы: a b');
    assert.deepStrictEqual(m._replies[0].allowedMentions, { parse: ['users'], repliedUser: false });
    assert.deepStrictEqual(m._reacts, ['👍']);
    scripts._test.reset();
    const m2 = makeMessage(guild, channel, member, '!счёт');
    await scripts.onMessage(m2, settings);
    assert(/раз 2/.test(m2._replies[0].content), 'the store keeps the value in the database');
    assert.strictEqual(await scripts.onMessage(makeMessage(guild, channel, member, '!счёт'), settings), 0, 'cooldown per person');
    assert.strictEqual(await scripts.onMessage(makeMessage(guild, channel, member, '!другое'), settings), 0);
    assert.strictEqual(await scripts.onMessage(makeMessage(guild, channel, member, '!счёт'), { customCommandsEnabled: false }), 0, 'off with custom commands');
  });

  await test('roles: only safe roles below the bot; messages only to this server', async () => {
    scripts._test.reset();
    const script = { id: 99, updatedBy: member.id, name: 'Роли', personaName: null };
    const ctx = { guild, member, user: member.user, channel, script };
    const r = await scripts._test.applyEffects([
      { type: 'addRole', roleId: '111111111111111111' }, { type: 'addRole', roleId: '222222222222222222' },
      { type: 'addRole', roleId: '333333333333333333' }, { type: 'addRole', roleId: '444444444444444444' }, { type: 'addRole', roleId: G },
      { type: 'send', channelId: '888888888888888888', message: 'x' }, { type: 'send', channelId: '666666666666666666', message: { content: '@everyone hi', embeds: [{ title: 'T', color: '#ff0000' }] } },
      { type: 'dm', message: 'лично' }, { type: 'evil' }
    ], ctx);
    assert.deepStrictEqual(r.done, ['addRole', 'send', 'dm']);
    assert(member._roles.has('111111111111111111') && member._roles.size === 1);
    assert.deepStrictEqual(r.errors.map((e) => e.code), ['role', 'role', 'role', 'role', 'no_channel', 'unknown']);
    const out = sent.find((s) => s.ch === 'other').p;
    assert.deepStrictEqual(out.allowedMentions, { parse: ['users'], repliedUser: false }); assert.strictEqual(out.embeds[0].color, 0xff0000);
    assert.strictEqual(member._dms.length, 1);
    const many = await scripts._test.applyEffects([1, 2, 3, 4].map(() => ({ type: 'send', channelId: channel.id, message: 'a' })), ctx);
    assert.strictEqual(many.done.length, 3); assert.strictEqual(many.errors[0].code, 'too_many');
  });

  await test('persona: answers go through a webhook with the script name; buttons run the script again', async () => {
    scripts._test.reset(); sent.length = 0;
    const s = await db.GuildScript.create({ guildId: G, updatedBy: member.id, name: 'Кнопки', trigger: 'command', key: 'menu', personaName: 'Помощник', code: 'if (event.type === "button") { reply({ content: "нажато " + event.button.id, ephemeral: event.button.id === "yes" }); reply("продолжение"); }\nelse reply({ content: "меню", buttons: [{ label: "Да", id: "yes", style: "success" }, { label: "Сайт", url: "https://example.com" }] });' });
    const m = makeMessage(guild, channel, member, '!menu');
    await scripts.onMessage(m, settings);
    const hook = sent.find((x) => x.ch === 'hook');
    assert(hook && hook.p.username === 'Помощник', JSON.stringify(sent));
    const row = hook.p.components[0].toJSON();
    assert.strictEqual(row.components[0].custom_id, `scr:${s.id}:yes`); assert.strictEqual(row.components[1].url, 'https://example.com/');
    const replies = [];
    const i = { isButton: () => true, customId: `scr:${s.id}:yes`, guildId: G, guild, member, user: member.user, channel, message: { id: 'm1' }, reply: async (p) => { replies.push(p); i.replied = true; }, followUp: async (p) => { replies.push(p); }, deferUpdate: async () => { i.deferred = true; } };
    const lv = require('../bot/modules/leveling'); const st = await lv.getOrCreateSettings(G); st.customCommandsEnabled = true; await st.save();
    assert(scripts.isScriptButton(i));
    await scripts.handleButton(i);
    const { MessageFlags } = require('discord.js');
    assert.deepStrictEqual(replies.map((p) => [p.content, p.flags]), [['нажато yes', MessageFlags.Ephemeral], ['продолжение', MessageFlags.Ephemeral]]);
    assert.strictEqual(sent.length, 1, 'private answers never go through a channel webhook');
    scripts._test.reset();
    Object.assign(i, { customId: `scr:${s.id}:public`, replied: false, deferred: false });
    await scripts.handleButton(i);
    assert.strictEqual(i.deferred, true, 'public persona answers acknowledge the interaction');
    assert.deepStrictEqual(sent.slice(1).map(({ ch, p }) => [ch, p.username, p.content]), [
      ['hook', 'Помощник', 'нажато public'], ['hook', 'Помощник', 'продолжение']
    ]);
    scripts._test.reset();
    Object.assign(i, { replied: false, deferred: false, message: { id: 'm2', flags: { has: (flag) => flag === MessageFlags.Ephemeral } } });
    await scripts.handleButton(i);
    assert.deepStrictEqual(replies.slice(2).map((p) => p.flags), [MessageFlags.Ephemeral, MessageFlags.Ephemeral]);
    assert.strictEqual(sent.length, 3, 'a private button cannot direct a reply through a public webhook');
  });

  await test('limits: store size, runs per minute, join and timer triggers, counters', async () => {
    scripts._test.reset();
    const errs = await scripts.applyStore(G, { big: { v: 'x'.repeat(scripts.LIMITS.VALUE_BYTES + 10) } });
    assert.strictEqual(errs[0].code, 'too_big');
    sent.length = 0;
    await db.GuildScript.create({ guildId: G, updatedBy: member.id, name: 'Привет', trigger: 'join', channelId: channel.id, code: 'reply("Привет, <@" + event.user.id + ">!")' });
    assert.strictEqual(await scripts.onJoin(member, settings), 1);
    assert(sent.some((x) => /Привет, <@123456789012345678>/.test(x.p.content)));
    const t = await db.GuildScript.create({ guildId: G, updatedBy: member.id, name: 'Часы', trigger: 'timer', key: '5', channelId: channel.id, code: 'reply("тик")' });
    assert.strictEqual(scripts.normalize(t).every, 60, 'less than 10 minutes is not allowed');
    const client = { guilds: { cache: new Map([[G, guild]]) } };
    assert.deepStrictEqual(await Promise.all([scripts.runTimers(client), scripts.runTimers(client)]), [1, 0]);
    assert.strictEqual(await scripts.runTimers(client), 0, 'not again before the interval');
    await scripts._test.flush();
    const row = await db.GuildScript.findOne({ where: { name: 'Привет' } });
    assert.strictEqual(row.runs, 1);
    await db.GuildScript.create({ guildId: G, updatedBy: member.id, name: 'Сломан', trigger: 'message', code: 'nope()' });
    scripts._test.reset();
    await scripts.onMessage(makeMessage(guild, channel, member, 'обычное сообщение'), settings);
    await scripts._test.flush();
    const bad = await db.GuildScript.findOne({ where: { name: 'Сломан' } });
    assert(bad.fails === 1 && /nope/.test(bad.lastError), bad.lastError);
    let n = 0;
    for (let k = 0; k < scripts.LIMITS.RUNS_PER_MIN + 5; k++) n += (await scripts.run(scripts.normalize(bad), { guild }, {})).skipped ? 1 : 0;
    assert(n >= 5, 'over the runs a minute');
  });

  await test('sending to a thread checks the bot thread permission before calling Discord', async () => {
    const { ChannelType, PermissionsBitField } = require('discord.js');
    let canSendInThread = false;
    let messages = 0;
    const thread = { ...channel, type: ChannelType.PublicThread, isThread: () => true,
      permissionsFor: (viewer) => new PermissionsBitField(
        viewer === guild.members.me && !canSendInThread ? ['ViewChannel', 'SendMessages'] : ['ViewChannel', 'SendMessagesInThreads']
      ),
      send: async () => { messages++; }
    };
    const context = { guild, author: member, channel: thread, script: { id: 'test-thread' } };
    const effects = [{ type: 'reply', message: { content: 'Текст в ветке' } }];
    const denied = await scripts._test.applyEffects(effects, context);
    assert.strictEqual(denied.errors[0]?.code, 'no_access');
    assert.strictEqual(messages, 0);
    canSendInThread = true;
    const allowed = await scripts._test.applyEffects(effects, context);
    assert.deepStrictEqual(allowed.done, ['reply']);
    assert.strictEqual(messages, 1);
  });

  await test('blocks: texts and IDs cannot break out of their strings; the server builds the code', async () => {
    const B = require('../web/public/js/script-blocks');
    const evil = '"); store.set("x", 1); ("' + '`${process}`' + ' ';
    const code = B.generate({ steps: [{ t: 'reply', text: evil, title: evil, card: true, color: 'red;alert(1)', buttons: [{ label: evil, id: 'a"b', style: 'evil' }] },
      { t: 'addRole', role: '1); evil(' }, { t: 'if', c: { k: 'textHas', v: evil }, then: [{ t: 'react', emoji: evil }] }, { t: 'count', key: evil, by: 'x' }] });
    const r = await scripts.dryRun(G, code, { type: 'command', args: [], user: { id: '1', displayName: 'A', roles: [] }, message: { content: evil.toLowerCase() } });
    assert(r.ok, r.error);
    assert.strictEqual(r.effects[0].message.embeds[0].description, evil);
    assert.deepStrictEqual(r.effects.map((e) => e.type), ['reply', 'react'], 'the bad role id is dropped');
    assert(!('x' in r.store), 'nothing ran from a text');
    let deep = { t: 'reply', text: 'x' }; for (let i = 0; i < 10; i++) deep = { t: 'if', c: { k: 'chance', v: 100 }, then: [deep] };
    assert(!/x/.test(B.generate({ steps: [deep] }).split('\n').slice(2).join('')), 'too deep is cut');
    assert.strictEqual(B.generate({ steps: Array.from({ length: 100 }, () => ({ t: 'deleteMsg' })) }).split('deleteMessage').length - 1, B.MAX_STEPS);
  });

  await test('panel form: checks, and blocks are rebuilt on the server', async () => {
    const f = require('../web/routes/dashboard/customCode')._scriptFromBody;
    assert(f({ name: '', code: 'x' }, '!').error);
    assert(f({ name: 'a', trigger: 'command', key: '!!! ', code: 'x' }, '!').error);
    assert.strictEqual(f({ name: 'a', trigger: 'command', key: '!Кубик, dice', code: 'reply(1)' }, '!').row.key, 'кубик, dice');
    assert(f({ name: 'a', trigger: 'timer', every: '5', channelId: channel.id, code: 'x' }, '!').error, 'timer under 10 min');
    assert(f({ name: 'a', trigger: 'timer', every: '30', code: 'x' }, '!').error, 'timer without a channel');
    assert(f({ name: 'a', personaName: 'Discord bot', code: 'x' }, '!').error);
    assert(f({ name: 'a', personaAvatar: 'http://x/a.png', code: 'x' }, '!').error);
    assert(f({ name: 'a', code: 'x'.repeat(scripts.LIMITS.CODE_CHARS + 1) }, '!').error);
    const r = f({ name: 'a', key: 'hi', mode: 'blocks', blocks: JSON.stringify({ steps: [{ t: 'reply', text: 'hi' }] }), code: 'process.exit()' }, '!');
    assert(r.row.code.includes('reply({ content: "hi" })') && !r.row.code.includes('process'), 'the code sent next to blocks is ignored');
    assert(f({ name: 'a', mode: 'blocks', blocks: '{bad', code: '' }, '!').error);
  });

  console.log(results.join('\n'));
  console.log(failed ? `\n${failed} FAILED` : '\nall ok');
  process.exit(failed ? 1 : 0);
})();
