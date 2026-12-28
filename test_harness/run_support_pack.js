// Support Pack: months for rubles (an order of rubShop, a chargeback takes them back), a month for DARK Coins only after
// months in rubles, Support Alumni after the end; what it gives in «Обмен рекламой» (the tariffs «Партнёр» and
// «Витрина», six categories, the market of each category, the floor of the deficit, priority) and that it all works as
// without it while it is off and is cut down after 90 days; the page /support-pack (/support is the help page), the badge in the catalog, the platform.
process.env.DATABASE_PATH = './data/test_support_pack.sqlite';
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
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const eq = (a, b, m) => assert(a === b, `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const fails = async (f, re) => { try { await f(); } catch (e) { assert(re.test(e.message), e.message); return; } throw new Error('did not fail'); };
  const OWNER = '700000000000000001';
  const ADM = { H: '700000000000000011', A: '700000000000000012', B: '700000000000000013' };
  const G = { H: '800000000000000001', A: '800000000000000002', B: '800000000000000003' };
  const CH = '810000000000000001';
  const DAY = 86400000;
  let msgId = 900000000000000000n; const sent = [];
  const guild = (id) => ({ id, name: 'S', memberCount: 150, icon: null, ownerId: '1', nsfwLevel: 0, client: { guilds: { fetch: async () => null } }, members: { me: {}, fetch: async () => { throw Object.assign(new Error('Unknown Member'), { code: 10007 }); } },
    channels: { cache: new Map([[CH, { id: CH, send: async (m) => { sent.push({ guild: id, m }); return { id: String(++msgId) }; }, messages: { delete: async () => {} }, permissionsFor: () => ({ has: () => true }) }]]) } });
  require('../web/botBridge').setClient({ guilds: { cache: new Map(Object.values(G).map((g) => [g, guild(g)])) }, isReady: () => true });
  cm.verifyInvite = async () => ({ name: null });
  await cm.setPlatform(OWNER, { premoderation: false });
  const C = {};
  for (const [k, cats] of [['H', ['gaming', 'social']], ['A', ['gaming']], ['B', ['gaming', 'social']]]) {
    await cm.save(G[k], ADM[k], { name: 'Сервер ' + k, shortDesc: 'Сообщество для теста номер ' + k, categories: cats, inviteUrl: 'https://discord.gg/inv' + k });
    C[k] = await db.Community.findOne({ where: { guildId: G[k] } });
  }
  const six = ['gaming', 'social', 'music', 'art', 'memes', 'anime'].filter((k) => cm.CATEGORY[k]);

  await test('rubles: an order of a month is paid once, a year adds twelve; a chargeback takes the months back', async () => {
    eq((await sp.status(ADM.H)).active, false, 'nobody at first');
    const q = await rub.quote({ pkg: 'sp_month' });
    eq(q.amount, sp.DEFAULTS.rubMonth, 'price'); eq(q.months, 1, 'months');
    const o = await db.RubOrder.create({ userId: ADM.H, packageKey: 'sp_month', coins: 0, amount: q.amount, transactionId: 'tx-sp-1' });
    eq(await rub.applyStatus(o, { status: 'CONFIRMED', amount: q.amount, currency: 'RUB', transactionId: 'tx-sp-1' }), 'paid', 'paid');
    eq(await rub.applyStatus(o, { status: 'CONFIRMED', amount: q.amount, currency: 'RUB', transactionId: 'tx-sp-1' }), 'duplicate', 'once');
    let st = await sp.status(ADM.H);
    assert(st.active && st.rubMonths === 1 && Math.abs(new Date(st.until) - Date.now() - 30 * DAY) < 60000, JSON.stringify(st));
    eq(await coins.balanceOf(ADM.H), 0, 'no coins for a Support Pack order');
    const y = await db.RubOrder.create({ userId: ADM.H, packageKey: 'sp_year', coins: 0, amount: sp.DEFAULTS.rubYear, transactionId: 'tx-sp-2' });
    await rub.applyStatus(y, { status: 'CONFIRMED', amount: sp.DEFAULTS.rubYear, currency: 'RUB', transactionId: 'tx-sp-2' });
    st = await sp.status(ADM.H); eq(st.rubMonths, 13, 'a year added');
    await y.reload();
    eq(await rub.applyStatus(y, { status: 'CHARGEBACKED', transactionId: 'tx-sp-2' }), 'chargeback', 'chargeback');
    await rub.applyStatus(y, { status: 'CHARGEBACKED', transactionId: 'tx-sp-2' });
    st = await sp.status(ADM.H); eq(st.rubMonths, 1, 'twelve months taken back once');
    assert(Math.abs(new Date(st.until) - Date.now() - 30 * DAY) < 60000, 'the term is back to a month');
  });

  await test('DARK Coins: a month per two months in rubles, only from the person\'s own wallet, one form — one month', async () => {
    await coins.grant({ actorId: OWNER, userId: ADM.H, amount: 10000, note: 't', opKey: 'sp-t1' });
    await fails(() => sp.buyWithCoins(ADM.H, 'k1'), /каждые 2 мес/);
    await sp.extend(ADM.H, 1, 'rub');
    eq((await sp.status(ADM.H)).coinsLeft, 1, 'one month for coins');
    const before = await coins.balanceOf(ADM.H);
    const parallel = await Promise.allSettled([sp.buyWithCoins(ADM.H, 'k2'), sp.buyWithCoins(ADM.H, 'parallel')]);
    eq(parallel.filter((entry) => entry.status === 'fulfilled').length, 1, 'only one request can use the allowance');
    const paidKey = parallel[0].status === 'fulfilled' ? 'k2' : 'parallel';
    eq((await sp.buyWithCoins(ADM.H, paidKey)).duplicate, true, 'retry works after allowance was used');
    eq(await coins.balanceOf(ADM.H), before - sp.DEFAULTS.coinMonth, 'charged');
    await fails(() => sp.buyWithCoins(ADM.H, 'k3'), /нельзя/);
    const st = await sp.status(ADM.H); eq(st.coinMonths, 1, 'counted'); eq(st.coinsLeft, 0, 'none left');
    await fails(() => sp.grant(ADM.H, ADM.A, 1), /владелец платформы/);
    await fails(() => sp.grant(OWNER, ADM.A, 30), /от 1 до 24/);
    await sp.grant(OWNER, ADM.B, 2);
    eq((await sp.status(ADM.B)).grantMonths, 2, 'a gift');
    await fails(() => sp.setSettings(ADM.H, { rubMonth: 5 }), /владелец платформы/);
    await fails(() => sp.setSettings(OWNER, { coinRatio: 40 }), /пределов/);
    eq((await sp.setSettings(OWNER, { rubMonth: 249 })).rubMonth, 249, 'price set');
    eq((await rub.quote({ pkg: 'sp_month' })).amount, 249, 'the order uses it');
  });

  await test('the tariffs «Партнёр» and «Витрина» and six categories — only with Support Pack; the market of each category', async () => {
    await fails(() => ads.savePlan(G.A, ADM.A, { tariff: 'partner', channelId: CH }), /только с Support Pack/);
    await fails(() => ads.savePlan(G.A, ADM.A, { tariff: 'standard', channelId: CH, categories: six.slice(0, 4) }), /с Support Pack — до шести/);
    await fails(() => ads.savePlan(G.H, ADM.H, { tariff: 'showcase', channelId: CH, categories: [...six, 'x'].concat(Object.keys(cm.CATEGORY).filter((k) => !six.includes(k)).slice(0, 1)) }), /не больше шести/);
    const p = await ads.savePlan(G.H, ADM.H, { tariff: 'showcase', channelId: CH, categories: six, mode_gaming: 'paid', mode_social: 'free', mode_music: 'both', mode_art: 'nope' });
    eq(p.tariff, 'showcase', 'tariff'); eq(p.categories.split(',').length, six.length, 'six categories');
    eq(p.modes, JSON.stringify({ gaming: 'paid', social: 'free' }), 'modes: both and junk are not stored');
    await ads.savePlan(G.A, ADM.A, { tariff: 'standard', channelId: CH, categories: ['gaming'], buyFree: 'on', buyBudget: 100 });
    await coins.grant({ actorId: OWNER, userId: coins.guildWallet(G.A), amount: 500, note: 't', opKey: 'sp-t2' });
    await ads.savePlan(G.B, ADM.B, { tariff: 'exchange', channelId: CH, categories: ['social'], buyFree: 'on' });
    const ctx = await ads._test.context();
    const host = C.H.get({ plain: true }); const hp = await ads.planOf(C.H.id);
    const free = await ads.candidates(host, hp, 'free', ctx); const paid = await ads.candidates(host, hp, 'paid', ctx);
    // A is gaming only: gaming shows only paid ads here. B is gaming + social: social is the free market's.
    assert(!free.some((x) => x.c.id === C.A.id) && free.some((x) => x.c.id === C.B.id), 'free: ' + free.map((x) => x.c.name));
    assert(paid.some((x) => x.c.id === C.A.id), 'paid: ' + paid.map((x) => x.c.name));
    // priority: B's owner has Support Pack (a gift)
    const ctxA = await ads._test.context();
    const forA = await ads.candidates(C.A.get({ plain: true }), await ads.planOf(C.A.id), 'free', ctxA);
    const b = forA.find((x) => x.c.id === C.B.id);
    const d = b.plan.deficit; const common = 1;
    assert(Math.abs(b.w - (1 - d) * (0.5 + common) * 1.25) < 1e-9, `weight ${b.w}`);
  });

  await test('the showcase of «Витрина» posts up to five, paid and exchange in turn; the floor of the deficit with Support Pack', async () => {
    sent.length = 0;
    await (await ads.planOf(C.H.id)).update({ lastPostAt: null });
    ads._test.setRand(() => 0);
    const out = await ads.post(await ads.planOf(C.H.id), C.H.get({ plain: true }), await ads._test.context());
    assert(out.length === 2 && out[0].market === 'paid' && out[0].c.id === C.A.id && out[1].market === 'free' && out[1].c.id === C.B.id, JSON.stringify(out.map((x) => [x.c.name, x.market])));
    const o = await ads.overview(G.H);
    eq(o.floor, ads.FLOOR_SP, 'the floor'); eq(o.maxCats, 6, 'six'); eq(o.working.key, 'showcase', 'working');
    eq((await ads.overview(G.A)).floor, ads.FLOOR, 'no Support Pack — the usual floor');
  });

  await test('Support Alumni: it ends — the plan works as «Стандарт» with three categories and both markets; back within 90 days — whole', async () => {
    const row = await db.SupportPack.findOne({ where: { userId: ADM.H } });
    await row.update({ until: new Date(Date.now() - DAY) });
    const st = await sp.status(ADM.H); assert(!st.active && st.alumni, JSON.stringify(st));
    eq((await sp.tiersOf([ADM.H, ADM.B, ADM.A])).get(ADM.H), 'alumni', 'tier');
    const o = await ads.overview(G.H);
    eq(o.working.key, 'standard', 'works as standard'); eq(o.floor, ads.FLOOR, 'the usual floor'); eq(o.maxCats, 3, 'three');
    const ctx = await ads._test.context();
    const free = await ads.candidates(C.H.get({ plain: true }), await ads.planOf(C.H.id), 'free', ctx);
    assert(free.some((x) => x.c.id === C.A.id), 'gaming is in both markets again');
    eq(await ads.lapse(new Date()), 0, 'nothing cut within 90 days');
    eq((await ads.planOf(C.H.id)).tariff, 'showcase', 'kept');
    await ads.savePlan(G.H, ADM.H, { tariff: 'showcase', channelId: CH }).then(() => { throw new Error('saved'); }, (e) => assert(/только с Support Pack/.test(e.message), e.message));
    await sp.extend(ADM.H, 1, 'rub');
    eq((await ads.overview(G.H)).working.key, 'showcase', 'back');
    await row.reload(); await row.update({ until: new Date(Date.now() - 91 * DAY) });
    eq(await ads.lapse(new Date()), 1, 'cut after 90 days');
    const p = await ads.planOf(C.H.id);
    eq(p.tariff, 'standard', 'tariff'); eq(p.modes, null, 'modes'); eq(p.categories.split(',').length, 3, 'three categories');
  });

  await test('the pages: /support-pack for a guest and for a buyer, paying, the badge in the catalog, the panel and the platform', async () => {
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
    let who = null;
    app.use((q, r, nx) => { if (who) { q.user = { id: who, username: 'u' }; r.locals.user = q.user; } q.isAuthenticated = () => Boolean(who); q.access = { full: true, scopes: new Set(), reason: 'owner' }; r.locals.guilds = []; r.locals.access = { full: true, scopes: [] }; nx(); });
    app.use('/support', (q, r) => r.send('help page'));
    app.use('/support-pack', require('../web/routes/support'));
    app.use('/wallet', require('../web/routes/wallet'));
    app.use('/communities', require('../web/routes/communities'));
    app.use('/platform', require('../web/routes/platform'));
    app.use('/dashboard', require('../web/routes/dashboard'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    const post = (u, body) => fetch(base + u, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
    try {
      let html = await (await fetch(`${base}/support-pack`)).text();
      assert(/Support Pack/.test(html) && /не продлевается автоматически/.test(html) && /войдите через Discord/.test(html), 'guest: ' + html.slice(0, 300));
      // the provider's rule: a tariff, its price and a working «Оплатить» even before signing in (it leads to signing in)
      assert(/<a class="btn" rel="nofollow" href="\/auth\/login\?next=%2Fsupport-pack%3Fpick%3Dsp_month">Оплатить 249 ₽<\/a>/.test(html), 'a clickable «Оплатить» for a guest');
      assert(require('../web/routes/auth').safeNext('/support-pack?pick=sp_month') === '/support-pack?pick=sp_month', 'back to the page after signing in');
      who = ADM.B;
      html = await (await fetch(`${base}/support-pack`)).text();
      assert(/data-sp="active"/.test(html) && /Действует до/.test(html), 'active');
      let r = await post('/support-pack/pay', { pkg: 'sp_month' });
      assert(/need=email/.test(r.headers.get('location')), 'needs an email: ' + r.headers.get('location'));
      r = await post('/wallet/email', { email: 'b@example.com', pick: 'sp_month', back: 'support' });
      assert(/^\/support-pack\?done=email&pick=sp_month/.test(r.headers.get('location')), r.headers.get('location'));
      r = await post('/support-pack/pay', { pkg: 'sp_month' });
      assert(/pay=soon/.test(r.headers.get('location')), 'the stub without keys: ' + r.headers.get('location'));
      r = await post('/support-pack/pay', { pkg: 's' });
      assert(/err=/.test(r.headers.get('location')), 'only Support Pack here');
      r = await post('/support-pack/coins', { key: 'a'.repeat(24) });
      assert(/err=/.test(r.headers.get('location')), 'no months in rubles — no coins: ' + r.headers.get('location'));
      who = ADM.H;
      html = await (await fetch(`${base}/support-pack`)).text();
      assert(/data-sp="alumni"/.test(html) && /Support Alumni/.test(html), 'alumni');
      html = await (await fetch(`${base}/communities/${C.H.id}`)).text();
      assert(/cm-sp-badge cm-sp-alumni/.test(html), 'the alumni badge');
      html = await (await fetch(`${base}/communities/${C.B.id}`)).text();
      assert(/href="\/support-pack"[^>]*>Support Pack<\/a>/.test(html), 'the Support Pack badge links to /support-pack');
      html = await (await fetch(`${base}/dashboard/${G.H}/community`)).text();
      assert(/data-sp="alumni"/.test(html) && /value="partner"[^>]* disabled/.test(html) && /до трёх категорий/.test(html), 'the panel without Support Pack');
      who = ADM.B;
      html = await (await fetch(`${base}/dashboard/${G.B}/community`)).text();
      assert(/data-sp="active"/.test(html) && !/value="partner"[^>]* disabled/.test(html) && /до шести категорий/.test(html) && /Тонкая настройка/.test(html), 'the panel with Support Pack');
      who = OWNER;
      html = await (await fetch(`${base}/platform?tab=settings`)).text();
      assert(/name="sp_rubMonth"/.test(html), 'platform prices');
      html = await (await fetch(`${base}/platform?tab=coins&user=${ADM.A}`)).text();
      assert(/Подарить месяцы/.test(html), 'platform gift');
      r = await post('/platform/support', { userId: ADM.A, months: '3' });
      assert(/done=sp/.test(r.headers.get('location')), r.headers.get('location'));
      eq((await sp.status(ADM.A)).grantMonths, 3, 'given');
    } finally { srv.close(); }
  });

  await test('the person\'s data: Support Pack is in the export and is kept', async () => {
    const ud = require('../bot/modules/userData');
    assert(JSON.stringify(await ud.exportData(ADM.H)).includes('SupportPack'), 'export');
    await ud.erase(ADM.H);
    eq(await db.SupportPack.count({ where: { userId: ADM.H } }), 1, 'kept');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
