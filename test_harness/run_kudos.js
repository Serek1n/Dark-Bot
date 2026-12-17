// Thanks for useful messages: the checks against farming (oneself, bots, newcomers, the same pair, the daily limit, the
// same message twice), the private choice of the kind and the note under the message, the faded rating and the skills,
// the top, the passport showing them, /kudos; the new kinds of quests — thanks received, board tasks closed (once per card),
// people called from a queue; the panel page with settings and deleting a thanks; pruning; the wiring.
process.env.DATABASE_PATH = './data/test_kudos.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000018'; const A = '300000000000000081'; const B = '300000000000000082'; const NEW = '300000000000000083'; const C2 = '300000000000000084';
const CH = '850000000000000021';
const DAY = 86400000;
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const kudos = require('../bot/modules/kudos');
  const quests = require('../bot/modules/quests');
  const bus = require('../bot/utils/domainEvents');
  const mc = require('../bot/utils/moduleConfig');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const setCfg = async (key, v) => { const s = await getOrCreateSettings(G); mc.write(s, key, { ...mc.read(s, key), ...v }); await s.save(); };
  const events = []; bus.on('kudos.given', (e) => { events.push(e); });
  const old = Date.now() - 30 * DAY;
  const member = (id, joined = old) => ({ id, joinedTimestamp: joined, user: { id, bot: false } });
  const user = (id, bot = false) => ({ id, bot, username: `u${id.slice(-2)}`, globalName: null });
  let seq = 0;
  const sentReplies = [];
  const message = (authorId, bot = false) => ({ id: String(910000000000000000n + BigInt(++seq)), author: user(authorId, bot), reply: async (p) => { sentReplies.push(p); } });
  const msgs = new Map();
  const channel = { id: CH, messages: { fetch: async (id) => msgs.get(id) || null } };
  const guild = { id: G, name: 'Тест' };
  const client = { users: { fetch: async (id) => user(id) } };
  const menu = async (giverId, msg, joined = old) => {
    msgs.set(msg.id, msg);
    const out = [];
    await kudos.open({ guild, user: user(giverId), member: member(giverId, joined), targetMessage: msg, reply: async (p) => { out.push(p); } });
    return out[0];
  };
  const pick = async (giverId, customId, value, joined = old) => {
    const out = [];
    await kudos.handleComponent({ guild, client, channel, channelId: CH, user: user(giverId), member: member(giverId, joined), customId, values: [value], update: async (p) => { out.push(p); } });
    return out[0];
  };
  const errText = (p) => JSON.stringify(p.embeds?.[0]?.toJSON?.() || p.content || p);

  await test('refused: oneself, a bot, a newcomer; switched off', async () => {
    assert(/Себя отметить нельзя/.test(errText(await menu(A, message(A)))));
    assert(/не ботов/.test(errText(await menu(A, message(B, true)))));
    assert(/через 3 дн/.test(errText(await menu(NEW, message(A), Date.now() - DAY))));
    await setCfg('kudos', { enabled: false });
    assert(/выключены/.test(errText(await menu(A, message(B)))));
    await setCfg('kudos', { enabled: true });
  });

  let m1;
  await test('the private choice, the thanks, the note under the message, the event; the same message twice refused', async () => {
    m1 = message(B);
    const p = await menu(A, m1);
    assert(p.flags, 'only the giver sees it');
    const opts = p.components[0].toJSON().components[0].options;
    assert.deepStrictEqual(opts.map((o) => o.label), ['Чёткое объяснение', 'Помощь с проблемой', 'Полезный ресурс']);
    const r = await pick(A, `kudo:${m1.id}:${B}`, 'clear');
    assert(/получил\(а\) благодарность: «Чёткое объяснение»/.test(r.content) && !r.components.length, r.content);
    const row = await db.Kudos.findOne({ where: { messageId: m1.id } });
    assert(row.fromId === A && row.toId === B && row.category === 'clear' && row.channelId === CH);
    assert(sentReplies.length === 1 && /отметил\(а\) пользу/.test(sentReplies[0].content) && sentReplies[0].allowedMentions.parse.length === 0);
    assert(events.length === 1 && events[0].userId === B && events[0].fromId === A);
    assert(/уже отметили/.test(errText(await menu(A, m1))));
    const again = await pick(A, `kudo:${m1.id}:${B}`, 'fix');
    assert(/уже отметили/.test(again.content), 'a second press of the old list');
  });

  await test('the same pair waits; the daily limit; no announcement when switched off', async () => {
    assert(/уже благодарили недавно/.test(errText(await menu(A, message(B)))));
    await setCfg('kudos', { pairHours: 1, perDay: 2, announce: false });
    const ids = ['300000000000000091', '300000000000000092', '300000000000000093'];
    for (const id of ids.slice(0, 1)) { const m = message(id); await menu(A, m); await pick(A, `kudo:${m.id}:${id}`, 'fix'); }
    assert.strictEqual(sentReplies.length, 1, 'no note when switched off');
    assert(/лимит исчерпан/.test(errText(await menu(A, message(ids[2])))));
    await setCfg('kudos', { pairHours: 24, perDay: 10, announce: true });
    const bad = await pick(A, `kudo:${message(C2).id}:${C2}`, 'nope');
    assert(/Такого вида/.test(bad.content));
  });

  await test('the rating fades by the half-life; the skills best first; the top', async () => {
    const now = Date.now();
    await db.Kudos.bulkCreate([
      { guildId: G, fromId: C2, toId: B, messageId: 'x1', category: 'fix', createdAt: new Date(now - 60 * DAY) },
      { guildId: G, fromId: NEW, toId: B, messageId: 'x2', category: 'fix', createdAt: new Date(now - 120 * DAY) }
    ]);
    const s = await kudos.summary(G, B, { now, halfLifeDays: 60 });
    assert.strictEqual(s.total, 3);
    assert(Math.abs(s.rating - 1.8) < 0.11, `1 + 0.5 + 0.25 ≈ 1.8, got ${s.rating}`);
    assert.deepStrictEqual(s.skills.map((k) => [k.key, k.count]), [['fix', 2], ['clear', 1]]);
    const t = await kudos.top(G, { now, halfLifeDays: 60 });
    assert.strictEqual(t[0].userId, B);
    assert(t.length === 2 && t[1].total === 1);
    const none = await kudos.summary(G, NEW, { now });
    assert(none.total === 0 && none.rating === 0 && !none.skills.length);
  });

  await test('the passport shows thanks, the rating and the skills', async () => {
    const pp = require('../bot/modules/passport');
    const d = await pp.gather(G, B, { member: null });
    assert(d.kudos.total === 3 && d.kudos.skills[0].skill === 'решает проблемы');
    assert(/Благодарностей:\*\* 3 · \*\*рейтинг пользы:\*\* \d+,\d · \*\*навыки:\*\* решает проблемы \(2\), объясняет \(1\)/.test(pp.text(d)), pp.text(d));
    const png = await pp.render({ ...d, name: 'Б', guildName: 'Тест' });
    assert(Buffer.isBuffer(png) && png.length > 5000);
    if (process.env.PASSPORT_SHOT) fs.writeFileSync(`${process.env.PASSPORT_SHOT}/kudos.png`, png);
  });

  await test('/kudos top and /kudos user', async () => {
    const cmd = require('../bot/commands/leveling/kudos.js');
    assert.deepStrictEqual(cmd.data.toJSON().options.map((o) => o.name), ['top', 'user']);
    const run = async (sub, u = null) => { const out = []; await cmd.execute({ guild, user: user(A), options: { getSubcommand: () => sub, getUser: () => u }, reply: async (p) => { out.push(p); } }); return out[0].embeds[0].toJSON(); };
    let e = await run('top');
    assert(/Самые полезные/.test(e.title) && e.description.startsWith(`**1.** <@${B}>`), e.description);
    e = await run('user', user(B));
    assert(/Рейтинг пользы/.test(e.description) && /Помощь с проблемой — 2/.test(e.description));
    e = await run('user');
    assert(/Благодарностей пока нет/.test(e.description));
  });

  await test('quests: thanks received, board tasks (once per card), help from a queue; off by default', async () => {
    const s0 = await getOrCreateSettings(G); s0.economyEnabled = true; await s0.save();
    const cfg = mc.read(s0, 'quests');
    assert(!cfg.tKudos && !cfg.tTasks && !cfg.tHelps, 'the new kinds are off by default');
    assert.strictEqual(quests.titleOf({ type: 'kudos', target: 2 }), 'Получить 2 благодарности за полезные сообщения');
    assert.strictEqual(quests.titleOf({ type: 'tasks', target: 1 }), 'Закрыть 1 задачу на доске форума');
    assert.strictEqual(quests.titleOf({ type: 'helps', target: 5 }), 'Помочь 5 участникам из живой очереди');
    await setCfg('quests', { daily: 3, weekly: 0, tMessages: false, tVoice: false, tPvp: false, tGifts: false, tKudos: true, tTasks: true, tHelps: true, coins: 0, xp: 0, crystals: 0 });
    quests._reset();
    const view = await quests.listOf(G, C2);
    assert.deepStrictEqual(view.daily.map((q) => q.type).sort(), ['helps', 'kudos', 'tasks']);
    const progressOf = async (type) => (await db.MemberQuest.findOne({ where: { guildId: G, userId: C2, type } })).progress;
    // thanks
    const m = message(C2); await menu(A, m); await pick(A, `kudo:${m.id}:${C2}`, 'resource');
    assert.strictEqual(await progressOf('kudos'), 1);
    // a board card: done counts once, even if reopened and done again
    const board = require('../bot/modules/forumBoard');
    const card = await db.BoardCard.create({ guildId: G, channelId: '860000000000000099', title: 'T', stage: 'doing', assigneeId: C2 });
    const noClient = { channels: { cache: new Map() } };
    await board.moveTo(noClient, card, 'done', A);
    await board.moveTo(noClient, card, 'planned', A);
    await board.moveTo(noClient, card, 'done', A);
    assert.strictEqual(await progressOf('tasks'), 1);
    assert((await card.reload()).rewarded);
    // the queue hook sits right after the «called» event
    const hq = fs.readFileSync('bot/modules/helpQueues.js', 'utf8');
    assert(/emit\('queue\.called'[^\n]*\n\s*await require\('\.\/quests'\)\.progress\(guild\.id, host\.id, 'helps', 1\)/.test(hq));
    await quests.progress(G, C2, 'helps', 1);
    assert.strictEqual(await progressOf('helps'), 1);
  });

  await test('wiring: the menu item and its Russian name, the select routed, the rule event, pruning a year', async () => {
    const menuCmd = require('../bot/commands/leveling/kudosMenu.js').data.toJSON();
    assert(menuCmd.name === 'Mark helpful' && menuCmd.type === 3);
    assert(fs.readFileSync('i18n/commandNames.js', 'utf8').includes("'Mark helpful': 'Отметить пользу'"));
    assert(fs.readFileSync('bot/events/interactionCreate.js', 'utf8').includes('isKudosComponent'));
    assert(require('../bot/modules/customCommands').EVENT_TRIGGERS['kudos.given'] && bus.EVENTS['kudos.given']);
    await db.Kudos.create({ guildId: G, fromId: A, toId: NEW, messageId: 'old', category: 'clear', createdAt: new Date(Date.now() - 400 * DAY) });
    assert.strictEqual(await kudos.prune(), 1);
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: A }; n(); } });
  stub('discordApi.js', { getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({ [B]: { name: 'Борис' } }), getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [], getGuildRoles: async () => [] });
  stub('botBridge.js', { getClient: () => null, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((rq, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/kudos')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  await test('panel: settings, the top, the latest thanks with «Удалить»; the quest switches; the rights', async () => {
    const res = await fetch(base + '/leveling-kudos'); const html = await res.text();
    assert.strictEqual(res.status, 200, html.slice(0, 500));
    const k = await db.Kudos.findOne({ where: { messageId: m1.id } });
    for (const x of ['name="minDays"', 'name="pairHours"', 'name="perDay"', 'name="halfLifeDays"', 'name="announce"', 'Борис', 'Чёткое объяснение', `/leveling-kudos/${k.id}/delete`, 'data-confirm']) assert(html.includes(x), x);
    let r = await post('/leveling-kudos/settings', { _fields: 'minDays,halfLifeDays', minDays: '7', halfLifeDays: '30' });
    assert(/saved=1/.test(r.headers.get('location')));
    const c = mc.read(await getOrCreateSettings(G), 'kudos');
    assert(c.minDays === 7 && c.halfLifeDays === 30 && c.perDay === 10);
    r = await post('/leveling-kudos/settings', { _fields: 'halfLifeDays', halfLifeDays: '1' });
    assert(/err=halfLifeDays/.test(r.headers.get('location')));
    r = await post(`/leveling-kudos/${k.id}/delete`, {});
    assert(/deleted=1/.test(r.headers.get('location')) && !(await db.Kudos.findByPk(k.id)));
    const q = fs.readFileSync('web/views/dashboard/economy-quests.ejs', 'utf8');
    assert(q.includes('tKudos,tTasks,tHelps') && q.includes("'tHelps'"));
    const M = require('../web/modules'); const mod = M.moduleOfPage('leveling-kudos');
    assert.strictEqual(mod?.key || mod, 'leveling');
    assert.deepStrictEqual(require('../web/utils/access').scopeFor('POST', '/leveling-kudos/3/delete'), ['leveling.manage']);
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
