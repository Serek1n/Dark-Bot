// «Обмен рекламой»: tariffs, the showcase in the host's channel, presses (owners, young accounts, members, the daily cap
// are not counted), the advertiser paying on the join (coins within the day's budget, or exchange credit), the host paid
// after the waiting time when the person stayed and the advertiser paid back when he left; Q, V, D; the panel.
process.env.DATABASE_PATH = './data/test_community_ads.sqlite';
process.env.BOT_OWNER_IDS = '700000000000000001';
process.env.WEB_BASE_URL = 'https://dark.example';
const path = require('path');
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => n() });
stub('discordApi.js', { getBotGuildIds: async () => [], getGuildChannels: async () => [{ id: '810000000000000001', name: 'реклама', type: 0 }], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'Сервер', icon: null }), getUsers: async () => ({}), botApi: {} });
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

(async () => {
  const db = require('../db'); await db.init();
  const cm = require('../bot/modules/communities');
  const ads = require('../bot/modules/communityAds');
  const coins = require('../bot/modules/darkCoins');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const fails = async (f, re) => { try { await f(); } catch (e) { assert(re.test(e.message), e.message); return; } throw new Error('did not fail'); };
  const OWNER = '700000000000000001';
  const ADM = { H: '700000000000000011', A: '700000000000000012', B: '700000000000000013', C: '700000000000000014', X: '700000000000000015' };
  const U = ['700000000000000101', '700000000000000102', '700000000000000103', '700000000000000104', '700000000000000105'];
  const NEWBIE = String((BigInt(Date.now() - 1420070400000) << 22n) + 1n);
  const G = { H: '800000000000000001', A: '800000000000000002', B: '800000000000000003', C: '800000000000000004', X: '800000000000000005' };
  const CH = '810000000000000001';
  const members = Object.fromEntries(Object.values(G).map((g) => [g, new Set()]));
  const sent = []; const deleted = [];
  let msgId = 900000000000000000n;
  const guild = (id) => ({ id, name: 'S', memberCount: 150, icon: null, ownerId: '1', nsfwLevel: 0, members: { me: {}, fetch: async (u) => { if (!members[id].has(String(u))) throw Object.assign(new Error('Unknown Member'), { code: 10007 }); return { id: u }; } },
    channels: { cache: new Map([[CH, { id: CH, send: async (m) => { sent.push({ guild: id, m }); return { id: String(++msgId) }; }, messages: { delete: async (x) => { deleted.push(x); } }, permissionsFor: () => ({ has: () => true }) }]]) } });
  const guilds = new Map(Object.values(G).map((g) => [g, guild(g)]));
  require('../web/botBridge').setClient({ guilds: { cache: guilds }, isReady: () => true });
  cm.verifyInvite = async () => ({ name: null });
  await cm.setPlatform(OWNER, { premoderation: false });
  const form = (n, cats) => ({ name: 'Сервер ' + n, shortDesc: 'Сообщество для теста номер ' + n, categories: cats, inviteUrl: 'https://discord.gg/inv' + n });
  const C = {};
  for (const [k, cats] of [['H', ['gaming', 'social']], ['A', ['gaming']], ['B', ['gaming', 'memes']], ['C', ['music']], ['X', ['gaming']]]) {
    await cm.save(G[k], ADM[k], form(k, cats));
    C[k] = await db.Community.findOne({ where: { guildId: G[k] } });
  }
  await C.X.update({ ownerId: ADM.H }); // X belongs to the host's owner: never shown on his own server
  const H = 3600000;
  let now = new Date();
  const s = await ads.settings();

  await test('the plan: a published card, a channel for a host, at most three categories; the start credit once', async () => {
    await fails(() => ads.savePlan(G.H, ADM.H, { tariff: 'standard' }), /Выберите канал/);
    await fails(() => ads.savePlan(G.H, ADM.H, { tariff: 'standard', channelId: '810000000000000999' }), /Канал не найден/);
    await fails(() => ads.savePlan(G.H, ADM.H, { tariff: 'standard', channelId: CH, categories: ['gaming', 'social', 'music', 'art'] }), /не больше трёх/);
    await fails(() => ads.savePlan(G.H, ADM.H, { tariff: 'nope', buyBudget: -5 }), /Бюджет/);
    await fails(() => ads.savePlan('800000000000000099', ADM.H, { tariff: 'exchange', channelId: CH }), /Сначала добавьте/);
    let p = await ads.savePlan(G.H, ADM.H, { tariff: 'standard', channelId: CH, categories: ['gaming'], buyFree: 'on' });
    eq(p.credit, s.starterCredit, 'start credit'); eq(p.tariff, 'standard', 'tariff');
    p = await ads.savePlan(G.H, ADM.H, { tariff: 'standard', channelId: CH, categories: ['gaming'], buyFree: 'on' });
    eq(p.credit, s.starterCredit, 'given once');
    assert(p.deficit >= ads.FLOOR && p.deficit <= 0.9 && p.quality > 0 && p.quality <= 1, JSON.stringify(p.get()));
    await ads.savePlan(G.B, ADM.B, { tariff: 'exchange', channelId: CH, buyFree: 'on' });
    await ads.savePlan(G.A, ADM.A, { tariff: 'off', buyBudget: 60 }); // an advertiser only, for coins
    await ads.savePlan(G.C, ADM.C, { tariff: 'exchange', channelId: CH, buyFree: 'on' }); // music: does not fit the host
    await ads.savePlan(G.X, ADM.H, { tariff: 'exchange', channelId: CH, buyFree: 'on' });
    eq((await ads.planOf(C.A.id)).credit, 0, 'no start credit without hosting');
    await C.C.update({ status: 'hidden' });
    await fails(() => ads.savePlan(G.C, ADM.C, { tariff: 'exchange', channelId: CH }), /опубликована/);
    await C.C.update({ status: 'published' });
  });

  await test('the showcase: a paid ad and an exchange ad of the host\'s categories; not its owner\'s other server, not other categories', async () => {
    await coins.grant({ actorId: OWNER, userId: coins.guildWallet(G.A), amount: 100, note: 't', opKey: 'ads-t1' });
    sent.length = 0;
    const posted = await ads.postDue(now);
    const mine = sent.filter((x) => x.guild === G.H);
    eq(mine.length, 1, 'one post on the host');
    const ids = mine[0].m.components[0].components.map((b) => b.data.custom_id);
    assert(ids.includes(`cmad:${C.H.id}:${C.A.id}:p`) && ids.includes(`cmad:${C.H.id}:${C.B.id}:f`), ids.join());
    assert(!ids.some((x) => x.includes(`:${C.X.id}:`) || x.includes(`:${C.C.id}:`)), 'not shown: ' + ids.join());
    assert(/Реклама/.test(JSON.stringify(mine[0].m.embeds)), 'marked as an ad');
    assert(posted >= 1, 'posted');
    eq(await ads.postDue(new Date(now.getTime() + H)), 0, 'not again within 12 hours');
    const st = await ads.statSums(C.H.id, 14, now); eq(st.hostPosts, 1, 'posts'); eq(st.hostShows, 2, 'shows');
    // the next post removes the old one
    await ads.postDue(new Date(now.getTime() + 13 * H));
    assert(deleted.length >= 1, 'the old showcase removed');
    // a server whose wallet is empty is not shown for coins
    const ctx = await ads._test.context();
    const hp = await ads.planOf(C.H.id);
    const paid = await ads.candidates(C.H.get({ plain: true }), hp, 'paid', ctx, now);
    eq(paid.map((x) => x.c.id).join(), String(C.A.id), 'A only');
  });

  await test('presses: the owners, young accounts and members are not counted; one person once per advertised server', async () => {
    const r1 = await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: U[0] }, now);
    assert(r1.counted, 'counted');
    eq((await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: U[0] }, now)).why, 'again', 'twice');
    eq((await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: ADM.H }, now)).why, 'owner', 'host owner');
    eq((await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: ADM.A }, now)).why, 'owner', 'advertiser owner');
    eq((await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: NEWBIE }, now)).why, 'young', 'young');
    members[G.A].add(U[4]);
    eq((await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: U[4] }, now)).why, 'member', 'already there');
    const st = await ads.statSums(C.H.id, 14, now); eq(st.hostClicks, 1, 'clicks'); eq(st.hostRefused, 3, 'refused');
  });

  await test('paid: charged on the join, the host paid after the waiting time if he stayed; the day\'s budget is kept', async () => {
    members[G.A].add(U[0]);
    const start = await coins.balanceOf(coins.guildWallet(G.A)); const hostStart = await coins.balanceOf(coins.guildWallet(G.H));
    const row = await ads.onMemberJoined(G.A, U[0], now);
    eq(row.status, 'joined', 'joined');
    eq(await coins.balanceOf(coins.guildWallet(G.A)), start - s.paidPrice, 'charged');
    eq((await ads.settle(new Date(now.getTime() + 10 * H))).settled, 0, 'waits');
    const api = guilds.get(G.A).members;
    const fetchMember = api.fetch;
    api.fetch = async () => { throw Object.assign(new Error('offline'), { code:'ECONNRESET' }); };
    try {
      const delayed = await ads.settle(new Date(now.getTime() + 80 * H));
      eq(delayed.settled + delayed.refunded, 0, 'a network failure leaves settlement pending');
      eq(await coins.balanceOf(coins.guildWallet(G.H)), hostStart, 'nothing paid on failure');
    } finally { api.fetch = fetchMember; }
    const plan = await ads.planOf(C.H.id);
    const r = await ads.settle(new Date(now.getTime() + 80 * H));
    eq(r.settled, 1, 'settled');
    eq(await coins.balanceOf(coins.guildWallet(G.H)), hostStart + Math.floor(s.paidPrice * ads.shareOf('paid', plan.quality)), 'host paid its share');
    // budget 60 a day: the second paid join today is the last one; the third is refused
    await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: U[1] }, now); members[G.A].add(U[1]);
    eq((await ads.onMemberJoined(G.A, U[1], now)).status, 'joined', 'second');
    await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: U[2] }, now); members[G.A].add(U[2]);
    const third = await ads.onMemberJoined(G.A, U[2], now);
    eq(third.status, 'rejected', 'over the budget'); assert(/бюджет/.test(third.note), third.note);
    eq(await coins.balanceOf(coins.guildWallet(G.A)), start - 2 * s.paidPrice, 'not charged');
    // he leaves before the waiting time is over: the advertiser gets it back
    members[G.A].delete(U[1]);
    await ads.settle(new Date(now.getTime() + 80 * H));
    eq(await coins.balanceOf(coins.guildWallet(G.A)), start - s.paidPrice, 'refunded');
    eq((await db.PromoJoin.findOne({ where: { targetId: C.A.id, userId: U[1] } })).status, 'refunded', 'refunded row');
  });

  await test('paid: the host\'s wallet is frozen — the advertiser gets the price back once, the host nothing', async () => {
    const who = '700000000000000107'; const at = new Date(now.getTime() + 25 * H); // the next day: a fresh budget
    const start = await coins.balanceOf(coins.guildWallet(G.A)); const hostStart = await coins.balanceOf(coins.guildWallet(G.H));
    assert((await ads.press({ hostId: C.H.id, targetId: C.A.id, market: 'paid', userId: who }, at)).counted, 'counted'); members[G.A].add(who);
    eq((await ads.onMemberJoined(G.A, who, at)).status, 'joined', 'joined');
    eq(await coins.balanceOf(coins.guildWallet(G.A)), start - s.paidPrice, 'charged');
    await coins.setFrozen(OWNER, coins.guildWallet(G.H), true);
    const later = new Date(at.getTime() + 80 * H);
    try {
      const runs = await Promise.all([ads.settle(later), ads.settle(later)]);
      eq(runs.reduce((n, r) => n + r.refunded, 0), 1, 'refunded once'); eq(runs.reduce((n, r) => n + r.settled, 0), 0, 'not settled');
    } finally { await coins.setFrozen(OWNER, coins.guildWallet(G.H), false); }
    await ads.settle(later);
    eq(await coins.balanceOf(coins.guildWallet(G.A)), start, 'the price is back'); eq(await coins.balanceOf(coins.guildWallet(G.H)), hostStart, 'the host got nothing');
    eq((await db.PromoJoin.findOne({ where: { targetId: C.A.id, userId: who } })).status, 'refunded', 'closed');
  });

  await test('free: exchange credit is spent on the join and earned by the host; back when he leaves; no credit — no charge', async () => {
    const before = (await ads.planOf(C.B.id)).credit; const hostBefore = (await ads.planOf(C.H.id)).credit;
    await ads.press({ hostId: C.H.id, targetId: C.B.id, market: 'free', userId: U[3] }, now); members[G.B].add(U[3]);
    await ads.onMemberJoined(G.B, U[3], now);
    eq((await ads.planOf(C.B.id)).credit, before - s.freePrice, 'spent');
    await ads.settle(new Date(now.getTime() + 80 * H));
    const q = (await ads.planOf(C.H.id)).quality;
    eq((await ads.planOf(C.H.id)).credit, hostBefore + Math.floor(s.freePrice * ads.shareOf('free', q)), 'the host earned credit');
    // another one who leaves: B gets it back
    await ads.press({ hostId: C.H.id, targetId: C.B.id, market: 'free', userId: U[2] }, now); members[G.B].add(U[2]);
    await ads.onMemberJoined(G.B, U[2], now); members[G.B].delete(U[2]);
    await ads.settle(new Date(now.getTime() + 80 * H));
    eq((await ads.planOf(C.B.id)).credit, before - s.freePrice, 'back');
    await (await ads.planOf(C.B.id)).update({ credit: 5 });
    await ads.press({ hostId: C.H.id, targetId: C.B.id, market: 'free', userId: U[4] }, now); members[G.B].add(U[4]);
    eq((await ads.onMemberJoined(G.B, U[4], now)).status, 'rejected', 'no credit');
    eq((await ads.planOf(C.B.id)).credit, 5, 'untouched');
  });

  await test('free: two join events of one press charge once; two settlements at once pay the host once', async () => {
    const who = '700000000000000106';
    await (await ads.planOf(C.B.id)).update({ credit: 1000 });
    const hostBefore = (await ads.planOf(C.H.id)).credit;
    const p = await ads.press({ hostId: C.H.id, targetId: C.B.id, market: 'free', userId: who }, now);
    assert(p.counted, 'counted: ' + p.why); members[G.B].add(who);
    const both = await Promise.all([ads.onMemberJoined(G.B, who, now), ads.onMemberJoined(G.B, who, now)]);
    eq(both.filter(Boolean).length, 1, 'one of the two events takes the press');
    eq((await ads.planOf(C.B.id)).credit, 1000 - s.freePrice, 'charged once');
    const at = new Date(now.getTime() + 80 * H);
    const runs = await Promise.all([ads.settle(at), ads.settle(at), ads.settle(at)]);
    eq(runs.reduce((n, r) => n + r.settled, 0), 1, 'settled once');
    const q = (await ads.planOf(C.H.id)).quality;
    eq((await ads.planOf(C.H.id)).credit, hostBefore + Math.floor(s.freePrice * ads.shareOf('free', q)), 'the host earned once');
    eq((await db.PromoJoin.findOne({ where: { targetId: C.B.id, userId: who } })).status, 'settled', 'closed');
  });

  await test('a press is kept a day; a join after that pays nothing', async () => {
    const later = new Date(now.getTime() + 2 * 3600000);
    await ads.press({ hostId: C.B.id, targetId: C.H.id, market: 'free', userId: U[0] }, later);
    await ads.settle(new Date(later.getTime() + 25 * H));
    eq((await db.PromoJoin.findOne({ where: { targetId: C.H.id, userId: U[0] } })).status, 'expired', 'expired');
    members[G.H].add(U[0]);
    eq(await ads.onMemberJoined(G.H, U[0], new Date(later.getTime() + 26 * H)), null, 'nothing');
  });

  await test('Q, V and D: in range, D never below the floor without Support Pack; a better server is shown more often', async () => {
    await ads.scoreAll(new Date(), { force: true });
    for (const k of ['H', 'A', 'B']) {
      const p = await ads.planOf(C[k].id);
      assert(p.deficit >= ads.FLOOR && p.deficit <= 0.9 && p.value >= 0 && p.value <= 1, k + JSON.stringify(p.get()));
    }
    eq((await ads.planOf(C.A.id)).quality, null, 'no Q without hosting');
    const parts = JSON.parse((await ads.planOf(C.H.id)).parts);
    assert(['retention', 'relevance', 'visibility', 'reciprocity', 'honesty', 'marks', 'votes', 'stay'].every((k) => typeof parts[k] === 'number'), JSON.stringify(parts));
    // weights follow the deficit
    await (await ads.planOf(C.B.id)).update({ deficit: 0.4, credit: 500 }); await (await ads.planOf(C.X.id)).update({ deficit: 0.9 });
    const ctx = await ads._test.context();
    const free = await ads.candidates(C.H.get({ plain: true }), await ads.planOf(C.H.id), 'free', ctx, now);
    const w = Object.fromEntries(free.map((x) => [x.c.id, x.w]));
    assert(w[C.B.id] > 0 && !(C.X.id in w), JSON.stringify(w));
  });

  await test('the panel: the plan form, its numbers and the platform prices', async () => {
    const o = await ads.overview(G.H);
    assert(o.plan && o.money.earnedCoins > 0 && o.money.broughtJoins >= 2, JSON.stringify(o.money));
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
    app.use((q, r, nx) => { q.user = { id: ADM.H, username: 'h' }; q.isAuthenticated = () => true; q.access = { full: true, scopes: new Set(), reason: 'owner' }; r.locals.user = q.user; r.locals.guilds = []; r.locals.access = { full: true, scopes: [] }; nx(); });
    app.use('/dashboard', require('../web/routes/dashboard'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    try {
      const html = await (await fetch(`${base}/dashboard/${G.H}/community`)).text();
      assert(/Обмен рекламой/.test(html) && /name="tariff"/.test(html) && /кредит обмена/i.test(html), 'the block: ' + html.slice(0, 600));
      assert(/data-ad-power>\d+%</.test(html) && /сила продвижения/.test(html), 'the deficit shown');
      const r = await fetch(`${base}/dashboard/${G.H}/community/ads`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ tariff: 'exchange', channelId: CH, categories: 'gaming', buyBudget: '0' }) });
      assert(/done=ads/.test(r.headers.get('location') || ''), r.headers.get('location'));
      eq((await ads.planOf(C.H.id)).tariff, 'exchange', 'saved');
      const bad = await fetch(`${base}/dashboard/${G.H}/community/ads`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ tariff: 'standard' }) });
      assert(/err=/.test(bad.headers.get('location') || ''), 'an error is shown');
    } finally { srv.close(); }
    await fails(() => ads.setSettings(ADM.H, { paidPrice: 5 }), /владелец платформы/);
    await fails(() => ads.setSettings(OWNER, { paidPrice: 0 }), /пределов/);
    eq((await ads.setSettings(OWNER, { paidPrice: 45 })).paidPrice, 45, 'price set');
  });

  await test('removing the card removes its plan and statistics; the person\'s data lists his presses', async () => {
    const ud = require('../bot/modules/userData');
    const ex = await ud.exportData(U[3]);
    if (ex) assert(JSON.stringify(ex).includes('PromoJoin'), 'export has the presses');
    await cm.remove(G.C);
    eq(await db.PromoPlan.count({ where: { communityId: C.C.id } }), 0, 'plan gone');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
