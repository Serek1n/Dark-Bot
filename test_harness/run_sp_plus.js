// Support Pack+: its orders in rubles and the month for DARK Coins, the markup of an SP+ host on paid shows, the bid of an
// advertiser and the auction of the paid places of the SP tariffs; SP-tags — proposed by owners with Support Pack, checked by
// the platform or a vote of SP+ owners, merged by stem, the level = min(quality ceiling, stake), the stake partly back when
// taken off; the catalog search by a tag, the pages (the panel, /support-pack/tags, the platform's queue).
process.env.DATABASE_PATH = './data/test_sp_plus.sqlite';
process.env.BOT_OWNER_IDS = '700000000000000001';
process.env.WEB_BASE_URL = 'https://dark.example';
delete process.env.PLATEGA_MERCHANT_ID; delete process.env.PLATEGA_SECRET;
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
  const sp = require('../bot/modules/supportPack');
  const rub = require('../bot/modules/rubShop');
  const coins = require('../bot/modules/darkCoins');
  const T = require('../bot/modules/spTags');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const fails = async (f, re) => { try { await f(); } catch (e) { assert(re.test(e.message), e.message); return; } throw new Error('did not fail'); };
  const OWNER = '700000000000000001';
  const ADM = { H: '700000000000000011', A: '700000000000000012', B: '700000000000000013', D: '700000000000000014', E: '700000000000000015', F: '700000000000000016' };
  const G = { H: '800000000000000001', A: '800000000000000002', B: '800000000000000003', D: '800000000000000004' };
  const VOTERS = ['700000000000000021', '700000000000000022', '700000000000000023', '700000000000000024'];
  const CH = '810000000000000001';
  const DAY = 86400000;
  const guild = (id) => ({ id, name: 'S', memberCount: 150, icon: null, ownerId: '1', nsfwLevel: 0, client: { guilds: { fetch: async () => null } }, members: { me: {}, fetch: async () => { throw Object.assign(new Error('Unknown Member'), { code: 10007 }); } },
    channels: { cache: new Map([[CH, { id: CH, send: async () => ({ id: String(Date.now()) }), messages: { delete: async () => {} }, permissionsFor: () => ({ has: () => true }) }]]) } });
  require('../web/botBridge').setClient({ guilds: { cache: new Map(Object.values(G).map((g) => [g, guild(g)])) }, isReady: () => true });
  cm.verifyInvite = async () => ({ name: null });
  await cm.setPlatform(OWNER, { premoderation: false });
  const C = {};
  for (const k of Object.keys(G)) {
    await cm.save(G[k], ADM[k], { name: 'Сервер ' + k, shortDesc: 'Сообщество для теста номер ' + k, categories: ['gaming'], inviteUrl: 'https://discord.gg/inv' + k });
    C[k] = await db.Community.findOne({ where: { guildId: G[k] } });
  }

  await test('SP+ in rubles: a month and a year extend Support Pack and SP+ together; a chargeback takes SP+ back too', async () => {
    const q = await rub.quote({ pkg: 'spp_month' });
    eq(q.amount, 399, 'month price'); eq((await rub.quote({ pkg: 'spp_year' })).amount, 3990, 'year price');
    const o = await db.RubOrder.create({ userId: ADM.H, packageKey: 'spp_month', coins: 0, amount: q.amount, transactionId: 'tx-spp-1' });
    eq(await rub.applyStatus(o, { status: 'CONFIRMED', amount: q.amount, currency: 'RUB', transactionId: 'tx-spp-1' }), 'paid', 'paid');
    let st = await sp.status(ADM.H);
    assert(st.active && st.plus && Math.abs(new Date(st.plusUntil) - new Date(st.until)) < 1000, JSON.stringify(st));
    eq((await sp.tiersOf([ADM.H])).get(ADM.H), 'plus', 'tier');
    const y = await db.RubOrder.create({ userId: ADM.H, packageKey: 'spp_year', coins: 0, amount: 3990, transactionId: 'tx-spp-2' });
    await rub.applyStatus(y, { status: 'CONFIRMED', amount: 3990, currency: 'RUB', transactionId: 'tx-spp-2' });
    st = await sp.status(ADM.H); eq(st.rubMonths, 13, 'thirteen months');
    await y.reload(); await rub.applyStatus(y, { status: 'CHARGEBACKED', transactionId: 'tx-spp-2' });
    st = await sp.status(ADM.H);
    assert(st.plus && Math.abs(new Date(st.plusUntil) - Date.now() - 30 * DAY) < 60000, 'SP+ back to a month: ' + JSON.stringify(st));
    // a plain Support Pack month later does not make SP+ longer
    await sp.extend(ADM.H, 1, 'rub');
    st = await sp.status(ADM.H);
    assert(new Date(st.until) - new Date(st.plusUntil) > 29 * DAY, 'Support Pack is longer than SP+');
  });

  await test('SP+ for DARK Coins costs coinPlusMonth; a gift of SP+ by the platform', async () => {
    await coins.grant({ actorId: OWNER, userId: ADM.H, amount: 10000, note: 't', opKey: 'spp-t1' });
    const before = await coins.balanceOf(ADM.H);
    eq((await sp.buyWithCoins(ADM.H, 'kp1', { plus: true })).duplicate, false, 'bought');
    eq(await coins.balanceOf(ADM.H), before - sp.DEFAULTS.coinPlusMonth, 'charged the SP+ price');
    await sp.grant(OWNER, ADM.A, 2, { plus: true });
    await sp.grant(OWNER, ADM.B, 2);
    eq((await sp.tiersOf([ADM.A, ADM.B])).get(ADM.A), 'plus', 'gift of SP+');
    eq((await sp.tiersOf([ADM.A, ADM.B])).get(ADM.B), 'active', 'gift of Support Pack');
    for (const v of VOTERS) await sp.grant(OWNER, v, 1, { plus: true });
  });

  await test('the markup: only with SP+, 0–50 %; the host price grows with it; an advertiser with a lower bid is not shown there', async () => {
    await fails(() => ads.savePlan(G.B, ADM.B, { tariff: 'partner', channelId: CH, markup: 10 }), /только с Support Pack\+/);
    await fails(() => ads.savePlan(G.H, ADM.H, { tariff: 'showcase', channelId: CH, markup: 80 }), /от 0 до 50/);
    const p = await ads.savePlan(G.H, ADM.H, { tariff: 'showcase', channelId: CH, markup: 20 });
    eq(p.markup, 20, 'stored');
    const s = await ads.settings();
    eq(ads.hostPrice(p, s, 'plus'), Math.round(s.paidPrice * 1.2), 'price with the markup');
    eq(ads.hostPrice(p, s, 'active'), s.paidPrice, 'no markup without SP+');
    const o = await ads.overview(G.H);
    eq(o.price, Math.round(s.paidPrice * 1.2), 'overview price'); eq(o.maxCats, ads.MAX_CATS_PLUS, 'ten categories with SP+');
    for (const k of ['A', 'B', 'D']) {
      await coins.grant({ actorId: OWNER, userId: coins.guildWallet(G[k]), amount: 5000, note: 't', opKey: 'spp-w' + k });
      await ads.savePlan(G[k], ADM[k], { tariff: 'standard', channelId: CH, categories: ['gaming'], buyPaid: 'on', buyBudget: 1000 });
    }
    await fails(() => ads.savePlan(G.A, ADM.A, { tariff: 'standard', channelId: CH, bid: 200000 }), /от 0 до 100 000/);
    await ads.savePlan(G.A, ADM.A, { tariff: 'standard', channelId: CH, categories: ['gaming'], buyPaid: 'on', buyBudget: 1000, bid: Math.round(s.paidPrice * 1.5) });
    eq(ads.maxBid(await ads.planOf(C.A.id), s), Math.round(s.paidPrice * 1.5), 'the bid');
    eq(ads.maxBid(await ads.planOf(C.B.id), s), s.paidPrice, 'no bid — the platform price');
    const ctx = await ads._test.context();
    const paid = await ads.candidates(C.H.get({ plain: true }), await ads.planOf(C.H.id), 'paid', ctx);
    assert(paid.some((x) => x.c.id === C.A.id) && !paid.some((x) => x.c.id === C.B.id), 'only those who pay the markup: ' + paid.map((x) => x.c.name));
  });

  await test('the auction: by bid × (0.5 + V); the winner pays just enough to stay ahead, never below the host price or above its bid', async () => {
    const s = { paidPrice: 10 };
    const mk = (id, bid, value) => ({ c: { id }, plan: { bid, value } });
    const won = ads.auction([mk(1, 30, 0.5), mk(2, 20, 0.5), mk(3, 12, 0.5)], 2, 12, s);
    eq(won.length, 2, 'two places');
    eq(won[0].x.c.id, 1, 'the highest first'); eq(won[0].price, 21, 'pays to beat the second (20 → 21)');
    eq(won[1].x.c.id, 2, 'second'); eq(won[1].price, 13, 'beats the third (12 → 13)');
    const one = ads.auction([mk(1, 30, 0.5)], 1, 12, s);
    eq(one[0].price, 12, 'alone: the host price');
    // quality counts: a lower bid with a better server wins
    const q = ads.auction([mk(1, 20, 0), mk(2, 15, 1)], 1, 10, s);
    eq(q[0].x.c.id, 2, '15 × 1.5 beats 20 × 0.5'); eq(q[0].price, 10, 'the floor: 20 × 0.5 / 1.5 = 6 → 7, at least 10');
    eq(ads.AUCTION_MIN, 3, 'the auction starts at three advertisers');
  });

  await test('SP-tags: normalize, stem, only with Support Pack; a new tag waits, a similar one is the same tag; limits', async () => {
    eq(T.normalize('  Аниме!!  Ёлки '), 'аниме елки', 'normalize');
    eq(T.normalize('a'), null, 'too short');
    eq(T.stem('мемы'), T.stem('мем'), 'stem');
    await fails(() => T.add(G.D, ADM.D, 'аниме'), /только с Support Pack/);
    const r = await T.add(G.B, ADM.B, 'Мемы');
    assert(r.created && r.tag.status === 'pending' && r.tag.name === 'мемы', JSON.stringify(r));
    const same = await T.add(G.H, ADM.H, 'мем');
    assert(!same.created && same.tag.id === r.tag.id, 'the same stem → the same tag');
    await fails(() => T.add(G.H, ADM.H, 'мемы'), /уже есть/);
    await fails(() => T.add(G.B, ADM.B, '!'), /от 2 до 24/);
    for (const n of ['аниме', 'майнкрафт']) await T.add(G.B, ADM.B, n);
    await fails(() => T.add(G.B, ADM.B, 'музыка'), /не больше 3 \(с Support Pack\+ — до 6\)/);
    // a week: at most five new tags by one person
    for (const n of ['арт', 'кино', 'игры']) await T.add(G.H, ADM.H, n);
    for (const n of ['спорт', 'книги']) await T.add(G.H, ADM.H, n); // SP+: up to six on the server
    await fails(() => T.add(G.H, ADM.H, 'танцы'), /не больше 6\./);
    await T.removeOwn(G.H, (await db.SpTag.findOne({ where: { name: 'спорт' } })).id);
    await fails(() => T.add(G.H, ADM.H, 'танцы'), /не больше 5 в неделю/);
  });

  await test('SP-tags: SP+ owners vote (not on their own tag), enough votes settle it; the platform accepts, rejects, merges', async () => {
    const memes = await db.SpTag.findOne({ where: { name: 'мемы' } });
    await fails(() => T.vote(ADM.B, memes.id, true), /Support Pack\+/);
    const art = await db.SpTag.findOne({ where: { name: 'арт' } });
    await fails(() => T.vote(ADM.H, art.id, true), /свой тег/);
    await T.vote(VOTERS[0], memes.id, true); await T.vote(VOTERS[1], memes.id, true);
    eq((await memes.reload()).status, 'pending', 'two votes are not enough');
    await T.vote(VOTERS[1], memes.id, true); // the same vote again changes nothing
    const t = await T.vote(VOTERS[2], memes.id, true);
    eq(t.status, 'approved', 'three ahead → accepted'); eq(t.decidedBy, 'vote', 'by the vote');
    const kino = await db.SpTag.findOne({ where: { name: 'кино' } });
    for (const v of VOTERS.slice(0, 3)) await T.vote(v, kino.id, false);
    eq((await kino.reload()).status, 'rejected', 'three against → turned down');
    eq(await db.SpTagLink.count({ where: { tagId: kino.id } }), 0, 'its links are gone');
    await fails(() => T.add(G.B, ADM.B, 'кино'), /не принят/);
    await fails(() => T.decide(ADM.H, memes.id, 'approve'), /владелец платформы/);
    const anime = await db.SpTag.findOne({ where: { name: 'аниме' } });
    eq((await T.decide(OWNER, anime.id, 'approve')).status, 'approved', 'accepted by the platform');
    const games = await db.SpTag.findOne({ where: { name: 'игры' } });
    await fails(() => T.decide(OWNER, games.id, 'merge', 'нет-такого'), /другой существующий/);
    await T.decide(OWNER, games.id, 'merge', 'аниме');
    eq((await games.reload()).status, 'merged', 'merged'); eq(games.mergedInto, anime.id, 'into');
    assert(await db.SpTagLink.findOne({ where: { communityId: C.H.id, tagId: anime.id } }), 'the link moved');
    eq((await T.findTag('игры')).id, anime.id, 'the merged name finds the tag it went into');
    eq((await T.pending()).map((x) => x.name).join(','), 'майнкрафт,арт,спорт,книги', 'still waiting');
  });

  await test('SP-tags: the level is min(quality ceiling, stake); the stake from the server wallet; 80 % back when taken off', async () => {
    const memes = await db.SpTag.findOne({ where: { name: 'мемы' } });
    eq(T.stakeLevel(0), 1, 'no stake — level 1'); eq(T.stakeLevel(300), 3, '300 → 3'); eq(T.stakeLevel(5000), 5, 'max');
    eq(T.ceilingOf(null, 'active'), 3, 'unknown value 0.5 → 3'); eq(T.ceilingOf(1, 'active'), 4, 'Support Pack: at most 4'); eq(T.ceilingOf(1, 'plus'), 5, 'SP+: 5');
    eq(T.ceilingOf(0, 'plus'), 2, 'a weak server with SP+'); eq(T.ceilingOf(0.9, null), 0, 'without Support Pack — none');
    const mc = await db.SpTag.findOne({ where: { name: 'майнкрафт' } });
    await fails(() => T.stake(G.B, ADM.B, mc.id, 100, 'k0'), /когда тег принят/);
    const before = await coins.balanceOf(coins.guildWallet(G.B));
    eq((await T.stake(G.B, ADM.B, memes.id, 700, 'k1')).duplicate, false, 'staked');
    eq((await T.stake(G.B, ADM.B, memes.id, 700, 'k1')).duplicate, true, 'one form — once');
    eq(await coins.balanceOf(coins.guildWallet(G.B)), before - 700, 'from the server wallet');
    await (await ads.planOf(C.B.id)).update({ value: 1 });
    let tags = await T.tagsOf(C.B.id);
    const m = tags.find((x) => x.name === 'мемы');
    eq(m.level, 4, 'stake opens 4, the ceiling of Support Pack is 4'); eq(m.ceiling, 4, 'ceiling');
    await (await ads.planOf(C.B.id)).update({ value: 0.3 });
    tags = await T.tagsOf(C.B.id);
    eq(tags.find((x) => x.name === 'мемы').level, 2, 'a weaker server: the ceiling 1 + floor(1.2) = 2 caps the stake');
    eq((await T.levelsByCommunity([C.B.id, C.D.id])).get(C.B.id), 2, 'for the ads exchange');
    await fails(() => T.stake(G.B, ADM.B, memes.id, 0, 'k2'), /от 1 до/);
    const r = await T.removeOwn(G.B, memes.id);
    eq(r.refunded, 560, '80 % of 700');
    eq(await coins.balanceOf(coins.guildWallet(G.B)), before - 700 + 560, 'back to the server wallet');
  });

  await test('the catalog: a search by an SP-tag finds its servers and puts them first by level', async () => {
    const anime = await db.SpTag.findOne({ where: { name: 'аниме' } });
    await coins.grant({ actorId: OWNER, userId: coins.guildWallet(G.H), amount: 3000, note: 't', opKey: 'spp-wH' });
    await T.stake(G.H, ADM.H, anime.id, 1500, 'k3');
    await (await ads.planOf(C.H.id)).update({ value: 1 });
    await (await ads.planOf(C.B.id)).update({ value: 1 });
    const lv = await T.levelsForTag('аниме');
    eq(lv.get(C.H.id), 5, 'SP+ with a big stake: 5'); eq(lv.get(C.B.id), 1, 'no stake: 1');
    await db.Community.update({ tags: 'аниме' }, { where: { id: C.D.id } });
    const res = await cm.catalog({ tag: 'аниме' });
    eq(res.items.map((x) => x.id).join(','), [C.H.id, C.B.id, C.D.id].join(','), 'by level, then the free tag');
    eq(res.items[0].spLevel, 5, 'spLevel');
  });

  await test('the pages: SP-tags in the panel, /support-pack/tags with votes, the platform queue and SP+ prices', async () => {
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    let who = null;
    app.use((q, r, nx) => { if (who) { q.user = { id: who, username: 'u' }; r.locals.user = q.user; } q.isAuthenticated = () => Boolean(who); q.access = { full: true, scopes: new Set(), reason: 'owner' }; r.locals.guilds = []; r.locals.access = { full: true, scopes: [] }; nx(); });
    app.use('/support-pack', require('../web/routes/support'));
    app.use('/communities', require('../web/routes/communities'));
    app.use('/platform', require('../web/routes/platform'));
    app.use('/dashboard', require('../web/routes/dashboard'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    const post = (u, body) => fetch(base + u, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
    try {
      who = ADM.H;
      let html = await (await fetch(`${base}/dashboard/${G.H}/community`)).text();
      assert(/id="sptags"/.test(html) && /#аниме <b>5<\/b>/.test(html) && /name="markup"/.test(html), 'the panel of an SP+ owner');
      const memes = await db.SpTag.findOne({ where: { name: 'мемы' } });
      let r = await post(`/dashboard/${G.H}/community/sptags/${memes.id}/remove`, {});
      assert(/done=sptagoff/.test(r.headers.get('location')), r.headers.get('location'));
      r = await post(`/dashboard/${G.H}/community/sptags`, { name: 'Мемы' });
      assert(/done=sptag#sptags/.test(r.headers.get('location')), 'an accepted tag works at once: ' + r.headers.get('location'));
      r = await post(`/dashboard/${G.H}/community/sptags/${memes.id}/stake`, { amount: '100', key: 'kweb1' });
      assert(/done=sptagstake/.test(r.headers.get('location')), r.headers.get('location'));
      html = await (await fetch(`${base}/communities/${C.H.id}`)).text();
      assert(/cm-sp-badge cm-sp-plus/.test(html) && /class="sp-tag"[^>]*>#аниме <b>5<\/b>/.test(html), 'the badge and the tag on the page');
      who = ADM.D;
      html = await (await fetch(`${base}/dashboard/${G.D}/community`)).text();
      assert(/SP-теги — для владельцев с/.test(html) && !/name="name" maxlength="24"/.test(html), 'no Support Pack — no form');
      who = VOTERS[3];
      html = await (await fetch(`${base}/support-pack/tags`)).text();
      assert(/#майнкрафт/.test(html) && /value="yes"/.test(html), 'the vote page');
      const mc = await db.SpTag.findOne({ where: { name: 'майнкрафт' } });
      r = await post(`/support-pack/tags/${mc.id}`, { vote: 'yes' });
      assert(/done=voted/.test(r.headers.get('location')), r.headers.get('location'));
      who = ADM.B;
      r = await post(`/support-pack/tags/${mc.id}`, { vote: 'yes' });
      assert(/err=/.test(r.headers.get('location')), 'own tag / no SP+');
      who = OWNER;
      html = await (await fetch(`${base}/platform?tab=queue`)).text();
      assert(/Новые SP-теги/.test(html) && /#майнкрафт/.test(html), 'the platform queue');
      r = await post(`/platform/sptags/${mc.id}`, { action: 'approve' });
      assert(/done=sptag/.test(r.headers.get('location')), r.headers.get('location'));
      eq((await mc.reload()).status, 'approved', 'accepted');
      html = await (await fetch(`${base}/platform?tab=settings`)).text();
      assert(/name="sp_rubPlusMonth"/.test(html) && /name="sp_coinPlusMonth"/.test(html), 'SP+ prices');
      html = await (await fetch(`${base}/platform?tab=coins&user=${ADM.D}`)).text();
      assert(/<option value="1">Support Pack\+<\/option>/.test(html), 'gift of SP+');
      r = await post('/platform/support', { userId: ADM.D, months: '1', plus: '1' });
      assert(/done=sp/.test(r.headers.get('location')), r.headers.get('location'));
      eq((await sp.tiersOf([ADM.D])).get(ADM.D), 'plus', 'given');
      html = await (await fetch(`${base}/support-pack`)).text();
      assert(/Support Pack\+/.test(html) && /399/.test(html), 'the page shows SP+');
    } finally { srv.close(); }
  });

  await test('lapse: SP+ gone for 90 days, Support Pack still on — the markup and categories over six are cut', async () => {
    const p = await ads.planOf(C.H.id);
    await p.update({ categories: ['gaming', 'social', 'music', 'art', 'memes', 'anime', 'tech'].filter((k) => cm.CATEGORY[k]).join(',') });
    eq(await ads.lapse(new Date()), 0, 'nothing while SP+ is on');
    const row = await db.SupportPack.findOne({ where: { userId: ADM.H } });
    await row.update({ plusUntil: new Date(Date.now() - 91 * DAY) });
    eq(await ads.lapse(new Date()), 1, 'cut');
    await p.reload();
    eq(p.markup, 0, 'no markup'); assert(p.categories.split(',').length <= 6, 'six categories at most');
    eq(p.tariff, 'showcase', 'Support Pack keeps the tariff');
  });

  await test('the person\'s data: SP-tags and votes are in the export; removing the card gives the stakes back', async () => {
    const out = await require('../bot/modules/userData').exportData(VOTERS[0]).catch((e) => ({ err: e.message }));
    assert(out && !out.err && JSON.stringify(out).includes('SpTagVote'), 'export: ' + JSON.stringify(out).slice(0, 200));
    const before = await coins.balanceOf(coins.guildWallet(G.H));
    await cm.remove(G.H);
    eq(await db.SpTagLink.count({ where: { communityId: C.H.id } }), 0, 'links gone');
    eq(await coins.balanceOf(coins.guildWallet(G.H)), before + 1200 + 80, '80 % of the stakes (1500 and 100) back');
  });

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : '\n   ' + r.e}`);
  const ok = results.filter((r) => r.ok).length;
  console.log(`\n${ok}/${results.length} passed`);
  await db.sequelize.close();
  if (!process.env.KEEP_DB) ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(ok === results.length ? 0 : 1);
})();
