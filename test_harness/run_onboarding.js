// The newcomer tour and the knowledge base: checking the steps (keys, answers, links, loops), the card, a try with
// branches, roles from answers and the «passed» role, a wrong answer and the wait before a new try, stale buttons,
// roles the bot must not give, the statistics; articles (cleaning, unique keys), the search, /wiki, votes and changing
// a vote, «Не помогло» offering a ticket, what was read shown in a new ticket, pruning; the panel pages.
process.env.DATABASE_PATH = './data/test_onboarding.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { PermissionFlagsBits: P } = require('discord.js');
const G = '777000000000000015', ADMIN = '300000000000000059', CH = '850000000000000001';
const U = ['300000000000000051', '300000000000000052', '300000000000000053'];
const R_PASS = '650000000000000001', R_PC = '650000000000000002', R_CONSOLE = '650000000000000003', R_ADMIN = '650000000000000004';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

function makeWorld() {
  const channels = new Map(); const members = new Map(); let seq = 0;
  const guild = { id: G, name: 'Тест' };
  const roles = new Map([
    [R_PASS, { id: R_PASS, name: 'Прошёл тур', editable: true, managed: false, permissions: { bitfield: 0n } }],
    [R_PC, { id: R_PC, name: 'ПК', editable: true, managed: false, permissions: { bitfield: 0n } }],
    [R_CONSOLE, { id: R_CONSOLE, name: 'Консоль', editable: true, managed: false, permissions: { bitfield: 0n } }],
    [R_ADMIN, { id: R_ADMIN, name: 'Админ', editable: true, managed: false, permissions: { bitfield: P.Administrator } }]
  ]);
  guild.roles = { cache: roles };
  const mkChannel = (id, extra = {}) => {
    const sent = []; const msgs = new Map();
    const ch = { id, guildId: G, guild, sent, name: 'канал', ...extra,
      send: async (p) => { sent.push(p); const m = { id: String(900000000000000000n + BigInt(++seq)), payload: p, edit: async (x) => { m.payload = x; m.edited = (m.edited || 0) + 1; } }; msgs.set(m.id, m); return m; },
      messages: { fetch: async (mid) => msgs.get(mid) || null }, msgs };
    channels.set(id, ch); return ch;
  };
  const member = (id, extra = {}) => {
    const have = new Set();
    const m = { id, guild, user: { id, bot: false }, permissions: { has: () => false }, ...extra,
      roles: { cache: { has: (r) => have.has(r) }, add: async (ids) => { for (const r of [].concat(ids)) have.add(r); } }, have };
    members.set(id, m); return m;
  };
  guild.channels = { cache: channels };
  guild.members = { cache: members, me: { id: 'BOT' } };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[G, guild]]) }, channels: { cache: channels, fetch: async (id) => channels.get(id) || null } };
  return { guild, client, channels, members, mkChannel, member };
}
const text = (p) => JSON.stringify(p && p.embeds ? p.embeds.map((e) => (e.toJSON ? e.toJSON() : e)) : p);

(async () => {
  const db = require('../db'); await db.init();
  const onb = require('../bot/modules/onboarding');
  const wiki = require('../bot/modules/wiki');
  const bus = require('../bot/utils/domainEvents');
  const mc = require('../bot/utils/moduleConfig');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const setCfg = async (v) => { const s = await getOrCreateSettings(G); mc.write(s, 'onboard', { ...mc.read(s, 'onboard'), ...v }); await s.save(); };
  const w = makeWorld();
  const ch = w.mkChannel(CH, { name: 'правила' });
  w.member(ADMIN, { permissions: { has: () => true } });
  U.forEach((id) => w.member(id));
  const events = []; bus.on('onboarding.passed', (e) => { events.push(e); });
  const press = async (userId, customId) => {
    const out = []; const i = { guild: w.guild, client: w.client, channel: ch, user: { id: userId }, member: w.members.get(userId), customId,
      reply: async (p) => { out.push(['reply', p]); }, update: async (p) => { out.push(['update', p]); } };
    await onb.handleComponent(i);
    return { kind: out[0][0], p: out[0][1], t: text(out[0][1]) };
  };
  const step = (key, position, text2, options) => db.OnboardStep.create({ guildId: G, key, position, text: text2, options: JSON.stringify(options) });
  const buttons = (p) => p.components[0].toJSON().components.map((b) => [b.label, b.custom_id]);

  await test('checking the steps: keys, answers, links to missing steps, loops', async () => {
    const s = (key, options) => ({ key, text: 'Текст', options });
    assert.strictEqual(onb.validate([s('a', [{ label: 'Да', next: 'b' }]), s('b', [{ label: 'Ок', next: '' }])]), null);
    assert(/латинские/.test(onb.validate([s('Шаг 1', [{ label: 'Да', next: '' }])])));
    assert(/дважды/.test(onb.validate([s('a', [{ label: 'Да', next: '' }]), s('a', [{ label: 'Да', next: '' }])])));
    assert(/нет ни одного ответа/.test(onb.validate([s('a', [])])));
    assert(/которого нет/.test(onb.validate([s('a', [{ label: 'Да', next: 'zzz' }])])));
    assert(/в круг/.test(onb.validate([s('a', [{ label: 'Да', next: 'b' }]), s('b', [{ label: 'Назад', next: 'a' }])])));
    assert.deepStrictEqual(onb.cleanOption({ label: '  ПК ', next: 'B', roles: R_PC, correct: 'maybe' }), { label: 'ПК', next: 'b', roles: [R_PC], correct: '' });
    assert.strictEqual(onb.cleanOption({ label: '   ' }), null);
  });

  await test('the tour off, no steps; the card is published once and then edited in place', async () => {
    let r = await press(U[0], 'onb:start'); assert(/выключен/.test(r.t));
    await setCfg({ tourEnabled: true, passRoleId: R_PASS, retryMinutes: 10 });
    r = await press(U[0], 'onb:start'); assert(/нет шагов/.test(r.t));
    const m = await onb.publish(w.client, G, CH);
    assert.deepStrictEqual(buttons(m.payload), [['Начать тур', 'onb:start']]);
    await onb.publish(w.client, G, CH);
    assert.strictEqual(ch.sent.length, 1, 'edited, not sent again'); assert.strictEqual(m.edited, 1);
    const c = mc.read(await getOrCreateSettings(G), 'onboard');
    assert(c.channelId === CH && c.messageId === m.id);
  });

  await test('a try: the steps follow the answers, roles from the answers and the «passed» role, an event', async () => {
    await step('rules', 0, 'Можно ли рекламировать свои серверы?', [{ label: 'Да', next: 'platform', roles: [], correct: 'no' }, { label: 'Нет', next: 'platform', roles: [], correct: 'yes' }]);
    await step('platform', 1, 'Где вы играете?', [{ label: 'ПК', next: '', roles: [R_PC], correct: '' }, { label: 'Консоль', next: 'console', roles: [R_CONSOLE], correct: '' }]);
    await step('console', 2, 'Какая консоль?', [{ label: 'Любая', next: '', roles: [R_ADMIN], correct: '' }]);
    let r = await press(U[0], 'onb:start');
    assert.strictEqual(r.kind, 'reply'); assert(r.p.flags, 'only the member sees it');
    assert(/рекламировать/.test(r.t) && /Шаг 1/.test(r.t));
    assert.deepStrictEqual(buttons(r.p).map((b) => b[1]), ['onb:a:rules:0', 'onb:a:rules:1']);
    r = await press(U[0], 'onb:a:rules:1'); assert.strictEqual(r.kind, 'update'); assert(/Где вы играете/.test(r.t) && /Шаг 2/.test(r.t));
    r = await press(U[0], 'onb:a:rules:1'); assert(/уже пройден/.test(r.t), 'a stale button');
    r = await press(U[0], 'onb:a:platform:0');
    assert(/Тур пройден/.test(r.t) && r.t.includes(R_PC) && r.t.includes(R_PASS), r.t);
    assert(w.members.get(U[0]).have.has(R_PC) && w.members.get(U[0]).have.has(R_PASS));
    const run = await db.OnboardRun.findOne({ where: { guildId: G, userId: U[0] } });
    assert(run.status === 'passed' && run.wrong === 0 && JSON.parse(run.path).length === 2);
    await bus.drain();
    assert(events.some((e) => e.userId === U[0] && e.roles.includes(R_PASS)));
    r = await press(U[0], 'onb:a:platform:0'); assert(/уже окончен/.test(r.t));
  });

  await test('a wrong answer: no «passed» role, the answer roles still given; a new try only after the wait', async () => {
    await press(U[1], 'onb:start');
    await press(U[1], 'onb:a:rules:0');
    await press(U[1], 'onb:a:platform:1');
    const r = await press(U[1], 'onb:a:console:0');
    assert(/Неверных ответов: 1/.test(r.t) && /только без ошибок/.test(r.t), r.t);
    const m = w.members.get(U[1]);
    assert(m.have.has(R_CONSOLE) && !m.have.has(R_PASS));
    assert(!m.have.has(R_ADMIN) && /Не выданы/.test(r.t) && r.t.includes('Админ'), 'a role with admin rights is never given');
    let again = await press(U[1], 'onb:start'); assert(/через 10 мин/.test(again.t), again.t);
    await db.OnboardRun.update({ finishedAt: new Date(Date.now() - 11 * 60000) }, { where: { userId: U[1] } });
    again = await press(U[1], 'onb:start'); assert(/Шаг 1/.test(again.t));
  });

  await test('the tour changed while a member was in it; statistics; pruning', async () => {
    await press(U[2], 'onb:start');
    await db.OnboardStep.update({ options: JSON.stringify([{ label: 'Ок', next: '', roles: [], correct: '' }]) }, { where: { guildId: G, key: 'rules' } });
    let r = await press(U[2], 'onb:a:rules:1'); assert(/изменили/.test(r.t), r.t);
    const st = await onb.stats(G);
    assert(st.started === 3 && st.passed === 1 && st.failed === 0 && st.running === 2, JSON.stringify(st));
    assert(st.reached.rules === 1 && st.picks['rules:1'] === 1, JSON.stringify(st));
    assert.strictEqual(await onb.prune(Date.now() + 8 * 86400000), 2, 'tries left in the middle go after 7 days');
    assert.strictEqual(await onb.prune(Date.now() + 91 * 86400000), 1);
  });

  // ---- the knowledge base ----
  let art;
  await test('articles: cleaned, keys unique, the search by title, key and words', async () => {
    assert.throws(() => wiki.clean({ slug: 'два слова!', title: 'Ок', body: 'Ок' }), wiki.WikiError);
    art = await wiki.save(G, { slug: 'Роли', title: '  Как  получить роль ', body: 'Пройдите тур на канале правил.', tags: 'Роль Цвет' }, ADMIN);
    assert(art.slug === 'роли' && art.title === 'Как получить роль' && art.tags === 'роль цвет');
    await wiki.save(G, { slug: 'правила', title: 'Правила', body: 'Без рекламы.', tags: 'реклама' }, ADMIN);
    await assert.rejects(() => wiki.save(G, { slug: 'роли', title: 'Ещё', body: 'Ещё' }, ADMIN), /уже занят/);
    assert.deepStrictEqual((await wiki.search(G, 'цвет')).map((x) => x.value), ['роли']);
    assert.strictEqual((await wiki.search(G, 'рекл'))[0].value, 'правила');
    const browse = await wiki.search(G, '');
    assert.strictEqual(browse.length, 25);
    assert(browse.some(({ value }) => value === 'dark-webhooks'));
  });

  const slash = async (userId, slug, toAll = false) => {
    const out = []; const i = { guild: w.guild, user: { id: userId }, reply: async (p) => { out.push(p); } };
    await wiki.show(i, slug, toAll); return { p: out[0], t: text(out[0]) };
  };
  const vote = async (userId, id, v) => {
    const out = []; const i = { guild: w.guild, user: { id: userId }, customId: `wiki:v:${id}:${v}`, reply: async (p) => { out.push(p); } };
    await wiki.handleComponent(i); return { p: out[0], t: text(out[0]) };
  };

  await test('/wiki: shows the article to the member alone or to all, counts views and reads; off', async () => {
    let r = await slash(U[0], 'роли');
    assert(/Как получить роль/.test(r.t) && r.p.flags, 'ephemeral');
    assert.deepStrictEqual(r.p.components[0].toJSON().components.map((b) => b.label), ['Помогло', 'Не помогло']);
    r = await slash(U[1], 'роли', true); assert(!r.p.flags, 'to the channel');
    r = await slash(U[0], 'нет-такой'); assert(/Такой статьи нет/.test(r.t));
    await art.reload(); assert.strictEqual(art.views, 2);
    assert.strictEqual(await db.WikiRead.count({ where: { articleId: art.id } }), 2);
    await setCfg({ wikiEnabled: false });
    r = await slash(U[0], 'роли'); assert(/выключена/.test(r.t));
    await setCfg({ wikiEnabled: true });
  });

  await test('/wiki: built-in guides work without database rows and server articles take precedence', async () => {
    const found = await wiki.search(G, 'webhook', 'en');
    assert(found.some(({ name, value }) => value === 'dark-webhooks' && name === 'Using webhooks'));
    assert(found.some(({ value }) => value === 'dark-cmd-webhook'));
    const product = require('../bot/modules/productKnowledge');
    const registered = require('../bot/handlers/loadCommands').loadCommands();
    for (const [name, command] of registered) {
      const { type = 1 } = command.data.toJSON();
      if (type !== 1 || name === 'platform') continue;
      assert(product.get('dark-cmd-' + name)?.body, name);
    }
    const before = await db.WikiRead.count();
    const guide = await slash(U[0], 'dark-webhooks');
    assert(guide.p.flags && /\/webhook create/.test(guide.t));
    assert.deepStrictEqual(guide.p.components[0].toJSON().components.map((b) => b.label), ['Помогло', 'Не помогло']);
    assert.strictEqual(await db.WikiRead.count(), before);
    const builtInVote = (id, value) => wiki.handleComponent({ guild: w.guild, user: { id }, customId: `wiki:p:dark-webhooks:${value}`, reply: async () => {} });
    await builtInVote(U[0], 1);
    await builtInVote(U[0], 1);
    await builtInVote(U[1], 1);
    await builtInVote(U[0], -1);
    assert.deepStrictEqual(await wiki.productVotes(G), [{ slug: 'dark-webhooks', title: 'Как пользоваться вебхуками', helpful: 1, unhelpful: 1 }]);
    const exportData = await require('../bot/modules/userData').exportData(U[0]);
    assert.strictEqual(exportData.tables.BuiltInWikiVote[0].value.vote, -1);
    const search = require('../bot/modules/localSearch');
    const foundInSearch = [];
    await search.search({ guild: w.guild, user: { id: U[0] }, deferReply: async () => {}, editReply: async (out) => foundInSearch.push(out.content) }, 'вебхук не отправляется');
    assert.match(foundInSearch[0], /dark-webhooks/);
    const custom = await wiki.save(G, { slug: 'dark-webhooks', title: 'Вебхуки этого сервера', body: 'Вебхуки настраивает команда сервера.' }, ADMIN);
    const local = await slash(U[0], 'dark-webhooks');
    assert(local.p.components?.length && /Вебхуки этого сервера/.test(local.t));
    await wiki.remove(G, custom.id);
  });

  await test('votes: counted once a member, a changed vote moves; «Не помогло» offers a ticket when tickets are set up', async () => {
    let r = await vote(U[0], art.id, 1); assert(/Спасибо/.test(r.t));
    await vote(U[0], art.id, 1);
    await art.reload(); assert(art.helpful === 1 && art.unhelpful === 0);
    r = await vote(U[0], art.id, -1);
    await art.reload(); assert(art.helpful === 0 && art.unhelpful === 1, 'the vote moved');
    assert(/дополнить/.test(r.t) && !r.p.components.length, 'no tickets on the server: no button');
    const s = await getOrCreateSettings(G); s.ticketCategoryId = '850000000000000099'; await s.save();
    r = await vote(U[1], art.id, -1);
    assert(/уже прочли/.test(r.t), r.t);
    assert.strictEqual(r.p.components[0].toJSON().components[0].custom_id, 'ticket:open', 'the existing ticket button');
  });

  await test('a new ticket shows what its author read in the last day; off by the setting; reads are pruned', async () => {
    const f = await wiki.readsForTicket(G, U[1]);
    assert(f && /читал/.test(f.name) && f.value.includes('Как получить роль') && /не помогла/.test(f.value), JSON.stringify(f));
    assert.strictEqual(await wiki.readsForTicket(G, U[1], Date.now() + 2 * 86400000), null, 'older than a day');
    assert.strictEqual(await wiki.readsForTicket(G, U[2]), null);
    await setCfg({ wikiToTickets: false });
    assert.strictEqual(await wiki.readsForTicket(G, U[1]), null);
    await setCfg({ wikiToTickets: true });
    assert(fs.readFileSync('bot/modules/tickets.js', 'utf8').includes("require('./wiki').readsForTicket(guild.id, user.id)"));
    assert.strictEqual(await wiki.prune(Date.now() + 31 * 86400000), 2);
  });

  await test('wiring: buttons routed, the jobs, a rule event, the slash command', async () => {
    const ic = fs.readFileSync('bot/events/interactionCreate.js', 'utf8');
    assert(ic.includes('isOnboardComponent') && ic.includes('isWikiComponent'));
    assert(fs.readFileSync('bot/events/ready.js', 'utf8').includes("require('../modules/onboarding').startJobs()"));
    const cc = require('../bot/modules/customCommands');
    assert(cc.EVENT_TRIGGERS['onboarding.passed'] && bus.EVENTS['onboarding.passed']);
    const cmd = require('../bot/commands/utility/wiki.js').data.toJSON();
    assert.deepStrictEqual(cmd.options.map((o) => o.name), ['article', 'search', 'public']);
    assert(cmd.options[0].autocomplete);
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: ADMIN }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: CH, name: 'правила', type: 0 }],
    getGuildRoles: async () => [...w.guild.roles.cache.values()].map((r) => ({ id: r.id, name: r.name, position: 1, managed: false }))
  });
  stub('botBridge.js', { getClient: () => w.client, settingsChanged: () => {} });
  const roleUtil = require.resolve('../web/utils/roles');
  require.cache[roleUtil] = { id: roleUtil, filename: roleUtil, loaded: true, exports: { roleGuard: async () => { const check = (id) => (id === R_ADMIN ? 'с правами модерации — только для администраторов' : null); return { check, annotate: (rs) => rs.map((r) => ({ ...r, blocked: check(r.id) })) }; } } };
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((rq, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/onboarding')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel, the tour: settings, steps with answers, a refused loop, a refused role, a renamed key, delete', async () => {
    let res = await fetch(base + '/onboarding'); let html = await res.text();
    assert.strictEqual(res.status, 200, html.slice(0, 500));
    for (const x of ['name="tourEnabled"', 'name="passRoleId"', '«rules»', '«platform»', 'Новый шаг', 'o4_correct', 'тур никто не начинал', 'Опубликовать', '#правила']) assert(html.includes(x), x);
    let r = await post('/onboarding/settings', { _fields: 'title,retryMinutes', title: 'Добро пожаловать', retryMinutes: '5' });
    assert(/saved=1/.test(r.headers.get('location')));
    let c = mc.read(await getOrCreateSettings(G), 'onboard');
    assert(c.title === 'Добро пожаловать' && c.retryMinutes === 5 && c.channelId === CH, JSON.stringify(c));
    assert(/Добро пожаловать/.test(text(ch.msgs.get(c.messageId).payload)), 'the card follows the title');
    r = await post('/onboarding/settings', { _fields: 'passRoleId', passRoleId: R_ADMIN });
    assert(/err=passRoleId/.test(r.headers.get('location')));
    r = await post('/onboarding/step', { key: 'end', text: 'Спасибо!', o0_label: 'Готово', o0_next: '' });
    assert(/saved=1/.test(r.headers.get('location')));
    const end = await db.OnboardStep.findOne({ where: { guildId: G, key: 'end' } });
    assert.strictEqual(end.position, 3, 'goes to the end');
    r = await post(`/onboarding/step/${end.id}`, { key: 'end', position: '3', text: 'Спасибо!', o0_label: 'Снова', o0_next: 'rules' });
    assert.strictEqual(r.status, 302, 'no loop yet: nothing leads to «end»');
    const rules = await db.OnboardStep.findOne({ where: { guildId: G, key: 'rules' } });
    r = await post(`/onboarding/step/${rules.id}`, { key: 'rules', position: '0', text: 'Правила', o0_label: 'Ок', o0_next: 'end' });
    html = await r.text();
    assert(r.status === 400 && /в круг/.test(html), 'rules → end → rules is a loop');
    r = await post('/onboarding/step', { key: 'x', text: 'X', o0_label: 'A', o0_roles: R_ADMIN });
    html = await r.text(); assert(r.status === 400 && /не может выдавать/.test(html));
    await post(`/onboarding/step/${end.id}`, { key: 'finish', position: '3', text: 'Спасибо!', o0_label: 'Готово', o0_next: '' });
    await post(`/onboarding/step/${rules.id}`, { key: 'rules', position: '0', text: 'Правила', o0_label: 'Ок', o0_next: 'finish' });
    r = await post(`/onboarding/step/${end.id}`, { key: 'end2', position: '3', text: 'Спасибо!', o0_label: 'Готово', o0_next: '' });
    const opts = JSON.parse((await rules.reload()).options);
    assert.strictEqual(opts[0].next, 'end2', 'the answers leading to a renamed step follow it');
    r = await post(`/onboarding/step/${end.id}/delete`, {});
    html = await r.text(); assert(r.status === 400 && /ведут ответы/.test(html));
    await post(`/onboarding/step/${rules.id}`, { key: 'rules', position: '0', text: 'Правила', o0_label: 'Ок', o0_next: '' });
    r = await post(`/onboarding/step/${end.id}/delete`, {});
    assert(/deleted=1/.test(r.headers.get('location')) && !(await db.OnboardStep.findByPk(end.id)));
    r = await post('/onboarding/publish', { channelId: '' });
    assert.strictEqual(r.status, 400);
    c = mc.read(await getOrCreateSettings(G), 'onboard');
    r = await post('/onboarding/publish', { channelId: CH }); assert(/published=1/.test(r.headers.get('location')));
  });

  await test('panel, the knowledge base: settings, add, a taken key keeps the draft, edit, weak articles, delete', async () => {
    await db.WikiArticle.update({ unhelpful: 4, helpful: 1 }, { where: { id: art.id } });
    let html = await (await fetch(base + '/onboarding-wiki')).text();
    for (const x of ['name="wikiEnabled"', 'name="wikiToTickets"', 'Как получить роль', 'стоит дополнить', 'помогла 1 из 5', 'Новая статья', 'data-confirm']) assert(html.includes(x), x);
    let r = await post('/onboarding-wiki/article', { slug: 'роли', title: 'Дубль', body: 'Текст черновика' });
    html = await r.text();
    assert(r.status === 400 && /уже занят/.test(html) && html.includes('Текст черновика'), 'the draft is kept');
    r = await post('/onboarding-wiki/article', { slug: 'оплата', title: 'Оплата', body: 'Через сайт.' });
    assert(/saved=1/.test(r.headers.get('location')));
    r = await post(`/onboarding-wiki/article/${art.id}`, { slug: 'роли', title: 'Роли сервера', body: 'Новый текст', tags: '' });
    assert.strictEqual((await art.reload()).title, 'Роли сервера');
    await post('/onboarding-wiki/settings', { wikiToTickets: 'on' });
    const c = mc.read(await getOrCreateSettings(G), 'onboard');
    assert(c.wikiEnabled === false && c.wikiToTickets === true, JSON.stringify(c));
    await post(`/onboarding-wiki/article/${art.id}/delete`, {});
    assert(!(await db.WikiArticle.findByPk(art.id)) && !(await db.WikiRead.count({ where: { articleId: art.id } })));
  });

  await test('panel: the pages are one module; the rights: the tour — server settings, the base — also the ticket team', async () => {
    const M = require('../web/modules');
    for (const p of ['onboarding', 'onboarding-wiki']) { const m = M.moduleOfPage(p); assert.strictEqual(m?.key || m, 'onboarding', p); }
    const acc = require('../web/utils/access');
    assert.deepStrictEqual(acc.scopeFor('POST', '/onboarding/step/3'), ['settings.core']);
    assert.deepStrictEqual(acc.scopeFor('POST', '/onboarding-wiki/article'), ['settings.core', 'tickets.manage']);
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
