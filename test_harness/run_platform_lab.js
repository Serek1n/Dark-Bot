// «Скрытые функции» of /platform: the list of hidden features, «Смотреть как» (only owners, only GET, the strip on the
// page, nothing written), and the sandbox: every scenario runs real functions on a COPY of the database — the real
// wallets, orders, Support Pack and ad plans stay exactly as they were, nothing is sent to Discord or Platega.
process.env.DATABASE_PATH = './data/test_platform_lab.sqlite';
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
  const coins = require('../bot/modules/darkCoins');
  const L = require('../bot/modules/platformLab');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const fails = async (f, re) => { try { await f(); } catch (e) { assert(re.test(e.message), e.message); return; } throw new Error('did not fail'); };
  const OWNER = '700000000000000001';
  const ADM = { H: '700000000000000011', A: '700000000000000012' };
  const G = { H: '800000000000000001', A: '800000000000000002' };
  const CH = '810000000000000001';
  const fakeGuild = (id) => ({ id, name: 'S', memberCount: 10, icon: null, nsfwLevel: 0, client: { guilds: { fetch: async () => null } }, members: { me: {}, fetch: async () => { throw new Error('Unknown Member'); } },
    channels: { cache: new Map([[CH, { id: CH, send: async () => ({ id: '1' }), messages: { delete: async () => {} }, permissionsFor: () => ({ has: () => true }) }]]) } });
  require('../web/botBridge').setClient({ guilds: { cache: new Map(Object.values(G).map((g) => [g, fakeGuild(g)])) }, isReady: () => true });
  cm.verifyInvite = async () => ({ name: null });
  await cm.setPlatform(OWNER, { premoderation: false });
  const C = {};
  for (const k of ['H', 'A']) {
    await cm.save(G[k], ADM[k], { name: 'Сервер ' + k, shortDesc: 'Сообщество для теста номер ' + k, categories: ['gaming'], inviteUrl: 'https://discord.gg/inv' + k });
    C[k] = await db.Community.findOne({ where: { guildId: G[k] } });
  }
  await ads.savePlan(G.H, ADM.H, { tariff: 'standard', channelId: CH, categories: ['gaming'], buyFree: 'on' });
  await ads.savePlan(G.A, ADM.A, { tariff: 'exchange', channelId: CH, categories: ['gaming'], buyFree: 'on', buyBudget: 100 });
  await coins.grant({ actorId: OWNER, userId: coins.guildWallet(G.A), amount: 300, note: 't', opKey: 'lab-t1' });
  await coins.grant({ actorId: OWNER, userId: ADM.H, amount: 2000, note: 't', opKey: 'lab-t2' });
  const snapshot = async () => JSON.stringify({
    orders: await db.RubOrder.count(), packs: await db.SupportPack.findAll({ raw: true }), joins: await db.PromoJoin.count(), tx: await db.DarkCoinTx.count(),
    wallets: await db.DarkWallet.findAll({ raw: true, attributes: ['userId', 'balance'], order: [['userId', 'ASC']] }),
    plans: await db.PromoPlan.findAll({ raw: true, attributes: ['communityId', 'tariff', 'credit', 'categories', 'modes', 'lastPostAt'], order: [['id', 'ASC']] })
  });
  const before = await snapshot();

  await test('the list: Support Pack, SP tariffs, the ad exchange, Platega (a stub without keys), Stars, the demo access, image AI', async () => {
    const f = await L.features();
    for (const k of ['sp', 'sptariffs', 'ads', 'platega', 'stars', 'demo', 'premod', 'imgai']) assert(f.some((x) => x.key === k), 'missing ' + k);
    assert(/заглушку/.test(f.find((x) => x.key === 'platega').state), 'platega state');
    assert(/планов 2/.test(f.find((x) => x.key === 'ads').state), 'ads state');
  });

  await test('the sandbox only for owners, one scenario of the list', async () => {
    await fails(() => L.run(ADM.H, 'pay', {}), /владелец платформы/);
    await fails(() => L.run(OWNER, 'nope', {}), /Нет такого/);
  });

  await test('a payment of Support Pack: the order, the form, «paid», a repeated callback, a chargeback — only in the copy', async () => {
    const r = await L.run(OWNER, 'pay', { userId: ADM.H, pkg: 'sp_month', outcome: 'chargeback' });
    assert(r.ok, r.error);
    const t = JSON.stringify(r.steps);
    assert(/заказ создан/.test(t) && /CONFIRMED/.test(t) && /duplicate/.test(t) && /CHARGEBACKED/.test(t) && /chargeback/.test(t), t.slice(0, 800));
    assert(/подставлен lab@example.com/.test(t), 'the email of the sandbox');
    eq(await db.SupportPack.count(), 0, 'no Support Pack in the real database');
    const r2 = await L.run(OWNER, 'pay', { userId: ADM.H, pkg: 's', outcome: 'paid' });
    assert(r2.ok && /DARK Coins.*→/.test(JSON.stringify(r2.steps)), JSON.stringify(r2.steps).slice(0, 500));
  });

  await test('Support Pack for coins and its end: alumni, nothing cut within 90 days, cut after', async () => {
    let r = await L.run(OWNER, 'sp_coins', { userId: ADM.H, topUp: 'on' });
    assert(r.ok && /Отказ/.test(JSON.stringify(r.steps)), 'no months in rubles — refused: ' + JSON.stringify(r.steps).slice(0, 400));
    r = await L.run(OWNER, 'sp_end', { userId: ADM.H });
    const t = JSON.stringify(r.steps);
    assert(r.ok && /Support Alumni/.test(t) && /Через 89 дней/.test(t) && /Через 91 день/.test(t), t.slice(0, 600));
  });

  await test('the ad exchange: who may be shown with chances, the showcase as text; a press, the join, the settlement', async () => {
    let r = await L.run(OWNER, 'ads_round', { hostGuildId: G.H });
    assert(r.ok, r.error);
    let t = JSON.stringify(r.steps);
    assert(/Сервер A/.test(t) && /шанс/.test(t) && /Подборка отправлена бы/.test(t), t.slice(0, 600));
    assert(r.sent.length === 1 && r.sent[0].buttons.some((b) => /Присоединиться: Сервер A/.test(b)), JSON.stringify(r.sent));
    r = await L.run(OWNER, 'ads_join', { hostGuildId: G.H, targetGuildId: G.A, market: 'paid', stays: 'yes' });
    t = JSON.stringify(r.steps);
    assert(r.ok && /засчитано/.test(t) && /joined/.test(t) && /settled/.test(t), t.slice(0, 900));
    r = await L.run(OWNER, 'ads_join', { hostGuildId: G.H, targetGuildId: G.A, market: 'paid', stays: 'no' });
    assert(/refunded/.test(JSON.stringify(r.steps)), 'left — refunded');
    r = await L.run(OWNER, 'ads_join', { hostGuildId: G.H, targetGuildId: G.A, market: 'paid', userId: ADM.A });
    assert(/владелец/.test(JSON.stringify(r.steps)), 'the owner is refused');
  });

  await test('the cluster of servers: a ban, an unban, the quarantine and a linked role go round once; a moderator role is refused', async () => {
    const r = await L.run(OWNER, 'cluster_sync', {});
    const t = JSON.stringify(r.steps);
    assert(r.ok, r.error);
    assert(r.steps.every((s) => s.ok), t.slice(0, 1500));
    assert(/без петли|не вернулось/.test(t) && /права модерации|управления/.test(t) && /Закрытые каналы/.test(t), t.slice(0, 1500));
  });

  await test('after all the runs the real database is exactly as before, and no copy is left', async () => {
    eq(await snapshot(), before, 'unchanged');
    const dir = path.join(path.dirname(path.resolve(process.env.DATABASE_PATH)), 'lab');
    eq(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('lab-')).length : 0, 0, 'copies removed');
  });

  await test('the page and «Смотреть как»: owners switch by POST, the strip, Support Pack shown as asked, a guest', async () => {
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
    let who = OWNER; const session = {};
    app.use((q, r, nx) => { q.session = session; if (who) { q.user = { id: who, username: 'u' }; } q.isAuthenticated = () => Boolean(q.user); r.locals.user = q.user || null; q.access = { full: true, scopes: new Set(), reason: 'owner' }; r.locals.guilds = []; r.locals.access = { full: true, scopes: [] }; nx(); });
    const VA = require('../web/middleware/viewAs');
    app.post('/platform/view-as', VA.setViewAs);
    app.use(VA.viewAs);
    app.use('/platform', require('../web/routes/platform'));
    app.use('/support-pack', require('../web/routes/support'));
    app.use('/communities', require('../web/routes/communities'));
    app.use('/dashboard', require('../web/routes/dashboard'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    const get = (u) => fetch(base + u, { redirect: 'manual' });
    const view = (as) => fetch(base + '/platform/view-as', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ as, back: '/support-pack' }) });
    try {
      let html = await (await get('/platform?tab=lab')).text();
      assert(/Скрытые функции/.test(html) && /data-feature="sp"/.test(html) && /id="lab-ads_join"/.test(html) && /Смотреть как/.test(html), 'the tab: ' + html.slice(0, 300));
      let r = await fetch(base + '/platform/lab/run', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ scenario: 'ads_round', hostGuildId: G.H }) });
      const loc = r.headers.get('location'); assert(/tab=lab&run=[a-f0-9]+#report/.test(loc), loc);
      html = await (await get(loc.replace('#report', ''))).text();
      assert(/Отчёт: Подборка обмена рекламой/.test(html) && /lab-embed/.test(html), 'the report on the page');
      // «Смотреть как» — with Support Pack: the strip, the active status on every page; POST stays real
      await get('/platform/view-as?as=active&back=%2Fsupport-pack');
      eq(session.viewAs, undefined, 'GET cannot switch the mode');
      r = await view('active'); eq(r.headers.get('location'), '/support-pack', 'back to the page');
      html = await (await get('/support-pack')).text();
      assert(/class="viewas-bar"/.test(html) && /data-sp="active"/.test(html), 'simulated: with Support Pack');
      html = await (await get(`/dashboard/${G.H}/community`)).text();
      assert(/data-sp="active"/.test(html) && !/value="partner"[^>]* disabled/.test(html), 'the panel as with Support Pack');
      r = await fetch(`${base}/dashboard/${G.H}/community/ads`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ tariff: 'partner', channelId: CH, categories: 'gaming' }) });
      assert(/err=/.test(r.headers.get('location')), 'saving uses the real state: ' + r.headers.get('location'));
      await view('alumni');
      html = await (await get(`/communities/${C.H.id}`)).text();
      assert(/Support Alumni/.test(html) && /viewas-bar/.test(html), 'alumni badge');
      await view('guest');
      html = await (await get('/support-pack')).text();
      assert(/войдите через Discord/.test(html) && /viewas-bar/.test(html), 'as a guest');
      html = await (await get('/platform?tab=lab')).text(); // /platform for a guest: 404 or sign-in, not the tab
      assert(!/data-feature="sp"/.test(html), 'a guest does not see the platform');
      r = await view('off');
      html = await (await get('/support-pack')).text();
      assert(!/viewas-bar/.test(html) && /data-sp="none"/.test(html), 'off: the real state');
      // not an owner: no mode, no tab
      who = ADM.H; session.viewAs = 'active';
      html = await (await get('/support-pack')).text();
      assert(!/viewas-bar/.test(html) && /data-sp="none"/.test(html), 'a mode in the session of a non-owner does nothing');
      eq((await view('active')).status, 404, 'not for others');
      eq((await get('/platform?tab=lab')).status, 404, 'the platform is hidden');
    } finally { srv.close(); }
    eq(await sp.isActive(ADM.H), false, 'nothing written');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
