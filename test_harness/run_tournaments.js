// Tournaments (/tournament): who may start one, the limit, signing up (names, places, the same name twice), leaving,
// the roll call (only those who answered play), the draw with byes, scores reported by both captains (agree — done;
// differ — a private thread for the judges), the judge's choice, rounds moving on to the final and the winner with a bus
// event, the bracket picture, cancelling, pruning; the panel page.
process.env.DATABASE_PATH = './data/test_tournaments.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const G = '777000000000000014', OWNER = '300000000000000041', ADMIN = '300000000000000049', JUDGE = '300000000000000048', JROLE = '600000000000000041';
const CH = '840000000000000001';
const U = ['300000000000000042', '300000000000000043', '300000000000000044', '300000000000000045', '300000000000000046', '300000000000000047'];
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

function makeWorld() {
  const channels = new Map(); const members = new Map(); let seq = 0;
  const guild = { id: G, name: 'Тест' };
  const mkChannel = (id, extra = {}) => {
    const sent = []; const msgs = new Map();
    const ch = { id, guildId: G, guild, sent, type: ChannelType.GuildText, name: 'канал', ...extra,
      send: async (p) => { sent.push(p); const m = { id: String(900000000000000000n + BigInt(++seq)), payload: p, content: p.content, edit: async (x) => { m.payload = x; if (x.content != null) m.content = x.content; } }; msgs.set(m.id, m); return m; },
      messages: { fetch: async (mid) => msgs.get(mid) || null }, msgs,
      threads: { create: async (o) => { const t = mkChannel(String(910000000000000000n + BigInt(++seq)), { name: o.name, type: o.type }); t.added = []; t.members = { add: async (uid) => { t.added.push(uid); } }; t.setArchived = async (v) => { t.archived = v; }; return t; } } };
    channels.set(id, ch); return ch;
  };
  const member = (id, extra = {}) => { const m = { id, guild, user: { id, bot: false }, roles: { cache: new Map() }, permissions: { has: () => false }, ...extra }; members.set(id, m); return m; };
  guild.channels = { cache: channels };
  guild.members = { cache: members, me: { id: 'BOT' } };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[G, guild]]) }, channels: { cache: channels, fetch: async (id) => channels.get(id) || null } };
  return { guild, client, channels, members, mkChannel, member };
}
const text = (p) => JSON.stringify(p && p.embeds ? p.embeds.map((e) => (e.toJSON ? e.toJSON() : e)) : p);

(async () => {
  const db = require('../db'); await db.init();
  const trn = require('../bot/modules/tournaments');
  const live = require('../bot/utils/liveEdit'); live._tune({ ms: 0 });
  const bus = require('../bot/utils/domainEvents');
  const w = makeWorld();
  const ch = w.mkChannel(CH, { name: 'турниры' });
  w.member(OWNER, { permissions: { has: (p) => p === PermissionFlagsBits.ManageEvents } });
  w.member(ADMIN, { permissions: { has: () => true } });
  w.member(JUDGE, { roles: { cache: new Map([[JROLE, {}]]) } });
  U.forEach((id) => w.member(id));
  const events = []; bus.on('tournament.finished', (e) => { events.push(e); });
  const act = (userId, extra = {}) => { const out = []; const i = { guild: w.guild, client: w.client, channel: ch, user: { id: userId }, member: w.members.get(userId), ...extra,
    reply: async (p) => { out.push(p); }, showModal: async (m) => { i.modal = m; } }; return { i, out }; };
  const press = async (userId, customId, fields = null) => {
    const { i, out } = act(userId, { customId, fields: fields ? { getTextInputValue: (k) => fields[k] } : undefined });
    await trn.handleComponent(i); return { i, out, t: text(out[0]) };
  };
  const matchesOf = (t, round) => db.TournamentMatch.findAll({ where: { tournamentId: t.id, ...(round ? { round } : {}) }, order: [['round', 'ASC'], ['slot', 'ASC']] });
  const captain = async (id) => (await db.TournamentEntrant.findByPk(id)).captainId;

  await test('helpers: the bracket order, the bracket size, the number of rounds, round names', async () => {
    assert.deepStrictEqual(trn.bracketOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
    assert.deepStrictEqual([2, 3, 5, 8, 9].map(trn.pow2), [2, 4, 8, 8, 16]);
    assert.deepStrictEqual([2, 3, 5, 8, 9].map(trn.roundsOf), [1, 2, 3, 3, 4]);
    assert.strictEqual(trn.roundName(3, 3), 'Финал'); assert.strictEqual(trn.roundName(2, 3), 'Полуфинал'); assert.strictEqual(trn.roundName(1, 3), 'Раунд 1');
  });

  let t;
  await test('create: a right is needed; the card has the buttons; the limit of 5 tournaments', async () => {
    let { i, out } = act(U[0]); await trn.create(i, { name: 'Кубок', teamSize: 1, maxTeams: 8 });
    assert(/Управлять событиями/.test(text(out[0])));
    ({ i, out } = act(OWNER)); await trn.create(i, { name: 'Кубок сервера', teamSize: 1, maxTeams: 8, judgeRole: JROLE });
    assert(/Турнир создан/.test(text(out[0])), text(out[0]));
    t = await db.Tournament.findOne({ where: { name: 'Кубок сервера' } });
    const card = ch.msgs.get(t.messageId).payload;
    assert.deepStrictEqual(card.components.flatMap((r) => r.toJSON().components.map((b) => b.label)), ['Записаться', 'Выйти', 'На месте', 'Перекличка', 'Начать', 'Отменить']);
    assert(/Идёт запись/.test(text(card)) && /пока никто/.test(text(card)));
    for (let k = 0; k < 4; k++) { ({ i } = act(ADMIN)); await trn.create(i, { name: `Лишний ${k}`, maxTeams: 4 }); }
    ({ i, out } = act(ADMIN)); await trn.create(i, { name: 'Шестой', maxTeams: 4 });
    assert(/уже идёт 5/.test(text(out[0])), text(out[0]));
    await db.Tournament.update({ status: 'cancelled', endedAt: new Date() }, { where: { name: { [require('sequelize').Op.like]: 'Лишний%' } } });
  });

  await test('sign-up: the form, names cleaned and unique, one per member, places; leaving; only the organizer starts', async () => {
    let r = await press(U[0], `trn:reg:${t.id}`); assert(r.i.modal, 'the form opens');
    r = await press(U[0], `trn:regform:${t.id}`, { name: '  **Альфа**  ' }); assert(/«Альфа»/.test(r.t), r.t);
    r = await press(U[0], `trn:regform:${t.id}`, { name: 'Ещё раз' }); assert(/уже записаны/.test(r.t));
    r = await press(U[1], `trn:regform:${t.id}`, { name: 'альфа' }); assert(/уже занято/.test(r.t));
    r = await press(U[1], `trn:regform:${t.id}`, { name: 'Б' }); assert(/короткое/.test(r.t));
    const names = ['Браво', 'Чарли', 'Дельта', 'Эхо', 'Фокстрот'];
    for (let k = 1; k < 6; k++) { r = await press(U[k], `trn:regform:${t.id}`, { name: names[k - 1] }); assert(/записаны/.test(r.t), r.t); }
    r = await press(U[5], `trn:quit:${t.id}`); assert(/больше не участвуете/.test(r.t));
    r = await press(U[5], `trn:quit:${t.id}`); assert(/не записаны/.test(r.t));
    r = await press(U[1], `trn:start:${t.id}`); assert(/только организатор/.test(r.t));
    r = await press(U[1], `trn:here:${t.id}`); assert(/Перекличка не идёт/.test(r.t));
    await require('../bot/utils/liveEdit').flushAll();
    assert(/Записались \(5\/8\)/.test(text(ch.msgs.get(t.messageId).payload)));
  });

  await test('roll call: the captains are mentioned; those who did not answer are out at the start', async () => {
    let r = await press(OWNER, `trn:roll:${t.id}`); assert(/Перекличка начата/.test(r.t), r.t);
    const msg = ch.sent[ch.sent.length - 1];
    assert(/Перекличка турнира/.test(msg.content) && msg.allowedMentions.users.length === 5);
    r = await press(U[0], `trn:regform:${t.id}`, { name: 'Поздно' }); assert(/закрыта/.test(r.t));
    for (const u of U.slice(0, 4)) { r = await press(u, `trn:here:${t.id}`); assert(/на месте/.test(r.t), r.t); }
    r = await press(U[0], `trn:here:${t.id}`); assert(/уже отметились/.test(r.t));
    // U[4] (Эхо) does not answer: 4 play, a bracket of 4 without byes
    r = await press(OWNER, `trn:start:${t.id}`); assert(/4 участников, 2 раунд/.test(r.t), r.t);
    await t.reload();
    assert.strictEqual(t.status, 'running');
    assert(!(await db.TournamentEntrant.findOne({ where: { tournamentId: t.id, captainId: U[4] } })), 'the absent one is out');
    const r1 = await matchesOf(t, 1);
    assert.strictEqual(r1.length, 2); assert(r1.every((m) => m.status === 'pending' && m.aId && m.bId && m.messageId));
    assert(/Сообщить счёт/.test(JSON.stringify(ch.msgs.get(r1[0].messageId).payload.components[0].toJSON())));
  });

  await test('scores: one report waits, the same score decides the match; a tie and a stranger are refused', async () => {
    const [m] = await matchesOf(t, 1);
    const a = await captain(m.aId); const b = await captain(m.bId);
    let r = await press(a, `trn:score:${m.id}`); assert(r.i.modal, 'the form opens');
    r = await press(U[5], `trn:scoreform:${m.id}`, { mine: '3', theirs: '1' }); assert(/капитаны этого матча/.test(r.t));
    r = await press(a, `trn:scoreform:${m.id}`, { mine: '2', theirs: '2' }); assert(/Ничьих/.test(r.t));
    r = await press(a, `trn:scoreform:${m.id}`, { mine: '-1', theirs: '2' }); assert(/целые числа/.test(r.t));
    r = await press(a, `trn:scoreform:${m.id}`, { mine: '3', theirs: '1' }); assert(/Ждём/.test(r.t), r.t);
    r = await press(b, `trn:scoreform:${m.id}`, { mine: '1', theirs: '3' }); assert(/совпал/.test(r.t), r.t);
    await m.reload();
    assert(m.status === 'done' && m.winnerId === m.aId && m.score === '3:1');
    assert(/Итог:\*\* 3:1/.test(ch.msgs.get(m.messageId).content), 'the match message shows the result');
    r = await press(b, `trn:scoreform:${m.id}`, { mine: '5', theirs: '0' }); assert(/уже решён/.test(r.t));
  });

  await test('a dispute: a private thread with the captains and the judges; only a judge decides', async () => {
    const [, m] = await matchesOf(t, 1);
    const a = await captain(m.aId); const b = await captain(m.bId);
    await press(a, `trn:scoreform:${m.id}`, { mine: '2', theirs: '0' });
    let r = await press(b, `trn:scoreform:${m.id}`, { mine: '2', theirs: '1' }); assert(/не совпал/.test(r.t), r.t);
    await m.reload();
    assert.strictEqual(m.status, 'disputed');
    const th = w.channels.get(m.threadId);
    assert(th && th.type === ChannelType.PrivateThread && [a, b, OWNER].every((u) => th.added.includes(u)));
    const ask = th.sent[0];
    assert(ask.content.includes(`<@&${JROLE}>`) && ask.allowedMentions.roles[0] === JROLE && /2:0/.test(ask.content) && /1:2/.test(ask.content));
    assert.deepStrictEqual(ch.msgs.get(m.messageId).payload.components, [], 'the score button is gone');
    r = await press(a, `trn:judge:${m.id}:a`); assert(/судьи турнира/.test(r.t));
    r = await press(JUDGE, `trn:judge:${m.id}:b`); assert(/Победитель записан/.test(r.t), r.t);
    await m.reload();
    assert(m.status === 'done' && m.winnerId === m.bId && m.score === '1:2' && m.decidedBy === JUDGE, JSON.stringify(m.toJSON()));
    assert(th.archived === true, 'the thread is archived');
  });

  await test('the final: made from the winners; deciding it ends the tournament with the winner and an event', async () => {
    await t.reload();
    assert.strictEqual(t.round, 2);
    const r1 = await matchesOf(t, 1);
    const [fin] = await matchesOf(t, 2);
    assert(fin && fin.aId === r1[0].winnerId && fin.bId === r1[1].winnerId);
    assert(/Финал, матч 1/.test(ch.msgs.get(fin.messageId).content));
    await press(await captain(fin.aId), `trn:scoreform:${fin.id}`, { mine: '10', theirs: '7' });
    await press(await captain(fin.bId), `trn:scoreform:${fin.id}`, { mine: '7', theirs: '10' });
    await t.reload();
    assert(t.status === 'finished' && t.winnerId === fin.aId && t.endedAt);
    const winner = await db.TournamentEntrant.findByPk(fin.aId);
    assert(ch.sent.some((p) => /окончен\. Победитель — \*\*/.test(p.content || '') && p.content.includes(winner.name)));
    const losers = await db.TournamentEntrant.count({ where: { tournamentId: t.id, out: true } });
    assert.strictEqual(losers, 3);
    await bus.drain();
    assert(events.some((e) => e.tournamentId === t.id && e.winner === winner.name && e.userId === winner.captainId && e.guildId === G));
    const card = ch.msgs.get(t.messageId).payload;
    assert(/Турнир окончен/.test(text(card)) && text(card).includes(winner.name) && card.components.length === 0);
    assert(card.files.length === 1 && card.files[0].name === 'bracket.png', 'the bracket picture is on the card');
  });

  await test('byes: 5 entrants make a bracket of 8; the first three skip round 1; the picture is a PNG', async () => {
    const { i } = act(ADMIN); await trn.create(i, { name: 'Пятёрка', maxTeams: 8 });
    const t2 = await db.Tournament.findOne({ where: { name: 'Пятёрка' } });
    for (let k = 0; k < 5; k++) await press(U[k], `trn:regform:${t2.id}`, { name: `Игрок ${k + 1}` });
    const r = await press(ADMIN, `trn:start:${t2.id}`); assert(/5 участников, 3 раунд/.test(r.t), r.t);
    const r1 = await matchesOf(t2, 1);
    assert.strictEqual(r1.length, 4);
    assert.strictEqual(r1.filter((m) => m.status === 'done' && !m.bId && m.winnerId === m.aId).length, 3, 'three byes');
    const real = r1.find((m) => m.status === 'pending');
    assert(real && real.messageId);
    assert.strictEqual((await matchesOf(t2, 2)).length, 0, 'round 2 waits for the real match');
    await press(await captain(real.aId), `trn:scoreform:${real.id}`, { mine: '1', theirs: '0' });
    await press(await captain(real.bId), `trn:scoreform:${real.id}`, { mine: '0', theirs: '1' });
    const r2 = await matchesOf(t2, 2);
    assert(r2.length === 2 && r2.every((m) => m.status === 'pending' && m.aId && m.bId));
    const entrants = await db.TournamentEntrant.findAll({ where: { tournamentId: t2.id } });
    const png = await trn.drawBracket(t2, entrants, await matchesOf(t2), null);
    assert(Buffer.isBuffer(png) && png.slice(1, 4).toString() === 'PNG' && png.length > 2000);
    // a long name does not break the picture
    entrants[0].name = 'Очень-очень длинное название команды без пробелов';
    assert((await trn.drawBracket(t2, entrants, await matchesOf(t2), null)).length > 2000);
  });

  await test('cancel: only the organizer; a cancelled tournament takes no buttons; old ones are pruned after 30 days', async () => {
    const t2 = await db.Tournament.findOne({ where: { name: 'Пятёрка' } });
    let r = await press(U[0], `trn:cancel:${t2.id}`); assert(/только организатор/.test(r.t));
    r = await press(ADMIN, `trn:cancel:${t2.id}`); assert(/отменён/.test(r.t), r.t);
    assert.strictEqual((await t2.reload()).status, 'cancelled');
    const [m] = (await matchesOf(t2, 2));
    r = await press(await captain(m.aId), `trn:regform:${t2.id}`, { name: 'Снова' }); assert(/закрыта/.test(r.t));
    r = await press(ADMIN, `trn:cancel:${t2.id}`); assert(/уже окончен/.test(r.t));
    assert.strictEqual(await trn.prune(Date.now() + 29 * 86400000), 0);
    const n = await trn.prune(Date.now() + 31 * 86400000);
    assert(n >= 2, String(n));
    assert(!(await db.TournamentMatch.findOne({ where: { tournamentId: t2.id } })) && !(await db.TournamentEntrant.findOne({ where: { tournamentId: t2.id } })));
  });

  await test('wiring: buttons routed, the card survives a restart, a rule event, the slash command', async () => {
    assert(fs.readFileSync('bot/events/interactionCreate.js', 'utf8').includes('isTournamentComponent'));
    assert(fs.readFileSync('bot/modules/liveCards.js', 'utf8').includes("live.register('tournament'"));
    assert(fs.readFileSync('bot/events/ready.js', 'utf8').includes("require('../modules/tournaments').startJobs(client)"));
    const cc = require('../bot/modules/customCommands');
    assert(cc.EVENT_TRIGGERS['tournament.finished'] && bus.EVENTS['tournament.finished']);
    const cmd = require('../bot/commands/utility/tournament.js').data.toJSON();
    assert.strictEqual(cmd.options[0].name, 'create');
    assert.deepStrictEqual(cmd.options[0].options.map((o) => o.name), ['name', 'team_size', 'max_teams', 'judge_role']);
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: ADMIN }; n(); } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async (ids) => Object.fromEntries(ids.map((id) => [id, { name: 'Организатор' }])), getBotGuildIds: async () => new Set([G]),
    getGuildChannels: async () => [{ id: CH, name: 'турниры', type: 0 }], getGuildRoles: async () => []
  });
  stub('botBridge.js', { getClient: () => w.client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((rq, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/coordination')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;

  await test('panel: the list with the winner, the disputes and «cancel»; cancelling closes the card', async () => {
    let { i: i2 } = act(OWNER); await trn.create(i2, { name: 'Вечерний', maxTeams: 4, judgeRole: JROLE });
    const t3 = await db.Tournament.findOne({ where: { name: 'Вечерний' } });
    await press(U[0], `trn:regform:${t3.id}`, { name: 'Север' }); await press(U[1], `trn:regform:${t3.id}`, { name: 'Юг' });
    await press(OWNER, `trn:start:${t3.id}`);
    const [m] = await matchesOf(t3, 1);
    await press(await captain(m.aId), `trn:scoreform:${m.id}`, { mine: '1', theirs: '0' });
    await press(await captain(m.bId), `trn:scoreform:${m.id}`, { mine: '1', theirs: '0' });
    ({ i: i2 } = act(OWNER)); await trn.create(i2, { name: 'Дуэль', maxTeams: 4 });
    const t4 = await db.Tournament.findOne({ where: { name: 'Дуэль' } });
    await press(U[2], `trn:regform:${t4.id}`, { name: 'Запад' }); await press(U[3], `trn:regform:${t4.id}`, { name: 'Восток' });
    await press(OWNER, `trn:start:${t4.id}`);
    const [d] = await matchesOf(t4, 1);
    await press(await captain(d.aId), `trn:scoreform:${d.id}`, { mine: '2', theirs: '0' });
    await press(await captain(d.bId), `trn:scoreform:${d.id}`, { mine: '0', theirs: '2' });
    const winner = (await db.TournamentEntrant.findByPk((await t4.reload()).winnerId)).name;
    let res = await fetch(base + '/groups-tournaments'); let html = await res.text();
    assert.strictEqual(res.status, 200, html.slice(0, 400));
    for (const x of ['Дуэль', `Окончен: победил(а) ${winner}`, 'Вечерний', 'Идёт, раунд 1', 'Споров о счёте ждут судей: 1', `/groups/tournament/${t3.id}/cancel`, 'data-confirm', '#турниры', '2 из 4']) assert(html.includes(x), x);
    assert(!html.includes(`/groups/tournament/${t4.id}/cancel`), 'a finished one cannot be cancelled');
    const r = await fetch(base + `/groups/tournament/${t3.id}/cancel`, { method: 'POST', redirect: 'manual' });
    assert(/groups-tournaments/.test(r.headers.get('location')));
    assert.strictEqual((await t3.reload()).status, 'cancelled');
    assert.deepStrictEqual(ch.msgs.get(t3.messageId).payload.components, [], 'the card is closed');
    await db.Tournament.destroy({ where: {} });
    html = await (await fetch(base + '/groups-tournaments')).text();
    assert(html.includes('Турниров пока не было'));
  });

  await test('panel: the page is in the «groups» module and under the groups right', async () => {
    const M = require('../web/modules');
    const mod = M.moduleOfPage('groups-tournaments');
    assert.strictEqual(mod?.key || mod, 'groups');
    const acc = require('../web/utils/access');
    assert.deepStrictEqual(acc.scopeFor('GET', '/groups-tournaments'), ['groups.manage']);
    assert.deepStrictEqual(acc.scopeFor('POST', '/groups/tournament/3/cancel'), ['groups.manage']);
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
