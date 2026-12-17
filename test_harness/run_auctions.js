// Perk auctions: the checks when one is created (switched off, moderation roles, no perk, the limit), bids (the minimum, the
// author, too little money, only the leading bid held, the beaten leader paid back and told with a quick-bid button, raising
// one's own bid pays the difference, a stale button), anti-snipe, the end (the role given and the coins paid to the treasury;
// a winner who left gets the coins back; no bids), cancelling, held bids after a restart, the panel and the wiring.
process.env.DATABASE_PATH = './data/test_auctions.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000019'; const ADMIN = '300000000000000091'; const A = '300000000000000092'; const B = '300000000000000093'; const GONE = '300000000000000094';
const CH = '850000000000000031'; const ROLE = '860000000000000001'; const MODROLE = '860000000000000002'; const ADMROLE = '860000000000000003';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const { PermissionFlagsBits: P } = require('discord.js');
  const auctions = require('../bot/modules/auctions');
  const ledger = require('../bot/modules/econ/ledger');
  const bus = require('../bot/utils/domainEvents');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  const won = []; bus.on('auction.won', (e) => { won.push(e); });

  const s0 = await getOrCreateSettings(G);
  s0.economyMode = 'custom'; s0.economyFeatures = JSON.stringify({ auctions: true, treasury: true }); s0.currencyName = 'монет'; await s0.save();
  const balance = async (id) => Number((await db.MemberProfile.findOne({ where: { guildId: G, userId: id } }))?.balance || 0);
  const treasury = async () => Number((await db.GuildSettings.findOne({ where: { guildId: G }, attributes: ['treasury'], raw: true })).treasury || 0);
  for (const id of [A, B]) await ledger.give(G, id, 'balance', 1000, 'admin');

  const role = (id, perms = 0n) => ({ id, name: `r${id.slice(-1)}`, managed: false, editable: true, permissions: { bitfield: perms } });
  const roles = new Map([[ROLE, role(ROLE)], [MODROLE, role(MODROLE, P.ManageMessages)], [ADMROLE, role(ADMROLE, P.BanMembers)]]);
  const given = [];
  const memberOf = (id) => ({ id, roles: { cache: new Map(), add: async (r) => { given.push([id, r]); } } });
  const sent = []; const edits = []; const dms = [];
  const message = { id: '990000000000000001', edit: async (p) => { edits.push(p); } };
  const channel = { id: CH, send: async (p) => { sent.push(p); return message; }, messages: { fetch: async () => message } };
  const guild = { id: G, name: 'Тест', roles: { cache: roles }, members: { fetch: async (id) => { if (id === GONE) throw Object.assign(new Error('Unknown Member'), { code: 10007 }); return memberOf(id); } } };
  const client = {
    guilds: { cache: new Map([[G, guild]]) }, channels: { cache: new Map([[CH, channel]]), fetch: async () => channel },
    users: { fetch: async (id) => ({ id, send: async (p) => { dms.push([id, p]); } }) }
  };
  const text = (p) => JSON.stringify(p?.embeds?.[0]?.toJSON?.() || p?.embeds?.[0] || '') + (p?.content || '');
  const perms = (admin) => ({ has: () => admin });
  const createVia = async (opts, admin = true) => {
    const out = [];
    await auctions.create({ guild, channel, client, user: { id: ADMIN }, memberPermissions: perms(admin), reply: async (p) => { out.push(p); } }, opts);
    return text(out[0]);
  };
  const click = async (customId, userId, { inGuild = true, fields = null } = {}) => {
    const out = [];
    await auctions.handleComponent({ customId, client, guild: inGuild ? guild : null, user: { id: userId, bot: false },
      fields: fields ? { getTextInputValue: () => fields } : undefined,
      reply: async (p) => { out.push(p); }, showModal: async (m) => { out.push({ modal: m }); } });
    return out[0];
  };
  const base = { title: 'Цвет ника', startPrice: 100, step: 10, hours: 2 };

  await test('creating: rights, the section off, moderation and management roles, no perk, the limit', async () => {
    assert(/Управлять сервером/.test(await createVia({ ...base, role: roles.get(ROLE) }, false)));
    const s = await getOrCreateSettings(G); s.economyFeatures = JSON.stringify({ treasury: true }); await s.save();
    assert(/выключены/.test(await createVia({ ...base, role: roles.get(ROLE) })));
    s.economyFeatures = JSON.stringify({ auctions: true, treasury: true }); await s.save();
    assert(/права модерации/.test(await createVia({ ...base, role: roles.get(MODROLE) })));
    assert(/управления сервером/.test(await createVia({ ...base, role: roles.get(ADMROLE) })));
    assert(/что получит/.test(await createVia({ ...base })));
    assert(/Аукцион №1 открыт/.test(await createVia({ ...base, role: roles.get(ROLE) })));
    const a = await db.Auction.findByPk(1);
    assert(a.status === 'open' && a.messageId === message.id && a.roleId === ROLE);
    assert(/Цвет ника/.test(text(sent[0])) && /Стартовая цена/.test(text(sent[0])));
    assert(sent[0].components[0].components.map((c) => c.data.custom_id).join() === 'auc:ask:1,auc:custom:1');
    const p = auctions.roleRefusal(role('x', P.ModerateMembers), guild); assert(/модерации/.test(p));
  });

  await test('bids: the minimum, the author, too little money; only the leading bid is held', async () => {
    let r = await click('auc:ask:1', A);
    assert(/100/.test(text(r)) && r.components[0].components[0].data.custom_id === 'auc:place:1:100');
    await assert.rejects(auctions.bid({ guildId: G, id: 1, userId: A, amount: 99 }), /не меньше 100/);
    await assert.rejects(auctions.bid({ guildId: G, id: 1, userId: ADMIN, amount: 500 }), /Автор/);
    await assert.rejects(auctions.bid({ guildId: G, id: 1, userId: A, amount: 5000 }), /Не хватает/);
    r = await click('auc:place:1:100', A);
    assert(/ведёт/.test(text(r)), text(r));
    assert.strictEqual(await balance(A), 900);
    const held = await db.EconomyHold.findAll({ where: { toId: 'auc:1', status: 'bid' } });
    assert(held.length === 1 && held[0].fromId === A && held[0].amount === 100);
  });

  await test('outbid: the coins back at once, a private message with a quick bid; raising one\'s own pays the difference', async () => {
    const r = await click('auc:custom:1', B);
    assert(r.modal, 'a modal for an own amount');
    await click('auc:modal:1', B, { fields: '150' });
    await new Promise((res) => setTimeout(res, 20));
    assert.strictEqual(await balance(A), 1000);
    assert.strictEqual(await balance(B), 850);
    const dm = dms.find(([id]) => id === A);
    assert(dm && /перебили/.test(text(dm[1])) && dm[1].components[0].components[0].data.custom_id === 'auc:place:1:160');
    // a stale button: the price moved
    const stale = await click('auc:place:1:110', A, { inGuild: false });
    assert(/Пока вы решали/.test(text(stale)) && /160/.test(text(stale)));
    await auctions.bid({ guildId: G, id: 1, userId: B, amount: 200 });
    assert.strictEqual(await balance(B), 800);
    const a = await db.Auction.findByPk(1);
    assert(a.leaderId === B && a.price === 200 && a.bids === 3);
    assert.strictEqual(await db.EconomyHold.count({ where: { toId: 'auc:1', status: 'bid' } }), 1);
    const journal = await db.EconomyTx.findAll({ where: { guildId: G, userId: A, kind: ['auction_bid', 'auction_refund'] } });
    assert.strictEqual(journal.length, 2);
  });

  await test('anti-snipe: a bid in the last seconds moves the end', async () => {
    const now = Date.now();
    await db.Auction.update({ endsAt: new Date(now + 5000) }, { where: { id: 1 } });
    const r = await auctions.bid({ guildId: G, id: 1, userId: A, amount: 210, now });
    assert(r.extended && r.beaten === B);
    const a = await db.Auction.findByPk(1);
    assert.strictEqual(new Date(a.endsAt).getTime(), now + 60000);
    assert.strictEqual(a.extended, 1);
    await db.Auction.update({ endsAt: new Date(now + 3600000) }, { where: { id: 1 } });
    const r2 = await auctions.bid({ guildId: G, id: 1, userId: B, amount: 220, now });
    assert(!r2.extended, 'far from the end — no extension');
  });

  await test('the end: the role given, the coins to the treasury, the event; the card closed', async () => {
    const t0 = await treasury();
    await db.Auction.update({ endsAt: new Date(Date.now() - 1000) }, { where: { id: 1 } });
    await auctions.tick(client);
    const a = await db.Auction.findByPk(1);
    assert(a.status === 'ended' && a.outcome === 'won' && a.winnerId === B);
    assert(given.some(([u, r]) => u === B && r === ROLE));
    assert.strictEqual(await treasury(), t0 + 220);
    assert.strictEqual(await balance(B), 780);
    assert.strictEqual(await balance(A), 1000);
    assert.deepStrictEqual((await db.EconomyHold.findAll({ where: { toId: 'auc:1', status: 'paid' } })).map((h) => [h.fromId, h.amount]), [[B, 220]]);
    await new Promise((res) => setTimeout(res, 20));
    assert(won.length === 1 && won[0].userId === B && won[0].price === 220);
    assert(/Победитель/.test(text(edits[edits.length - 1])) && !edits[edits.length - 1].components.length);
    assert(sent.some((p) => /побеждает/.test(p.content || '')));
  });

  await test('a winner who left: the coins back, «failed»; no bids — «none»; cancel returns the bid', async () => {
    assert(/№2 открыт/.test(await createVia({ ...base, title: 'Роль', role: roles.get(ROLE), termDays: 7 })));
    await ledger.give(G, GONE, 'balance', 500, 'admin');
    await auctions.bid({ guildId: G, id: 2, userId: GONE, amount: 100 });
    assert.strictEqual(await balance(GONE), 400);
    await db.Auction.update({ endsAt: new Date(Date.now() - 1000) }, { where: { id: 2 } });
    assert.strictEqual(await auctions.finish(client, 2), 'failed');
    assert.strictEqual(await balance(GONE), 500);
    assert(/Перк выдать не удалось/.test(text(edits[edits.length - 1])));

    assert(/№3 открыт/.test(await createVia({ ...base, title: 'Пусто', note: 'Место на витрине на неделю' })));
    await db.Auction.update({ endsAt: new Date(Date.now() - 1000) }, { where: { id: 3 } });
    assert.strictEqual(await auctions.finish(client, 3), 'none');

    assert(/№4 открыт/.test(await createVia({ ...base, title: 'Отмена', note: 'Ревью проекта' })));
    await auctions.bid({ guildId: G, id: 4, userId: A, amount: 300 });
    assert.strictEqual(await balance(A), 700);
    assert.strictEqual(await auctions.cancel(client, G, 4), true);
    assert.strictEqual(await balance(A), 1000);
    assert.strictEqual(await auctions.cancel(client, G, 4), false);
    await assert.rejects(auctions.bid({ guildId: G, id: 4, userId: B, amount: 300 }), /окончены/);
  });

  await test('after a restart: a held bid of an auction that is not open goes back; duel escrows untouched', async () => {
    const a = await db.Auction.create({ guildId: G, channelId: CH, createdBy: ADMIN, title: 'Сбой', startPrice: 1, step: 1, endsAt: new Date(), status: 'ended' });
    await db.EconomyHold.create({ guildId: G, fromId: A, toId: `auc:${a.id}`, amount: 50, releaseAt: new Date(), status: 'bid' });
    await db.EconomyHold.create({ guildId: G, fromId: B, toId: 'deal:1', amount: 70, releaseAt: new Date(0), status: 'escrow' });
    assert.strictEqual(await auctions.recoverHolds(), 1);
    assert.strictEqual(await balance(A), 1050);
    await require('../bot/modules/funPvp').recoverEscrows();
    assert.strictEqual((await db.EconomyHold.findOne({ where: { toId: 'deal:1' } })).status, 'escrow', 'only pvp: escrows go back');
    assert(/Сейчас аукционов нет/.test(await auctions.listText(G)));
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: ADMIN }; n(); } });
  stub('discordApi.js', { getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({ [B]: { name: 'Борис' } }), getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [], getGuildRoles: async () => [{ id: ROLE, name: 'Цветной' }] });
  stub('botBridge.js', { getClient: () => null, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use((rq, s, n) => { s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); s.locals.fmtNum = (v) => String(v); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/economy')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const baseUrl = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;

  await test('panel: the auctions on «Сделки, коды, аукционы» with «Отменить»; the rights', async () => {
    assert(/№6 открыт/.test(await createVia({ ...base, title: 'Панель', note: 'Слот' })));
    const res = await fetch(baseUrl + '/economy-deals'); const html = await res.text();
    assert.strictEqual(res.status, 200, html.slice(0, 600));
    for (const x of ['Аукционы перков', 'Цвет ника', 'Борис', 'Роль Цветной навсегда', 'выигран', 'без ставок', '/economy-deals/auction/6/cancel', 'data-confirm']) assert(html.includes(x), x);
    const r = await fetch(baseUrl + '/economy-deals/auction/6/cancel', { method: 'POST', redirect: 'manual' });
    assert(/auctioncancel=1/.test(r.headers.get('location')), r.headers.get('location'));
    assert.strictEqual((await db.Auction.findByPk(6)).status, 'cancelled');
    assert.deepStrictEqual(require('../web/utils/access').scopeFor('POST', '/economy-deals/auction/5/cancel'), require('../web/utils/access').scopeFor('POST', '/economy-deals/3/resolve'));
  });

  await test('wiring: buttons, the start, live cards, events, the command and its names', async () => {
    const ic = fs.readFileSync('bot/events/interactionCreate.js', 'utf8');
    assert(ic.includes("require('../modules/auctions').isAuctionComponent(interaction)"));
    assert(fs.readFileSync('bot/events/ready.js', 'utf8').includes("require('../modules/auctions').start(client)"));
    assert(fs.readFileSync('bot/modules/liveCards.js', 'utf8').includes("live.register('auction'"));
    assert(bus.EVENTS['auction.won'] && require('../bot/modules/customCommands').EVENT_TRIGGERS['auction.won']);
    assert(require('../bot/utils/features').FEATURES.find((f) => f.key === 'economy').commands.includes('auction'));
    const cmd = require('../bot/commands/economy/auction').data.toJSON();
    assert.deepStrictEqual(cmd.options.map((o) => o.name), ['create', 'list', 'cancel']);
    const names = require('../i18n/commandNames');
    assert.strictEqual(names.COMMANDS.auction, 'аукцион');
    assert(require('../bot/modules/econ/config').BY_KEY.auctions.params.find((p) => p.key === 'snipeSec').def === 10);
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
