// Giveaways by command: /giveaway start with a prize the bot pays out by itself (coins, crystals, a role — also for a while),
// the button, the end, a reroll that never pays twice.
process.env.DATABASE_PATH = './data/test_giveaways.sqlite';
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { PermissionFlagsBits: P } = require('discord.js');
const { makeInteraction, makeUser } = require('./mock');
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const G = '777000000000000001';

(async () => {
  const db = require('../db'); await db.init();
  const gw = require('../bot/modules/giveaways');
  const cmd = require('../bot/commands/utility/giveaway');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const s = await getOrCreateSettings(G); s.currencyName = 'монет'; s.crystalName = 'кристаллов'; await s.save();

  // a small server: roles, members, channels
  const role = (id, position, perms = 0n) => ({ id, name: id, position, managed: false, editable: true, permissions: { bitfield: perms } });
  const roles = new Map([['VIP', role('VIP', 3)], ['BOSS', role('BOSS', 9)], ['ADMIN', role('ADMIN', 2, P.Administrator)]]);
  const memberRoles = new Map(); // userId -> Set
  const mkMember = (id) => { if (!memberRoles.has(id)) memberRoles.set(id, new Set()); const set = memberRoles.get(id); return { id, roles: { cache: { has: (r) => set.has(r) }, add: async (r) => set.add(r.id || r), highest: { position: 5 } }, permissions: { has: () => true } }; };
  const posts = []; const channelSends = [];
  const channel = { id: 'CH', send: async (p) => { posts.push(p); return { id: 'MSG' + posts.length }; }, messages: { fetch: async () => ({ id: 'MSG1', edit: async () => {} }) }, permissionsFor: () => ({ has: () => true }) };
  const closed = { id: 'CLOSED', send: async (p) => { channelSends.push(p); return { id: 'X' }; }, permissionsFor: (who) => ({ has: () => who !== 'BOT' }) }; // the organiser may write there, the bot may not
  const guild = { id: G, ownerId: 'OWNER', roles: { cache: roles }, members: { fetch: async (id) => mkMember(id.user || id), me: 'BOT' }, channels: { cache: new Map([['CLOSED', closed]]) } };
  const client = { guilds: { cache: new Map([[G, guild]]) }, channels: { fetch: async () => ({ ...channel, send: async (p) => { channelSends.push(p); return {}; } }) } };
  const host = () => ({ ...mkMember('HOST'), permissions: { has: () => true } });
  const start = async (options, extra = {}) => {
    const i = makeInteraction({ subcommand: 'start', options: { duration: '1h', ...options }, guild, user: makeUser(extra.user || 'HOST'), member: extra.member || host(), channel });
    i.channelId = 'CH'; i.client = client;
    await cmd.execute(i);
    return { i, text: JSON.stringify(i._replies) };
  };
  const enter = async (g, ids) => { for (const id of ids) await db.GiveawayEntry.create({ giveawayId: g.id, userId: id }); };
  const bal = async (id) => (await db.MemberProfile.findOne({ where: { guildId: G, userId: id } }))?.balance ?? 0;

  await test('the prize options are read: coins need an amount, an amount alone means coins, a role may be for a while', async () => {
    const r = (o, member = host(), user = 'HOST') => cmd.readReward({ options: makeInteraction({ options: o }).options, guild, member, user: { id: user } });
    assert.deepStrictEqual(r({}), { reward: null });
    assert(/reward_amount/.test(r({ reward: 'coins' }).error));
    assert.deepStrictEqual(r({ reward_amount: 500 }).reward, { type: 'coins', amount: 500 });
    assert.deepStrictEqual(r({ reward: 'crystals', reward_amount: 3 }).reward, { type: 'crystals', amount: 3 });
    assert.deepStrictEqual(r({ reward_role: roles.get('VIP'), reward_time: '7d' }).reward, { type: 'role', roleId: 'VIP', seconds: 7 * 86400, roleName: 'VIP' });
    assert(/управления сервером/.test(r({ reward_role: roles.get('ADMIN') }).error), 'admin role never');
    assert(/ниже вашей/.test(r({ reward_role: roles.get('BOSS') }).error), 'above the organiser');
    assert.strictEqual(r({ reward_role: roles.get('BOSS') }, host(), 'OWNER').reward.roleId, 'BOSS', 'the owner may');
    assert(/366/.test(r({ reward_role: roles.get('VIP'), reward_time: '2y' }).error) && /reward_role/.test(r({ reward_time: '1d' }).error));
  });

  await test('/giveaway start: no prize text needed with an automatic prize; the post says what the bot will give', async () => {
    const { text } = await start({ reward: 'coins', reward_amount: 1000, winners: 2 });
    assert(text.includes('Приз бот выдаст победителям сам'), text);
    const g = await db.Giveaway.findOne({ order: [['id', 'DESC']] });
    assert(g.prize === '1 000 монет' && g.rewardType === 'coins' && g.rewardAmount === 1000 && g.winnersCount === 2, JSON.stringify(g.toJSON()));
    assert(JSON.stringify(posts.at(-1).embeds[0].toJSON()).includes('Приз выдаётся сразу: **1 000 монет**'));
    const none = await start({});
    assert(/Напишите, что разыгрываете/.test(none.text), 'nothing to give');
  });

  await test('/giveaway start in another channel: refused where the bot cannot post', async () => {
    const r = await start({ prize: 'Пицца', channel: { id: 'CLOSED' } });
    assert(/не хватает прав в <#CLOSED>: Просматривать каналы, Отправлять сообщения/.test(r.text) && !channelSends.length, r.text);
  });

  await test('the end: every winner gets the coins at once, the post says so; ending again pays nothing', async () => {
    const g = await db.Giveaway.findOne({ where: { rewardType: 'coins' } });
    await enter(g, ['A', 'B']);
    const winners = await gw.finishGiveaway(client, g);
    assert.deepStrictEqual(winners.sort(), ['A', 'B']);
    assert.strictEqual(await bal('A'), 1000); assert.strictEqual(await bal('B'), 1000);
    assert(channelSends.at(-1).content.includes('Уже начислено: 1 000 монет'), channelSends.at(-1).content);
    await gw.finishGiveaway(client, g); assert.strictEqual(await bal('A'), 1000, 'not twice');
  });

  await test('reroll: the prize moves to the new winner (taken back from the old one), no coins are created', async () => {
    await start({ reward: 'crystals', reward_amount: 5 });
    const g = await db.Giveaway.findOne({ where: { rewardType: 'crystals' } });
    await enter(g, ['C', 'D']);
    const first = await gw.finishGiveaway(client, g);
    const second = await gw.finishGiveaway(client, g, { reroll: true });
    assert(first.length === 1 && second.length === 1 && first[0] !== second[0]);
    const cr = async (id) => (await db.MemberProfile.findOne({ where: { guildId: G, userId: id } })).crystals;
    assert(await cr(first[0]) === 0 && await cr(second[0]) === 5, 'moved, not doubled');
    await g.reload(); assert.deepStrictEqual(JSON.parse(g.rewarded), [second[0]]);
  });

  await test('restart repairs approved prizes without paying a winner whose previous prize was already spent', async () => {
    const row = await db.Giveaway.create({ guildId: G, channelId: channel.id, hostId: 'HOST', prize: 'Recovery',
      endsAt: new Date(), ended: true, winners: '["PAID"]', rewardType: 'coins', rewardAmount: 100, rewarded: '["PAID"]', payable: '["PAID"]' });
    await enter(row, ['PAID', 'NEW']);
    assert.deepEqual(await gw.finishGiveaway(client, row, { reroll: true }), ['NEW']);
    await row.reload();
    assert.equal(row.payable, '[]');
    const owed = await db.Giveaway.create({ guildId: G, channelId: channel.id, hostId: 'HOST', prize: 'Owed',
      endsAt: new Date(Date.now() - 3 * 86400000), ended: true, winners: '["OWED"]', rewardType: 'coins', rewardAmount: 10, payable: '["OWED"]' });
    await gw.settleUnpaid(client);
    await gw.settleUnpaid(client);
    assert.equal(await bal('NEW'), 0);
    assert.equal(await bal('OWED'), 10);
    await owed.destroy();
  });

  await test('a failed Discord member lookup reschedules the draw and a definitive answer allows it to finish', async () => {
    const row = await db.Giveaway.create({ guildId: G, channelId: channel.id, hostId: 'HOST', prize: 'Retry',
      endsAt: new Date() });
    await enter(row, ['RETRY']);
    const original = guild.members.fetch;
    try {
      guild.members.fetch = async () => { throw Object.assign(new Error('Discord unavailable'), { status: 503 }); };
      assert.equal(await gw.finishGiveaway(client, row), null);
      await row.reload();
      assert.equal(row.ended, false);
      assert(new Date(row.retryAt).getTime() > Date.now());
      guild.members.fetch = original;
      await row.update({ retryAt: new Date(Date.now() - 10) });
      await gw.tick(client);
      await row.reload();
      assert.deepEqual(gw.parseWinners(row), ['RETRY']);
      assert.equal(row.retryAt, null);
    } finally { guild.members.fetch = original; }
  });

  await test('a role for a while: given and put on a term; a role that got admin rights meanwhile is not given', async () => {
    await start({ reward_role: roles.get('VIP'), reward_time: '3d' });
    const g = await db.Giveaway.findOne({ where: { rewardType: 'role' } });
    assert(g.prize === 'Роль «VIP» на 3 д' && g.rewardSeconds === 3 * 86400, g.prize);
    await enter(g, ['E']);
    await gw.finishGiveaway(client, g);
    assert(memberRoles.get('E').has('VIP'));
    const term = await db.TempRole.findOne({ where: { guildId: G, userId: 'E', roleId: 'VIP' } });
    assert(term && term.givenBy === `giveaway:${g.id}` && Math.abs(new Date(term.expiresAt) - Date.now() - 3 * 86400e3) < 5000);

    await start({ reward_role: roles.get('VIP') });
    const g2 = await db.Giveaway.findOne({ where: { rewardType: 'role' }, order: [['id', 'DESC']] });
    roles.get('VIP').permissions.bitfield = P.Administrator; // someone gave the role admin rights after the start
    await enter(g2, ['F']);
    await gw.finishGiveaway(client, g2);
    roles.get('VIP').permissions.bitfield = 0n;
    assert(!memberRoles.get('F')?.has('VIP') && channelSends.at(-1).content.includes('Не удалось выдать приз'), channelSends.at(-1).content);
  });

  await test('a giveaway without an automatic prize works as before', async () => {
    await start({ prize: 'Пицца' });
    const g = await db.Giveaway.findOne({ where: { prize: 'Пицца' } });
    assert(g.rewardType === null);
    await enter(g, ['G1']);
    const w = await gw.finishGiveaway(client, g);
    assert(w[0] === 'G1' && !channelSends.at(-1).content.includes('начислено') && (await bal('G1')) === 0);
  });

  await test('the button: enter, leave, a required role is checked; /giveaway list marks automatic prizes', async () => {
    await start({ prize: 'Кружка', role: roles.get('VIP') });
    const g = await db.Giveaway.findOne({ where: { prize: 'Кружка' } });
    const replies = [];
    const press = (uid, has) => gw.handleGiveawayButton({ customId: `gw:${g.id}`, guildId: G, user: { id: uid }, member: { roles: { cache: { has: () => has } } }, message: null, reply: async (p) => replies.push(JSON.stringify(p)) });
    await press('H', false); assert(replies.at(-1).includes('нужна роль'));
    await press('H', true); assert(replies.at(-1).includes('Вы участвуете') && (await db.GiveawayEntry.count({ where: { giveawayId: g.id } })) === 1);
    await press('H', true); assert(replies.at(-1).includes('вышли') && (await db.GiveawayEntry.count({ where: { giveawayId: g.id } })) === 0);
    const i = makeInteraction({ subcommand: 'list', guild, member: host() }); await cmd.execute(i);
    const list = JSON.stringify(i._replies);
    assert(list.includes('Кружка') && !list.includes('Кружка 🎁') && list.includes(gw.messageLink(g)) && list.includes('Участников: 0'));
    let choices;
    await cmd.autocomplete({
      guildId: G, member: host(), options: { getSubcommand: () => 'end', getFocused: () => String(g.id) },
      respond: async (items) => { choices = items; }
    });
    assert(choices.some(({ name, value }) => name.includes(g.prize) && value === g.id), 'the active giveaway is suggested by number');
  });

  await test('a rejected Discord post leaves no phantom giveaway', async () => {
    const broken = { id: 'BROKEN', send: async () => { throw new Error('test Discord failure'); } };
    const before = await db.Giveaway.count({ where: { guildId: G } });
    await assert.rejects(gw.publishGiveaway({ guild, user: { id: 'HOST' } }, { channel: broken, prize: 'Невидимый', durationMs: 60000, winners: 1 }), /test Discord failure/);
    assert.strictEqual(await db.Giveaway.count({ where: { guildId: G } }), before);
  });

  await test('the web panel publishes a giveaway with the same options and keeps actions scoped to the organiser', async () => {
    const path = require('node:path');
    const express = require('express');
    const channelId = '800000000000000001';
    const prizeRoleId = '800000000000000002';
    guild.channels.cache.set(channelId, { ...channel, id: channelId, type: 0 });
    roles.set(prizeRoleId, role(prizeRoleId, 2));
    const fetchMember = guild.members.fetch;
    guild.members.fetch = async (input) => (input?.user || input) === 'HOST' ? host() : fetchMember(input);
    const stub = (source, exports) => {
      const id = require.resolve(path.join('..', 'web', source));
      require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    stub('middleware/ensureGuildAccess', { ensureGuildAccess(req, res, next) {
      req.user = { id: 'HOST' };
      req.guildAccess = { manageable: req.get('x-viewer') !== 'delegate' };
      next();
    } });
    const listed = [{ id: channelId, type: 0, name: 'новости' }];
    stub('discordApi', { getGuild: async () => ({ id: G, name: 'Розыгрыши' }), getGuildChannels: async () => listed, getGuildRoles: async () => [...roles.values()], getUsers: async () => ({}) });
    const bridge = require('../web/botBridge');
    bridge.setClient(client);
    const app = express();
    app.set('view engine', 'ejs');
    app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(require('./mock').panelLanguageForTests);
    require('../web/modules');
    app.use(express.urlencoded({ extended: false }));
    app.use('/dashboard', require('../web/routes/dashboard/giveaways'));
    const server = app.listen(0);
    const url = `http://127.0.0.1:${server.address().port}/dashboard/${G}/giveaways`;
    const post = (body, viewer = 'admin') => fetch(url + '/start', {
      method: 'POST', redirect: 'manual', headers: { 'x-viewer': viewer },
      body: new URLSearchParams({ channelId, prize: 'Запуск с сайта', duration: '1h', winners: '2', ...body })
    });
    try {
      const html = await (await fetch(url)).text();
      assert(html.includes('Запустить розыгрыш') && html.includes('Активные розыгрыши') && html.includes('Завершённые розыгрыши'), html.slice(0, 1000));
      assert(!((await (await fetch(url, { headers: { 'x-viewer': 'delegate' } })).text()).includes('Запустить розыгрыш')));
      assert.strictEqual((await post({}, 'delegate')).status, 403);
      assert.strictEqual((await post({ channelId: '800000000000000099' })).status, 400);
      const invalid = await post({ reward: 'coins', amount: '0' });
      assert.strictEqual(invalid.status, 400);
      assert((await invalid.text()).includes('Запуск с сайта'), 'invalid form keeps what the organiser entered');
      const response = await post({ requiredRoleId: prizeRoleId, reward: 'role', rewardRoleId: prizeRoleId, rewardTime: '7d' });
      assert.strictEqual(response.status, 302);
      const g = await db.Giveaway.findOne({ where: { prize: 'Запуск с сайта' } });
      assert(g?.messageId && g.hostId === 'HOST' && g.winnersCount === 2 && g.rewardRoleId === prizeRoleId && g.rewardSeconds === 604800 && g.requiredRoleId === prizeRoleId);
      assert(response.headers.get('location').endsWith(`#giveaway-${g.id}`));
      assert((await (await fetch(url)).text()).includes(gw.messageLink(g)), 'overview links to the Discord message');
    } finally {
      bridge.setClient(null);
      guild.members.fetch = fetchMember;
      server.close();
    }
  });

  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
