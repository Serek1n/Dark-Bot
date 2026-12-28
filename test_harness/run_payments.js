// Buying DARK Coins for rubles through Platega, and the home page: the whole path is visible (tariff, price, «Оплатить»),
// a click without the payment keys gives the stub, one operation never exceeds 10 000 ₽,
// the payment request is what the docs ask for, the callback is checked by the shop's keys and credits once, and the
// home page's features open a description when pressed. Platega is faked.
process.env.DATABASE_PATH = './data/test_payments.sqlite';
process.env.WEB_BASE_URL = 'https://dark.example';
process.env.BOT_OWNER_IDS = '100000000000000001';
delete process.env.PLATEGA_MERCHANT_ID; delete process.env.PLATEGA_SECRET;
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n(), signedIn: (q, s, n) => { q.user = { id: q.get('x-user') || '200000000000000002' }; n(); } });
stub('discordApi.js', { getBotGuildIds: async () => [], getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'S', icon: null }), getUsers: async (ids) => Object.fromEntries(ids.map((i) => [i, { name: 'n' + i, avatar: '' }])), botApi: {} });
const express = require('express');
const ejs = require('ejs');

(async () => {
  const db = require('../db'); await db.init();
  const { RubOrder } = db;
  const rub = require('../bot/modules/rubShop');
  const coins = require('../bot/modules/darkCoins');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const U = '200000000000000002'; const OWNER = '100000000000000001';
  const fail = async (f) => { try { await f(); return null; } catch (e) { e.message = String(e.message).replace(/\u00a0/g, ' '); return e; } };

  // ---- the limits ----
  await test('tariffs: each has a price in rubles, never above 10 000 ₽; the owner cannot set a higher one', async () => {
    const p = await rub.packages();
    assert(Object.values(p).every((x) => x.rub >= 1 && x.rub <= 10000 && x.coins > 0 && x.title), JSON.stringify(p));
    const vals = Object.fromEntries(Object.keys(p).map((k) => [k, { coins: p[k].coins, rub: p[k].rub, on: true }]));
    const e = await fail(() => rub.setPackages(OWNER, { ...vals, xl: { coins: 50000, rub: 10001, on: true } }));
    assert(e && /10 000/.test(e.message), e?.message);
    assert(await fail(() => rub.setPackages(U, vals)), 'not the owner');
    await rub.setPackages(OWNER, { ...vals, xl: { coins: 12000, rub: 10000, on: true } });
    assert((await rub.packages()).xl.rub === 10000, 'saved');
  });
  await test('only the tariffs are sold: no sum of one\'s own, an unknown tariff is refused', async () => {
    assert(/Такого тарифа нет/.test((await fail(() => rub.quote({ pkg: 'custom', amount: 500 }))).message), 'no custom sum');
    assert(await fail(() => rub.quote({ pkg: 'nope' })), 'unknown tariff');
    const q = await rub.quote({ pkg: 'xl' });
    assert(q.amount === 10000 && q.coins === 12000, JSON.stringify(q));
  });

  // ---- the buyer's email ----
  await test('the buyer\'s email: required before paying; a typed one wins over Discord\'s; a bad one is refused', async () => {
    const e = await fail(() => rub.createPayment(U, { pkg: 's' }));
    assert(e && e.needEmail && /почту/.test(e.message) && await RubOrder.count() === 0, 'no email — no order: ' + e?.message);
    assert(await fail(() => rub.setEmail(U, 'not-an-email')), 'bad address');
    await rub.rememberDiscordEmail(U, 'From.Discord@Example.com');
    assert(await rub.emailOf(U) === 'from.discord@example.com', 'Discord address kept');
    await rub.setEmail(U, 'buyer@mail.ru');
    await rub.rememberDiscordEmail(U, 'other@example.com');
    assert(await rub.emailOf(U) === 'buyer@mail.ru', 'a typed address is not overwritten by Discord');
  });

  // ---- the stub ----
  await test('without the payment keys «Оплатить» answers with the stub and makes no order', async () => {
    const e = await fail(() => rub.createPayment(U, { pkg: 's' }));
    assert(e && e.stub && /пока недоступна/.test(e.message), e?.message);
    assert(await RubOrder.count() === 0, 'no order');
  });

  // ---- with the keys: the request, the form, the callback ----
  process.env.PLATEGA_MERCHANT_ID = 'merchant-uuid'; process.env.PLATEGA_SECRET = 'secret-key';
  const calls = [];
  let answer = { transactionId: 'tx-1', status: 'PENDING', redirect: 'https://pay.form.example/?id=tx-1', expiresIn: '00:15:00' };
  let status = { status: 'PENDING', paymentDetails: { amount: 99, currency: 'RUB' } };
  rub._setFetch(async (url, o) => { calls.push({ url, o }); const body = o.method === 'GET' ? status : answer; return { ok: true, status: 200, json: async () => body }; });
  let order;
  await test('the payment request follows the docs: v2 process, the shop\'s headers, RUB, return URLs, metadata.user_email', async () => {
    const r = await rub.createPayment(U, { pkg: 's' });
    order = r.order; const c = calls[0]; const b = JSON.parse(c.o.body);
    assert(c.url === 'https://api.payplatform.cc/v2/transaction/process' && c.o.method === 'POST' && c.o.redirect === 'error', 'payment request stays on the configured origin');
    assert(c.o.headers['X-MerchantId'] === 'merchant-uuid' && c.o.headers['X-Secret'] === 'secret-key', 'headers');
    assert(b.paymentDetails.amount === 99 && b.paymentDetails.currency === 'RUB' && b.payload === `rub:${order.id}`, JSON.stringify(b));
    assert(b.return === `https://dark.example/wallet?paid=${order.id}` && b.failedUrl === `https://dark.example/wallet?payfail=${order.id}`, 'return urls');
    assert(b.metadata.user_email === 'buyer@mail.ru' && order.email === 'buyer@mail.ru' && b.metadata.userId === U && b.description.includes('DARK Coins'), JSON.stringify(b.metadata));
    await order.reload();
    assert(order.transactionId === 'tx-1' && r.url === 'https://pay.form.example/?id=tx-1' && order.payUrl === r.url, 'form address from the answer');
  });
  const H = (o = {}) => ({ 'x-merchantid': 'merchant-uuid', 'x-secret': 'secret-key', ...o });
  await test('callback: a wrong secret is refused (401) and credits nothing', async () => {
    const r = await rub.handleCallback(H({ 'x-secret': 'wrong' }), { id: 'tx-1', amount: 99, currency: 'RUB', status: 'CONFIRMED', payload: `rub:${order.id}` });
    assert(r.code === 401, JSON.stringify(r));
    assert(await coins.balanceOf(U) === 0, 'nothing credited');
  });
  await test('callback: a sum that does not match the order credits nothing', async () => {
    const r = await rub.handleCallback(H(), { id: 'tx-1', amount: 1, currency: 'RUB', status: 'CONFIRMED', payload: `rub:${order.id}` });
    assert(r.code === 200 && r.result === 'mismatch' && await coins.balanceOf(U) === 0, JSON.stringify(r));
    const r2 = await rub.handleCallback(H(), { id: 'tx-1', amount: 98.99, currency: 'RUB', status: 'CONFIRMED', payload: `rub:${order.id}` });
    assert(r2.result === 'mismatch' && await coins.balanceOf(U) === 0, 'a kopeck less is not enough: ' + JSON.stringify(r2));
    const r3 = await rub.handleCallback(H(), { id: 'tx-1', amount: 99, currency: 'USD', status: 'CONFIRMED', payload: `rub:${order.id}` });
    assert(r3.result === 'mismatch' && await coins.balanceOf(U) === 0, 'another currency: ' + JSON.stringify(r3));
  });
  await test('callback: CONFIRMED credits the coins once; the same callback again changes nothing', async () => {
    const body = { id: 'tx-1', amount: 99, currency: 'RUB', status: 'CONFIRMED', paymentMethod: 2, payload: `rub:${order.id}` };
    const r1 = await rub.handleCallback(H(), body);
    const r2 = await rub.handleCallback(H(), body);
    await order.reload();
    assert(r1.result === 'paid' && r2.result === 'duplicate' && order.status === 'paid', `${r1.result} ${r2.result}`);
    assert(await coins.balanceOf(U) === 100, 'credited once: ' + await coins.balanceOf(U));
  });
  await test('callback: a sum with the payer\'s commission on top (99 → 107.42) still pays the order, once', async () => {
    answer = { transactionId: 'tx-fee', status: 'PENDING', url: 'https://pay.form.example/?id=tx-fee', expiresIn: '00:15:00' };
    const { order: of } = await rub.createPayment(U, { pkg: 's' });
    const before = await coins.balanceOf(U);
    const body = { id: 'tx-fee', amount: 107.42, currency: 'RUB', status: 'CONFIRMED', paymentMethod: 2, payload: `rub:${of.id}` };
    const r1 = await rub.handleCallback(H(), body);
    const r2 = await rub.handleCallback(H(), body);
    await of.reload();
    assert(r1.result === 'paid' && r2.result === 'duplicate' && of.status === 'paid', `${r1.result} ${r2.result} ${of.status}`);
    assert(await coins.balanceOf(U) === before + of.coins, 'the coins of the order, not of the sum paid');
  });
  await test('CANCELED closes an unpaid order; the return page asks Platega when the callback is late', async () => {
    answer = { transactionId: 'tx-2', status: 'PENDING', url: 'https://pay.form.example/?id=tx-2', expiresIn: '00:15:00' };
    const { order: o2 } = await rub.createPayment(U, { pkg: 'l' });
    const r = await rub.handleCallback(H(), { id: 'tx-2', amount: o2.amount, currency: 'RUB', status: 'CANCELED', payload: `rub:${o2.id}` });
    await o2.reload(); assert(r.result === 'canceled' && o2.status === 'canceled', r.result);
    const before = await coins.balanceOf(U);
    const late = { id: 'tx-2', amount: o2.amount, currency: 'RUB', status: 'CONFIRMED', payload: 'rub:' + o2.id };
    assert((await rub.handleCallback(H(), { ...late, id: 'wrong-tx' })).result === 'mismatch');
    assert((await rub.handleCallback(H(), { ...late, amount: 1 })).result === 'mismatch');
    assert((await rub.handleCallback(H(), late)).result === 'paid');
    assert((await rub.handleCallback(H(), late)).result === 'duplicate');
    assert((await o2.reload()).status === 'paid' && await coins.balanceOf(U) === before + o2.coins, 'late confirmation credited once');
    answer = { transactionId: 'tx-3', status: 'PENDING', redirect: 'https://pay.form.example/?id=tx-3' };
    const { order: o3 } = await rub.createPayment(U, { pkg: 'm' });
    status = { status: 'CONFIRMED', paymentDetails: { amount: o3.amount, currency: 'RUB' } };
    const back = await rub.check(o3.id, U);
    assert(back.status === 'paid' && calls.some((c) => c.o.method === 'GET' && c.url.endsWith('/transaction/tx-3')), back.status);
    assert(!(await rub.check(o3.id, '300000000000000003')), 'someone else\'s order is not shown');
  });
  await test('CHARGEBACKED: the coins of the order are taken back once; spent ones are not claimed, never below zero', async () => {
    const W = '200000000000000077';
    await rub.setEmail(W, 'buyer77@example.com');
    const buy = async (tx, pkg) => {
      answer = { transactionId: tx, status: 'PENDING', url: `https://pay.form.example/?id=${tx}`, expiresIn: '00:15:00' };
      const { order: o } = await rub.createPayment(W, { pkg });
      await rub.handleCallback(H(), { id: tx, amount: o.amount, currency: 'RUB', status: 'CONFIRMED', payload: `rub:${o.id}` });
      return o.reload();
    };
    const back = (o, tx) => rub.handleCallback(H(), { id: tx, amount: o.amount, currency: 'RUB', status: 'CHARGEBACKED', payload: `rub:${o.id}` });
    const a = await buy('tx-cb1', 's');
    const b = await buy('tx-cb2', 'm');
    const full = a.coins + b.coins;
    assert(await coins.balanceOf(W) === full, 'bought: ' + await coins.balanceOf(W));
    // the whole order is still there: all its coins go back, once
    const r1 = await back(a, 'tx-cb1'); const r2 = await back(a, 'tx-cb1');
    assert(r1.result === 'chargeback' && r2.result === 'chargeback', `${r1.result} ${r2.result}`);
    const late = await rub.handleCallback(H(), { id: 'tx-cb1', status: 'CONFIRMED', amount: a.amount, currency: 'RUB' });
    assert(late.result === 'duplicate' && (await a.reload()).status === 'chargeback', 'a chargeback stays final');
    assert(await coins.balanceOf(W) === b.coins, 'taken once: ' + await coins.balanceOf(W));
    const line = (await db.DarkCoinTx.findAll({ where: { userId: W, kind: 'chargeback' } }));
    assert(line.length === 1 && line[0].amount === -a.coins && line[0].opKey === `chargeback:${a.id}`, JSON.stringify(line));
    // most of the second order is spent: only what is left goes, the balance stays at zero, the rest is not claimed
    await coins.move(W, -(b.coins - 7), { kind: 'promo', opKey: 'test-spend-cb' });
    await back(b, 'tx-cb2');
    assert(await coins.balanceOf(W) === 0, 'not below zero: ' + await coins.balanceOf(W));
    const l2 = await db.DarkCoinTx.findOne({ where: { opKey: `chargeback:${b.id}` } });
    assert(l2 && l2.amount === -7, 'only the 7 left: ' + l2?.amount);
    // a frozen wallet gives the coins back too; an empty one — nothing to take, no journal line
    const c = await buy('tx-cb3', 's');
    await db.DarkWallet.update({ frozen: true }, { where: { userId: W } });
    await back(c, 'tx-cb3');
    assert(await coins.balanceOf(W) === 0, 'frozen: taken');
    await db.DarkWallet.update({ frozen: false }, { where: { userId: W } });
    assert(await rub.takeBack({ id: 999999, userId: W, coins: 50 }) === 0 && !(await db.DarkCoinTx.findOne({ where: { opKey: 'chargeback:999999' } })), 'empty wallet: nothing');
  });
  await test('CHARGEBACKED of an order never paid takes nothing', async () => {
    const W = '200000000000000078';
    await rub.setEmail(W, 'buyer78@example.com');
    await coins.move(W, 40, { kind: 'grant', opKey: 'test-grant-cb', allowFrozen: true });
    answer = { transactionId: 'tx-cb4', status: 'PENDING', url: 'https://pay.form.example/?id=tx-cb4', expiresIn: '00:15:00' };
    const { order: o } = await rub.createPayment(W, { pkg: 's' });
    await rub.handleCallback(H(), { id: 'tx-cb4', amount: o.amount, currency: 'RUB', status: 'CHARGEBACKED', payload: `rub:${o.id}` });
    assert(await coins.balanceOf(W) === 40, 'untouched: ' + await coins.balanceOf(W));
  });
  await test('an answer without a payment form is refused, the order closed', async () => {
    answer = { transactionId: 'tx-4', status: 'PENDING', url: 'http://not-https.example' };
    const e = await fail(() => rub.createPayment(U, { pkg: 's' }));
    assert(e && /неполными/.test(e.message) && (await RubOrder.findOne({ order: [['id', 'DESC']] })).status === 'canceled', e?.message);
  });
  await test('the callback is mounted before the CSRF guard (Platega is a server, not a browser)', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.js'), 'utf8');
    const cb = src.indexOf("app.post('/pay/platega/callback'"); const guard = src.indexOf('app.use(csrfGuard)');
    assert(cb > 0 && guard > 0 && cb < guard, 'order');
  });

  await test('Telegram Stars are off: no Stars shop even with a token, no order can be made', async () => {
    process.env.TELEGRAM_BOT_TOKEN = '1234567890:AAHtestTokenTestTokenTestTokenTest';
    const shop = require('../bot/modules/telegramShop');
    assert(!shop.enabled() && shop.startTelegramShop() === false, 'off');
    const e = await fail(() => shop.createOrder(U, 's'));
    assert(e && /не подключена/.test(e.message), e?.message);
    assert((await shop.status(true)).off, 'status says off');
    delete process.env.TELEGRAM_BOT_TOKEN;
  });

  await test('owner: payment stats (today, 7 / 30 days, all, average), open orders and chargebacks', async () => {
    const st = await rub.stats();
    const paid = await RubOrder.findAll({ where: { status: 'paid' } });
    const total = paid.reduce((x, o) => x + o.amount, 0);
    assert(st.total === total && st.count === paid.length && st.today === total && st.avg === Math.round(total / paid.length), JSON.stringify(st));
    assert(typeof st.open === 'number' && typeof st.chargebacks === 'number', 'counts');
  });
  await test('owner: «Проверить подключение» tells accepted keys (404 on a made-up payment) from refused ones (401)', async () => {
    rub._setFetch(async () => ({ ok: false, status: 404, json: async () => ({}) }));
    assert((await rub.ping()).ok, 'accepted');
    rub._setFetch(async () => ({ ok: false, status: 401, json: async () => ({}) }));
    const bad = await rub.ping(); assert(!bad.ok && /401/.test(bad.text), bad.text);
    delete process.env.PLATEGA_SECRET;
    assert(/не заданы/.test((await rub.ping()).text), 'no keys');
    process.env.PLATEGA_SECRET = 'secret-key';
  });
  await test('owner: «Проверить статус» of any order asks Platega and credits a payment whose callback was lost', async () => {
    answer = { transactionId: 'tx-lost', status: 'PENDING', redirect: 'https://pay.form.example/?id=tx-lost' };
    rub._setFetch(async (url, o) => { const body = o.method === 'GET' ? { status: 'CONFIRMED', paymentDetails: { amount: 99, currency: 'RUB' } } : answer; return { ok: true, status: 200, json: async () => body }; });
    const { order: lost } = await rub.createPayment(U, { pkg: 's' });
    const before = await coins.balanceOf(U);
    const o = await rub.recheck(lost.id);
    assert(o.status === 'paid' && await coins.balanceOf(U) === before + lost.coins, o.status);
    assert(await fail(() => rub.recheck(999999)), 'unknown order');
  });

  // ---- the pages ----
  delete process.env.PLATEGA_MERCHANT_ID; delete process.env.PLATEGA_SECRET;
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: false }));
  app.use('/wallet', require('../web/routes/wallet'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const srv = app.listen(0); const root = `http://127.0.0.1:${srv.address().port}`;
  await test('wallet: tariffs with names, coins, a price in ₽ and «Оплатить»', async () => {
    const html = await (await fetch(`${root}/wallet`)).text();
    for (const t of ['Купить DARK Coins за рубли', 'Старт', '99 ₽', 'Оплатить 99 ₽', 'action="/wallet/pay"']) assert(html.includes(t), 'missing ' + t);
    assert(!html.includes('Своя сумма') && !html.includes('name="amount"'), 'no sum of one\'s own');
    assert(!html.replace(/\u00a0/g, ' ').includes('за одну оплату'), 'no limit line for the buyer');
    assert(!html.includes('Купить за Telegram Stars') && !html.includes('action="/wallet/buy"'), 'no Stars on the wallet');
  });
  await test('wallet: without an email «Оплатить» asks for it first; the address is saved and shown', async () => {
    const N = '400000000000000004';
    const r = await fetch(`${root}/wallet/pay`, { method: 'POST', body: new URLSearchParams({ pkg: 'm' }), redirect: 'manual', headers: { 'x-user': N } });
    assert(/need=email/.test(r.headers.get('location')), r.headers.get('location'));
    const page = await (await fetch(`${root}/wallet?need=email&pick=m`, { headers: { 'x-user': N } })).text();
    assert(page.includes('Перед оплатой укажите почту') && page.includes('action="/wallet/email"'), 'the form');
    const bad = await fetch(`${root}/wallet/email`, { method: 'POST', body: new URLSearchParams({ email: 'nope' }), redirect: 'manual', headers: { 'x-user': N } });
    assert(/err=/.test(bad.headers.get('location')), 'refused');
    const ok = await fetch(`${root}/wallet/email`, { method: 'POST', body: new URLSearchParams({ email: 'Neo@Mail.ru', pick: 'm' }), redirect: 'manual', headers: { 'x-user': N } });
    assert(/done=email&pick=m/.test(ok.headers.get('location')) && await rub.emailOf(N) === 'neo@mail.ru', ok.headers.get('location'));
    const after = await (await fetch(`${root}/wallet`, { headers: { 'x-user': N } })).text();
    assert(after.includes('neo@mail.ru') && after.includes('Изменить'), 'shown');
  });
  await test('wallet: «Оплатить» without the keys is clickable and shows the stub message', async () => {
    const r = await fetch(`${root}/wallet/pay`, { method: 'POST', body: new URLSearchParams({ pkg: 's' }), redirect: 'manual' });
    assert(r.status === 302 && /pay=soon/.test(r.headers.get('location')), r.headers.get('location'));
    const html = await (await fetch(root + r.headers.get('location').replace(/#.*/, ''))).text();
    assert(html.includes('Оплата пока недоступна'), 'stub shown');
  });
  await test('payment window: JSON answers — the email is asked, saved from the window, the stub, the form address', async () => {
    const N = '400000000000000005';
    const post = (body) => fetch(`${root}/wallet/pay`, { method: 'POST', body: new URLSearchParams(body), headers: { 'x-user': N, accept: 'application/json' } });
    let r = await post({ pkg: 's' }); let d = await r.json();
    assert(r.status === 400 && d.field === 'email' && /почт/.test(d.error), JSON.stringify(d));
    r = await post({ pkg: 's', email: 'not-an-email' }); d = await r.json();
    assert(r.status === 400 && d.field === 'email' && !(await rub.emailOf(N)), JSON.stringify(d));
    r = await post({ pkg: 's', email: 'Window@Mail.ru' }); d = await r.json();
    assert(r.status === 503 && d.stub === true && /недоступна/.test(d.error) && await rub.emailOf(N) === 'window@mail.ru', JSON.stringify(d));
    process.env.PLATEGA_MERCHANT_ID = 'merchant-uuid'; process.env.PLATEGA_SECRET = 'secret-key';
    try {
      rub._setFetch(async () => ({ ok: true, status: 200, json: async () => ({ transactionId: 'tx-window', status: 'PENDING', redirect: 'https://pay.form.example/?id=tx-window' }) }));
      r = await post({ pkg: 's', email: 'window@mail.ru' }); d = await r.json();
      assert(r.status === 200 && d.payUrl === 'https://pay.form.example/?id=tx-window' && d.orderId > 0, JSON.stringify(d));
      const o = await RubOrder.findByPk(d.orderId);
      assert(o.userId === N && o.status === 'created' && o.email === 'window@mail.ru', 'the order');
      r = await post({ pkg: 'custom', amount: '15000' }); d = await r.json();
      assert(r.status === 400 && /Такого тарифа нет/.test(d.error), JSON.stringify(d));
    } finally { delete process.env.PLATEGA_MERCHANT_ID; delete process.env.PLATEGA_SECRET; }
    const html = await (await fetch(`${root}/wallet`, { headers: { 'x-user': N } })).text();
    assert(html.includes('data-checkout') && html.includes('id="coTpl"') && html.includes('/js/checkout.js') && html.includes('value="window@mail.ru"'), 'the window on the page');
  });
  await test('wallet: a forged «sum of one\'s own» is refused', async () => {
    process.env.PLATEGA_MERCHANT_ID = 'merchant-uuid'; process.env.PLATEGA_SECRET = 'secret-key';
    const r = await fetch(`${root}/wallet/pay`, { method: 'POST', body: new URLSearchParams({ pkg: 'custom', amount: '15000' }), redirect: 'manual' });
    assert(/err=/.test(r.headers.get('location')) && decodeURIComponent(r.headers.get('location')).includes('Такого тарифа нет'), decodeURIComponent(r.headers.get('location')));
    delete process.env.PLATEGA_MERCHANT_ID; delete process.env.PLATEGA_SECRET;
  });
  await test('/platform «Платежи» is for the platform owners only; the owner sees stats, Platega and the orders', async () => {
    const papp = express(); papp.set('view engine', 'ejs'); papp.set('views', path.join(__dirname, '..', 'web', 'views'));
    papp.use(express.urlencoded({ extended: false })); papp.use('/platform', require('../web/routes/platform'));
    papp.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const ps = papp.listen(0); const pr = `http://127.0.0.1:${ps.address().port}`;
    try {
      const stranger = await fetch(`${pr}/platform?tab=payments`, { headers: { 'x-user': U } });
      assert(stranger.status === 404, 'not for others: ' + stranger.status);
      const html = await (await fetch(`${pr}/platform?tab=payments`, { headers: { 'x-user': OWNER } })).text();
      for (const t of ['Платежи', 'Оплачено сегодня', 'Platega', '/pay/platega/callback', 'Проверить подключение', 'Заказы', '₽']) assert(html.includes(t), 'missing ' + t);
      const ping = await fetch(`${pr}/platform/payments/ping`, { method: 'POST', headers: { 'x-user': U }, redirect: 'manual' });
      assert(ping.status === 404, 'ping for others refused');
    } finally { ps.close(); }
  });
  srv.close();

  await test('home page: every feature (and «Сообщества») opens a description; no tariffs on the home page itself', async () => {
    const html = await ejs.renderFile(path.join(__dirname, '..', 'web', 'views', 'login.ejs'), { user: null, season: null });
    for (const k of ['levels', 'mod', 'automod', 'tickets', 'music', 'alerts', 'communities']) {
      assert(html.includes(`id="f-${k}"`) && html.includes(`for="f-${k}"`) && html.includes(`id="p-${k}"`), 'feature ' + k);
    }
    assert(html.includes('href="/communities"') && html.includes('href="/communities/promote"') && !html.includes('₽'), 'communities link, no prices on the home page');
    const css = require('../web/styles').stylesheet().text;
    assert(css.includes('#f-communities:checked ~ .feature-panels #p-communities'), 'the description opens on click');
    // the home page as the payment provider's checklist asks: who it is for, how to start, trust, questions, contacts
    for (const t of ['Добавить на сервер', 'Кому и что', 'Как начать', 'Почему Dark можно доверять', 'id="faq"', 'id="contacts"', 'href="/privacy"', 'href="/terms"', 'Platega'])
      assert(html.includes(t), 'home: ' + t);
    assert(!/роли по реакциям/i.test(html), 'the removed module is not advertised');
    assert(!html.includes('серверов с Dark'), 'no made-up numbers without the running bot');
    const real = await ejs.renderFile(path.join(__dirname, '..', 'web', 'views', 'login.ejs'), { user: null, trust: { servers: 53, members: 2299 }, modules: 21, invite: 'https://discord.com/oauth2/authorize?client_id=1' });
    assert(real.includes('data-count="53"') && real.includes('data-count="2299"') && real.includes('data-count="21"') && real.includes('href="https://discord.com/oauth2/authorize?client_id=1"'), 'real numbers and the invite');
    assert(fs.readFileSync(path.join(__dirname, '..', 'web', 'public', 'js', 'home.js'), 'utf8').includes('prefers-reduced-motion'), 'motion respects «reduce motion»');
  });
  await test('home page, before signing in: below the first screen — what is paid, the prices in DARK Coins and in ₽, «Купить», payment answers', async () => {
    const cm = require('../bot/modules/communities');
    const offer = { C: cm, plat: await cm.platform(), tariffs: Object.values(await rub.packages()), sp: await require('../bot/modules/supportPack').settings(), R: rub, contact: '@grzxfttl' };
    const html = await ejs.renderFile(path.join(__dirname, '..', 'web', 'views', 'login.ejs'), { user: null, season: null, offer });
    const hero = html.indexOf('class="hm-hero"'); const sec = html.indexOf('id="offer"');
    assert(sec > hero && html.includes('href="#offer"'), 'the offer is a section after the first screen, linked from it');
    for (const t of ['бесплатны', 'Поднятие', 'DARK Coins в день', '99 ₽', '>Купить<', 'За что я плачу?', 'Platega', 'href="/support"', 'Войти через Discord и купить', 'Support Pack · месяц', '199 ₽', 'Support Pack · год', 'Support Pack+ · месяц', 'Support Pack+ · год', '399 ₽', 'href="/support-pack?pick=spp_month#buy"', 'href="/support-pack?pick=sp_month#buy"', 'не продлевается автоматически']) assert(html.includes(t), 'missing ' + t);
  });
  await test('catalog: a «Продвинуть сервер» button in the header leads to the promotion page; no price strip in the list', async () => {
    const cm = require('../bot/modules/communities');
    const data = await cm.catalog({ sort: 'popular' });
    const html = await ejs.renderFile(path.join(__dirname, '..', 'web', 'views', 'communities', 'index.ejs'), { title: 'x', ...data, f: { q: '', category: '', sort: 'popular', tag: '', size: '', min: '', fav: '' }, C: cm, favCount: 0, user: null });
    assert(html.includes('href="/communities/promote"') && html.indexOf('/communities/promote') < html.indexOf('cm-search') && !html.includes('₽'), 'button in the header, no prices');
  });
  await test('promotion page: each kind with its price in DARK Coins, the steps, the tariffs in ₽ with «Купить»', async () => {
    const cm = require('../bot/modules/communities');
    const html = await ejs.renderFile(path.join(__dirname, '..', 'web', 'views', 'communities', 'promote.ejs'), { title: 'x', C: cm, plat: await cm.platform(), tariffs: Object.values(await rub.packages()), R: rub, user: null });
    for (const k of Object.values(cm.PROMOS)) assert(html.includes(k.label), k.label);
    assert(html.includes('id="tariffs"') && html.includes('99 ₽') && html.includes('href="/wallet?pick=s#rub"') && html.includes('>Купить<') && html.includes('Как это работает'), 'tariffs and steps');
  });

  await test('test access for the payment provider: only with a long DEMO_LOGIN_KEY, a separate user without servers, not an owner', async () => {
    const auth = require('../web/routes/auth');
    const app2 = express(); app2.set('view engine', 'ejs'); app2.set('views', path.join(__dirname, '..', 'web', 'views'));
    app2.use(express.urlencoded({ extended: false }));
    let logged = null;
    app2.use((q, r, n) => { q.session = { regenerate: (cb) => cb() }; q.login = (u, cb) => { logged = u; cb(); }; n(); });
    app2.use('/auth', auth);
    const sv = app2.listen(0); const b = `http://127.0.0.1:${sv.address().port}`;
    const login = (key) => fetch(`${b}/auth/demo`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ key }) });
    try {
      delete process.env.DEMO_LOGIN_KEY;
      assert((await fetch(`${b}/auth/demo`, { redirect: 'manual' })).status === 404, 'off without a key');
      process.env.DEMO_LOGIN_KEY = 'short';
      assert((await login('short')).status === 404, 'a short key never works');
      process.env.DEMO_LOGIN_KEY = 'k'.repeat(32);
      assert((await fetch(`${b}/auth/demo/${'k'.repeat(32)}`, { redirect: 'manual' })).status === 404 && !logged, 'a key in the URL cannot log in');
      const form = await fetch(`${b}/auth/demo`);
      assert(form.status === 200 && form.headers.get('cache-control') === 'no-store' && (await form.text()).includes('type="password"'), 'private form');
      assert((await login('x'.repeat(32))).status === 404 && !logged, 'a wrong key');
      const ok = await login('k'.repeat(32));
      assert(ok.status === 302 && ok.headers.get('location') === '/wallet' && logged && logged.demo && !logged.guilds.length, 'signed in as the test user');
      assert(!coins.isPlatformOwner(logged.id) && logged.id !== OWNER, 'not an owner');
    } finally { sv.close(); delete process.env.DEMO_LOGIN_KEY; }
  });
  await test('documents and support are linked on every page: home (and «Поддержка» on it), wallet, catalog, panel menu', async () => {
    const home = await ejs.renderFile(path.join(__dirname, '..', 'web', 'views', 'login.ejs'), { user: null, season: null });
    assert(home.includes('href="/support"') && home.includes('class="home-support"') && home.includes('Пользовательское соглашение') && home.includes('Политика конфиденциальности'), 'home');
    for (const f of ['wallet/index.ejs', 'communities/index.ejs', 'communities/promote.ejs', 'appeals/index.ejs', 'me/index.ejs', 'platform/index.ejs', 'guilds.ejs', 'error.ejs']) {
      assert(fs.readFileSync(path.join(__dirname, '..', 'web', 'views', f), 'utf8').includes('site-footer'), 'footer on ' + f);
    }
    const sb = fs.readFileSync(path.join(__dirname, '..', 'web', 'views', 'partials', 'sidebar.ejs'), 'utf8');
    assert(sb.includes('href="/terms"') && sb.includes('href="/privacy"') && sb.includes('href="/support"'), 'panel menu');
  });

  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : '\n   ' + r.e}`));
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
