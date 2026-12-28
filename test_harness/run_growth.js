// Growth features of the platform: promotion prices with term discounts (and the migration that changes only untouched
// defaults), the first month of Support Pack at the trial price (once per account), the referral program (who counts as
// invited, the server reward with its checks, the purchase share), where visitors come from (cookies → the order's source,
// the funnel on /platform) and the reminder before Support Pack ends.
process.env.DATABASE_PATH = './data/test_growth.sqlite';
process.env.WEB_BASE_URL = 'https://dark.example';
process.env.BOT_OWNER_IDS = '100000000000000001';
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

(async () => {
  const db = require('../db'); await db.init();
  const { Referral, RubOrder, SupportPack, DarkCoinPending, GuildSettings, PlatformSetting, CheckoutOpen, sequelize } = db;
  const cm = require('../bot/modules/communities');
  const sp = require('../bot/modules/supportPack');
  const rub = require('../bot/modules/rubShop');
  const refs = require('../bot/modules/referrals');
  const bridge = require('../web/botBridge');
  const vs = require('../web/middleware/visitSource');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  // Discord IDs of accounts made years ago (the age check), and one made a minute ago
  const A = '200000000000000002'; const B = '200000000000000003'; const C = '200000000000000004'; const D = '200000000000000005';
  const NEW = String((BigInt(Date.now() - 60000 - 1420070400000) << 22n));

  // ---- prices ----
  await test('promotion: the longer the term, the cheaper the day (7 d −10 %, 14 d −20 %, 30 d −30 %)', async () => {
    assert(cm.termPrice(60, 1) === 60 && cm.termPrice(60, 3) === 180, 'no discount for short terms');
    assert(cm.termPrice(60, 7) === 378 && cm.termPrice(60, 14) === 672 && cm.termPrice(60, 30) === 1260, [7, 14, 30].map((d) => cm.termPrice(60, d)).join());
    assert(cm.termPrice(1, 30) >= 1, 'never below one coin');
    const per = [1, 7, 14, 30].map((d) => cm.termPrice(120, d) / d);
    assert(per.every((x, i) => i === 0 || x < per[i - 1]), 'a day costs less with each longer term');
  });
  await test('price migration: changes only prices still equal to the old defaults', async () => {
    const m = require('../db/migrations/0053_price_rework');
    const set = (key, value) => sequelize.query('INSERT INTO platform_settings (key, value, createdAt, updatedAt) VALUES (?, ?, datetime(), datetime()) ON CONFLICT(key) DO UPDATE SET value = excluded.value', { replacements: [key, value] });
    await set('price_highlight', '100'); await set('price_featured', '250'); await set('price_pin', '300');
    await set('support_pack', JSON.stringify({ coinMonth: 1500, coinPlusMonth: 2500, rubMonth: 199 }));
    await m.up({ sequelize });
    const get = async (k) => (await sequelize.query('SELECT value FROM platform_settings WHERE key = ?', { replacements: [k] }))[0][0]?.value;
    assert(await get('price_highlight') === '60' && await get('price_pin') === '200', 'old defaults replaced');
    assert(await get('price_featured') === '250', 'the owner\'s own price stays');
    const o = JSON.parse(await get('support_pack'));
    assert(o.coinMonth === 400 && o.coinPlusMonth === 2500 && o.rubMonth === 199, JSON.stringify(o));
    await sequelize.query("DELETE FROM platform_settings WHERE key IN ('price_highlight','price_featured','price_pin','support_pack')");
    void PlatformSetting;
  });

  // ---- the trial month ----
  await test('Support Pack: the first month at the trial price, once per account, only for one who never had it', async () => {
    const s = await sp.settings();
    assert(s.rubTrial === 99 && s.rubMonth > s.rubTrial, JSON.stringify(s));
    const q = await sp.quote('sp_month', A);
    assert(q.trial && q.amount === 99 && /первый месяц/.test(q.title), JSON.stringify(q));
    assert(!(await sp.quote('sp_year', A)).trial, 'a year is never a trial');
    assert(!(await sp.quote('sp_month', null)).trial, 'no account — no trial');
    await SupportPack.create({ userId: B, startedAt: new Date(), until: new Date(Date.now() - 86400000) });
    assert(!(await sp.quote('sp_month', B)).trial && (await sp.quote('sp_month', B)).amount === s.rubMonth, 'had Support Pack (even expired) — full price');
    await RubOrder.create({ userId: C, packageKey: 'sp_month', amount: 99, coins: 0, status: 'paid' });
    assert(!(await sp.trialFor(C)), 'paid for it once — no second trial');
    assert(!(await sp.trialFor(A, { ...s, rubTrial: 0 })), 'the owner turned the trial off');
    assert(!(await sp.trialFor(A, { ...s, rubTrial: s.rubMonth })), 'a «trial» not cheaper than a month is no trial');
    const rq = await rub.quote({ pkg: 'sp_month' }, A);
    assert(rq.amount === 99, 'the payment uses the trial price: ' + JSON.stringify(rq));
    await RubOrder.destroy({ where: {} }); await SupportPack.destroy({ where: {} });
  });

  // ---- referrals ----
  await test('invitation: counted once, not oneself, not a known person, not a fresh Discord account', async () => {
    assert(await refs.bind(A, A) === null, 'oneself');
    assert(await refs.bind('x', A) === null && await refs.bind(B, 'bad') === null, 'bad IDs');
    assert(await refs.bind(NEW, A) === null, 'a Discord account younger than 30 days');
    await RubOrder.create({ userId: D, packageKey: 's', amount: 100, coins: 100, status: 'paid' });
    assert(await refs.bind(D, A) === null, 'already used the platform');
    const row = await refs.bind(B, A);
    assert(row && row.inviterId === A, 'a new person is invited');
    assert(await refs.bind(B, C) === null && (await Referral.findOne({ where: { invitedId: B } })).inviterId === A, 'the first inviter stays');
    await RubOrder.destroy({ where: {} });
  });
  await test('invitation: the server reward waits 7 days and needs a new server of the invited person with 20+ members', async () => {
    const g = (o) => ({ id: '300000000000000001', name: 'Guild', ownerId: B, memberCount: 50, ...o });
    assert(await refs.onBotJoined(g({ ownerId: C })) === null, 'the owner is not invited');
    assert(await refs.onBotJoined(g({ memberCount: 5 })) === null, 'too few members');
    assert(await refs.onBotJoined(g(), { wasBefore: true }) === null, 'the bot was on the server before');
    await GuildSettings.create({ guildId: '300000000000000009', createdAt: new Date(Date.now() - 86400000 * 10) });
    assert(await refs.onBotJoined(g({ id: '300000000000000009' })) === null, 'a server known before the invitation');
    const p = await refs.onBotJoined(g());
    assert(p && p.kind === 'ref' && p.amount === refs.REWARD.server && p.wallet === A, 'queued: ' + JSON.stringify(p));
    const wait = new Date(p.payAt) - Date.now();
    assert(wait > 6.9 * 86400000 && wait <= 7 * 86400000, 'waits 7 days: ' + wait);
    assert(await refs.onBotJoined(g({ id: '300000000000000002' })) === null, 'one server reward per invited person');
    const s = await refs.summary(A);
    assert(s.invited === 1 && s.servers === 1 && s.waiting === 100 && s.earned === 0 && s.leftThisMonth === refs.REWARD.perMonth - 1, JSON.stringify(s));
  });
  await test('invitation: a waiting reward is cancelled if the bot left the server or the server shrank', async () => {
    const p = await DarkCoinPending.findOne({ where: { kind: 'ref' } });
    bridge.setClient({ isReady: () => true, guilds: { cache: new Map() } });
    assert(await refs.stillValid(p) === 'бота убрали с сервера', 'bot removed');
    bridge.setClient({ isReady: () => true, guilds: { cache: new Map([[p.guildId, { memberCount: 3 }]]) } });
    assert(/меньше 20/.test(await refs.stillValid(p)), 'too few members');
    bridge.setClient({ isReady: () => true, guilds: { cache: new Map([[p.guildId, { memberCount: 40 }]]) } });
    assert(await refs.stillValid(p) === null, 'still there — paid');
  });
  await test('invitation: 10 % of the first purchase, once; a returned payment cancels it', async () => {
    const o1 = await RubOrder.create({ userId: B, packageKey: 'm', amount: 490, coins: 500, status: 'paid' });
    const p = await refs.onPurchase(o1);
    assert(p && p.kind === 'refbuy' && p.amount === 49 && p.wallet === A, JSON.stringify(p));
    const o2 = await RubOrder.create({ userId: B, packageKey: 'm', amount: 490, coins: 500, status: 'paid' });
    assert(await refs.onPurchase(o2) === null, 'only the first purchase');
    assert(await refs.onPurchase(await RubOrder.create({ userId: C, packageKey: 'm', amount: 490, coins: 500, status: 'paid' })) === null, 'not invited');
    assert(await refs.stillValid(p) === null, 'valid while paid');
    await o1.update({ status: 'chargeback' });
    assert(await refs.stillValid(p) === 'оплату вернули', 'chargeback cancels');
  });
  await test('invitation: not more than 20 server rewards a month per inviter', async () => {
    const rows = [];
    for (let i = 0; i < refs.REWARD.perMonth; i++) rows.push({ invitedId: String(210000000000000000n + BigInt(i)), inviterId: C, serverAt: new Date(), serverGuildId: String(i) });
    await Referral.bulkCreate(rows);
    await Referral.create({ invitedId: '220000000000000001', inviterId: C });
    const p = await refs.onBotJoined({ id: '300000000000000077', name: 'G', ownerId: '220000000000000001', memberCount: 100 });
    assert(p === null && (await refs.summary(C)).leftThisMonth === 0, 'cap reached');
  });

  // ---- where visitors come from ----
  await test('visit source: utm, invitation link, another site; the first one stays; an order gets "direct" without it', async () => {
    const run = (url, headers = {}, user = null) => {
      const set = {};
      const u = new URL('https://dark.example' + url);
      const req = { method: 'GET', query: Object.fromEntries(u.searchParams), headers, user, get: (h) => headers[h.toLowerCase()] };
      const res = { cookie: (k, v) => { set[k] = v; } };
      vs.visitSource(req, res, () => {});
      return { req, set };
    };
    assert(run('/?utm_source=TG_Channel').set.dk_src === 'utm:tg_channel', 'utm, cleaned');
    const r = run('/?ref=' + A);
    assert(r.set.dk_src === 'ref' && r.set.dk_ref === A && r.req.visitRef === A, 'an invitation link');
    assert(run('/?ref=' + A, {}, { id: B }).set.dk_ref === undefined, 'no inviter for one already signed in');
    assert(run('/', { referer: 'https://www.example.org/post', host: 'dark.example' }).set.dk_src === 'site:example.org', 'another site');
    assert(run('/', { referer: 'https://dark.example/x', host: 'dark.example' }).set.dk_src === undefined, 'own site is not a source');
    const kept = run('/?utm_source=vk', { cookie: 'dk_src=utm%3Atg' });
    assert(kept.set.dk_src === undefined && kept.req.visitSource === 'utm:tg', 'the first source stays');
    assert(vs.orderSource({ visitSource: null }) === 'direct' && vs.orderSource({ visitSource: 'utm:tg' }) === 'utm:tg', 'order source');
    assert(vs.orderSource({ visitSource: 'bad value <x>' }) === 'direct', 'a strange cookie is not stored');
  });
  await test('funnel: windows opened → orders → paid, per source', async () => {
    await RubOrder.destroy({ where: {} });
    const checkout = require('../web/checkout');
    for (let i = 0; i < 3; i++) await checkout.countOpen({ visitSource: 'utm:tg' });
    await checkout.countOpen({ visitSource: null });
    await RubOrder.create({ userId: A, packageKey: 's', amount: 100, coins: 100, status: 'paid', source: 'utm:tg' });
    await RubOrder.create({ userId: A, packageKey: 's', amount: 100, coins: 100, status: 'pending', source: 'utm:tg' });
    const f = await rub.funnel(30);
    const tg = f.rows.find((r) => r.source === 'utm:tg');
    assert(tg && tg.opened === 3 && tg.orders === 2 && tg.paid === 1 && tg.sum === 100, JSON.stringify(f));
    assert(f.rows.find((r) => r.source === 'direct')?.opened === 1 && f.all.opened === 4 && f.all.paid === 1, JSON.stringify(f.all));
    assert(await CheckoutOpen.count() === 2, 'one row per day and source');
  });

  await test('payments use the same UTC day for opens and orders across a local midnight', async () => {
    const timeZone = process.env.TZ;
    process.env.TZ = 'Pacific/Honolulu';
    const now = new Date('2099-12-20T01:00:00Z');
    const before = new Date('2099-12-19T23:59:00Z');
    const after = new Date('2099-12-20T00:01:00Z');
    const rows = [
      { userId: D, packageKey: 'sp_month', coins: 0, amount: 25, status: 'paid', source: 'boundary', paidAt: before, createdAt: before },
      { userId: D, packageKey: 'sp_month', coins: 0, amount: 75, status: 'paid', source: 'boundary', paidAt: after, createdAt: after }
    ];
    try {
      await RubOrder.bulkCreate(rows);
      await CheckoutOpen.bulkCreate([{ day: '2099-12-19', source: 'boundary', opened: 3 }, { day: '2099-12-20', source: 'boundary', opened: 1 }]);
      const [stats, funnel] = await Promise.all([rub.stats(now), rub.funnel(1, now)]);
      assert(stats.today === 75 && stats.countToday === 1, JSON.stringify(stats));
      assert(funnel.all.opened === 1 && funnel.all.orders === 1 && funnel.all.sum === 75, JSON.stringify(funnel.all));
    } finally {
      await RubOrder.destroy({ where: { source: 'boundary' } });
      await CheckoutOpen.destroy({ where: { source: 'boundary' } });
      if (timeZone === undefined) delete process.env.TZ; else process.env.TZ = timeZone;
    }
  });

  // ---- the reminder ----
  await test('Support Pack ending: a notice 3 days before, one private message per end date', async () => {
    const now = new Date();
    assert(sp.endingSoon({ active: true, until: new Date(+now + 2.5 * 86400000) }, now).days === 3, 'ends in 3 days');
    assert(sp.endingSoon({ active: true, until: new Date(+now + 10 * 86400000) }, now) === null, 'far away');
    assert(sp.endingSoon({ active: false, until: new Date(+now + 86400000) }, now) === null, 'not active');
    await SupportPack.create({ userId: D, startedAt: new Date(), until: new Date(+now + 2 * 86400000) });
    await SupportPack.create({ userId: C, startedAt: new Date(), until: new Date(+now + 20 * 86400000) });
    const sent = [];
    const ud = require('../bot/modules/userData'); const orig = ud.sendOptionalDm;
    let deliveryAvailable = false;
    ud.sendOptionalDm = async (user, msg) => { if (!deliveryAvailable) return null; sent.push({ id: user.id, msg }); return true; };
    const client = { users: { fetch: async (id) => ({ id }) } };
    try {
      assert(await sp.remindEnding(client, now) === 0, 'failed delivery stays pending');
      assert(!(await SupportPack.findOne({ where: { userId: D } })).remindedUntil, 'no mark is stored on failure');
      deliveryAvailable = true;
      assert(await sp.remindEnding(client, now) === 1, 'one reminded');
      assert(sent[0].id === D && /заканчивается через 2/.test(sent[0].msg.content) && sent[0].msg.components.length === 1, JSON.stringify(sent[0]));
      assert(await sp.remindEnding(client, now) === 0, 'not twice for the same end date');
      await SupportPack.update({ until: new Date(+now + 2.5 * 86400000) }, { where: { userId: D } });
      assert(await sp.remindEnding(client, now) === 1, 'renewed to a new date, ending again — reminded again');
    } finally { ud.sendOptionalDm = orig; }
  });

  bridge.setClient(null);
  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log(r.ok ? '✅' : '❌', r.l, r.ok ? '' : r.e);
  console.log(`${results.length - bad.length}/${results.length}`);
  await sequelize.close();
  process.exit(bad.length ? 1 : 0);
})();
