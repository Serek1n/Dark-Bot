// Buying DARK Coins for rubles through Platega (https://docs.platega.com).
//
// 1. On the site (/wallet, the tariffs are also shown on the home page) a signed-in Discord user picks a tariff, sees
//    its price in rubles and presses «Оплатить». An order is made for HIS wallet.
// 2. Platega creates the payment (POST /v2/transaction/process) and answers with the address of its payment form; the
//    person goes there (a link: the site's forms may only post to the site itself) and pays by SBP or card.
// 3. Platega calls back (POST to our URL with X-MerchantId and X-Secret): CONFIRMED credits the coins once — keyed by the
//    payment id, in one transaction —, CANCELED closes the order, CHARGEBACKED (the money went back to the buyer) takes
//    the order's coins back as far as the balance allows (takeBack) or the months of Support Pack. The return page also asks Platega for the status, so a
//    late callback does not keep the person waiting.
// Without PLATEGA_MERCHANT_ID and PLATEGA_SECRET the whole path is still shown and clickable, and «Оплатить» answers that
// payment is not available yet (a stub).
// Limits of the provider for new projects: one operation at most 10 000 ₽.
const crypto = require('crypto');
const { Op } = require('sequelize');
const logger = require('../utils/logger');

class PayError extends Error {}
const db = () => require('../../db');
const coins = () => require('./darkCoins');
const { fmtNum } = require('../../shared/time');
const { fetchDirect } = require('../../shared/externalHttp');
let fetchImpl = (...a) => fetch(...a);

const MAX_RUB = 10000; // one operation, set by the provider
const ORDERS_PER_HOUR = 6;
const PACKAGE_DEFAULTS = {
  s: { coins: 100, rub: 99 },
  m: { coins: 550, rub: 490 },
  l: { coins: 1200, rub: 990 },
  xl: { coins: 2600, rub: 1990 }
};
const TITLE = { s: 'Старт', m: 'Популярный', l: 'Выгодный', xl: 'Максимум' };

const merchantId = () => String(process.env.PLATEGA_MERCHANT_ID || '').trim();
const secret = () => String(process.env.PLATEGA_SECRET || '').trim();
const apiBase = () => String(process.env.PLATEGA_API_URL || 'https://api.payplatform.cc').replace(/\/+$/, '');
const siteBase = () => String(process.env.WEB_BASE_URL || '').replace(/\/+$/, '');
/** Payments really work: the keys are there. Without them the path is shown with a stub. */
const enabled = () => Boolean(merchantId() && secret());

// ---- the buyer's email: the contact for purchases (refunds, disputes) ----
const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i;
const cleanEmail = (v) => { const e = String(v || '').trim().toLowerCase(); return EMAIL_RE.test(e) && e.length <= 254 ? e : null; };
/** The person's email for purchases, or null. */
async function emailOf(userId) { return (await db().UserEmail.findByPk(String(userId)))?.email || null; }
/** From the wallet: the person's own address (replaces Discord's). */
async function setEmail(userId, value) {
  const email = cleanEmail(value);
  if (!email) throw new PayError('Похоже, это не адрес почты. Проверьте и попробуйте ещё раз.');
  await db().UserEmail.upsert({ userId: String(userId), email, source: 'manual' });
  return email;
}
/** At sign-in: Discord's verified address, unless the person set his own. */
async function rememberDiscordEmail(userId, value) {
  const email = cleanEmail(value); if (!email) return null;
  const cur = await db().UserEmail.findByPk(String(userId));
  if (cur?.source === 'manual') return cur.email;
  await db().UserEmail.upsert({ userId: String(userId), email, source: 'discord' });
  return email;
}

/** The tariffs: { key, title, coins, rub, on } — prices in whole rubles, never above MAX_RUB. */
async function packages() {
  const row = await db().PlatformSetting.findOne({ where: { key: 'rub_packages' } });
  let saved = {}; try { saved = JSON.parse(row?.value || '{}'); } catch { /* defaults */ }
  const out = {};
  for (const [k, d] of Object.entries(PACKAGE_DEFAULTS)) {
    const p = saved[k] || {};
    const c = Math.trunc(Number(p.coins)); const r = Math.trunc(Number(p.rub));
    out[k] = { key: k, title: TITLE[k], coins: c >= 1 ? c : d.coins, rub: r >= 1 && r <= MAX_RUB ? r : d.rub, on: p.on !== false };
  }
  return out;
}
async function setPackages(actorId, values) {
  if (!coins().isPlatformOwner(actorId)) throw new PayError('Это может только владелец платформы.');
  const cur = await packages();
  for (const k of Object.keys(PACKAGE_DEFAULTS)) {
    const v = values[k] || {};
    const c = Math.trunc(Number(v.coins)); const r = Math.trunc(Number(v.rub));
    if (!(c >= 1 && c <= 1_000_000)) throw new PayError('Тариф: от 1 до 1 000 000 монет.');
    if (!(r >= 1 && r <= MAX_RUB)) throw new PayError(`Цена тарифа — от 1 до ${fmtNum(MAX_RUB)} ₽: больше одной операции платёжная система не принимает.`);
    cur[k] = { key: k, title: TITLE[k], coins: c, rub: r, on: Boolean(v.on) };
  }
  await db().PlatformSetting.upsert({ key: 'rub_packages', value: JSON.stringify(cur) });
  return cur;
}

/** What a tariff costs: { packageKey, coins, amount } or a PayError. Only the platform's tariffs are sold (no sum of one's own). */
async function quote({ pkg }, userId = null) {
  const sp = await require('./supportPack').quote(pkg, userId); // Support Pack by the month or the year (the trial month: per person)
  if (sp) return sp;
  const p = (await packages())[pkg];
  if (!p || !p.on) throw new PayError('Такого тарифа нет.');
  return { packageKey: p.key, coins: p.coins, amount: p.rub };
}

const REQUEST_MS = 15_000;
async function api(method, path, body) {
  const res = await fetchDirect(`${apiBase()}${path}`, {
    method, signal: AbortSignal.timeout(REQUEST_MS), headers: { 'content-type': 'application/json', 'X-MerchantId': merchantId(), 'X-Secret': secret() },
    body: body ? JSON.stringify(body) : undefined
  }, fetchImpl);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    logger.warn(`Platega ${method} ${path}: ${res.status} ${data?.code || ''} ${data?.message || ''} trace ${data?.traceId || '-'}`);
    throw new PayError(res.status === 401 ? 'Платёжная система не приняла ключи магазина — администрация платформы уже видит ошибку.' : 'Платёжная система сейчас не отвечает. Попробуйте через несколько минут.');
  }
  return data;
}

/**
 * A new payment for a Discord user. Without the keys: PayError with `stub` (the page says payment is not available yet).
 * Returns { order, url } — url: Platega's payment form, taken from its answer every time (its domain may change).
 */
async function createPayment(userId, choice, { source = null } = {}) {
  const q = await quote(choice || {}, userId);
  if (!(q.amount >= 1 && q.amount <= MAX_RUB)) throw new PayError(`Одна оплата — не больше ${fmtNum(MAX_RUB)} ₽.`); // the provider's limit
  if (!coins().isWallet(userId) || String(userId).startsWith('g')) throw new PayError('Неверный пользователь.');
  // the buyer's contact goes with the order: needed for a refund or a dispute
  const email = await emailOf(userId);
  if (!email) throw Object.assign(new PayError('Укажите почту — она нужна для связи по покупке и возврату.'), { needEmail: true });
  if (!enabled()) throw Object.assign(new PayError('Оплата пока недоступна: платёжная система подключается. Попробуйте позже.'), { stub: true });
  if (!siteBase().startsWith('https://')) throw Object.assign(new PayError('Оплата пока недоступна: у сайта нет адреса https.'), { stub: true });
  const { RubOrder, inTransaction } = db();
  if (await coins().isFrozen(userId)) throw new PayError('Кошелёк заморожен администрацией платформы.');
  const order = await inTransaction(async (transaction) => {
    const where = { userId: String(userId), createdAt: { [Op.gte]: new Date(Date.now() - 3600000) } };
    if ((await RubOrder.count({ where, transaction })) >= ORDERS_PER_HOUR) throw new PayError('Слишком много заказов за час. Оплатите уже созданный или подождите.');
    return RubOrder.create({ userId: String(userId), packageKey: q.packageKey, coins: q.coins, amount: q.amount, email, source: source ? String(source).slice(0, 48) : null }, { transaction });
  });
  let data;
  try {
    data = await api('POST', '/v2/transaction/process', {
      paymentDetails: { amount: q.amount, currency: 'RUB' },
      description: q.title ? `${q.title}, заказ №${order.id}` : `${q.coins} DARK Coins — пополнение кошелька, заказ №${order.id}`,
      return: `${siteBase()}/${q.title ? 'support-pack' : 'wallet'}?paid=${order.id}`,
      failedUrl: `${siteBase()}/${q.title ? 'support-pack' : 'wallet'}?payfail=${order.id}`,
      payload: `rub:${order.id}`,
      orderId: `rub-${order.id}`,
      // the buyer's own address (the docs' first way): one buyer — one address
      metadata: { user_email: email, userId: String(userId) }
    });
  } catch (err) {
    await RubOrder.update({ status: 'canceled' }, { where: { id: order.id, status: 'created' } }).catch(() => {});
    throw err;
  }
  const url = String(data.redirect || data.url || '');
  if (!data.transactionId || !/^https:\/\//.test(url)) {
    await RubOrder.update({ status: 'canceled' }, { where: { id: order.id, status: 'created' } }).catch(() => {});
    logger.warn(`Platega answer without a transaction or a form: ${JSON.stringify(data).slice(0, 300)}`);
    throw new PayError('Платёжная система ответила неполными данными. Попробуйте ещё раз.');
  }
  await order.update({ transactionId: String(data.transactionId), payUrl: url.slice(0, 600) });
  return { order, url };
}

/** The payment confirmed: the coins once (the order switches to «paid» by a conditional update, in one transaction). */
async function credit(order, transactionId) {
  const { RubOrder, inTransaction } = db();
  return inTransaction(async (t) => {
    // Platega can confirm after cancellation: https://docs.platega.com/canceled-40029713e0
    const [changed] = await RubOrder.update({ status: 'paid', paidAt: new Date() }, {
      where: { id: order.id, status: { [Op.in]: ['created', 'canceled'] } }, transaction: t
    });
    if (!changed) return { credited: false, duplicate: true };
    const sp = require('./supportPack');
    if (sp.isPackage(order.packageKey)) { await sp.extend(order.userId, sp.monthsOf(order.packageKey), 'rub', t, new Date(), { plus: sp.isPlusPackage(order.packageKey) }); return { credited: true }; }
    // a purchase is credited even to a frozen wallet: the person paid; spending stays blocked while it is frozen
    await coins().move(order.userId, order.coins, { kind: 'purchase', opKey: `platega:${String(transactionId).slice(0, 80)}`, note: `Покупка за ${order.amount} ₽ · заказ №${order.id}`, allowFrozen: true }, t);
    return { credited: true };
  }).catch((err) => { if (/UNIQUE/i.test(String(err?.message))) return { credited: false, duplicate: true }; throw err; });
}

/**
 * The payment returned to the buyer (CHARGEBACKED): the coins of the order are taken back — as many as are on the balance,
 * not more than were bought; a spent rest is not claimed, the balance never goes below zero (decision DEC-09, COL-01).
 * Once per order (operation key chargeback:<order>), even from a frozen wallet. Returns how many were taken.
 */
async function takeBack(order, t) {
  if (!t) return db().inTransaction((transaction) => takeBack(order, transaction));
  const want = Math.trunc(Number(order.coins) || 0);
  if (want <= 0) return 0;
  const w = await db().DarkWallet.findOne({ where: { userId: String(order.userId) }, transaction: t });
  const n = Math.min(want, Math.max(0, Math.trunc(Number(w?.balance) || 0)));
  if (n <= 0) return 0;
  const r = await coins().move(order.userId, -n, { kind: 'chargeback', opKey: `chargeback:${order.id}`, note: `Возврат платежа · заказ №${order.id}`, allowFrozen: true }, t);
  return r.duplicate ? 0 : n;
}

/** Applies a status of a payment (from the callback or from a check). Idempotent. Returns what happened. */
async function applyStatus(order, { status, amount, currency, transactionId }) {
  if (status === 'CONFIRMED') {
    // not less than the order: a sum with the payer's commission on top (a setting of the shop at Platega) is still this order
    const cents = Math.round(Number(amount) * 100);
    if (!(cents >= order.amount * 100) || String(currency || 'RUB') !== 'RUB') {
      logger.warn(`Platega payment ${transactionId}: the sum ${amount} ${currency} does not match order #${order.id} (${order.amount} RUB)`);
      return 'mismatch';
    }
    const r = await credit(order, transactionId);
    if (r.credited) require('./referrals').onPurchase(order).catch((err) => logger.warn(`Referral purchase reward failed: ${err.message}`));
    return r.credited ? 'paid' : 'duplicate';
  }
  if (status === 'CANCELED') {
    await db().RubOrder.update({ status: 'canceled' }, { where: { id: order.id, status: 'created' } });
    return 'canceled';
  }
  if (status === 'CHARGEBACKED') {
    const taken = await db().inTransaction(async (transaction) => {
      // A concurrent callback may already have credited or reversed this order.
      const current = await db().RubOrder.findByPk(order.id, { transaction });
      if (current.status === 'chargeback') return 0;
      const paid = current.status === 'paid';
      await current.update({ status: 'chargeback' }, { transaction });
      if (!paid) return 0;
      const sp = require('./supportPack');
      if (!sp.isPackage(current.packageKey)) return takeBack(current, transaction);
      await sp.extend(current.userId, -sp.monthsOf(current.packageKey), 'rub', transaction, new Date(), { plus: sp.isPlusPackage(current.packageKey) });
      return 0;
    });
    logger.warn(`Platega chargeback for order #${order.id} (user ${order.userId}): ${taken} of ${order.coins} DARK Coins taken back`);
    return 'chargeback';
  }
  return 'ignored';
}

const same = (a, b) => { const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** The callback of Platega: { code, result } — code is the HTTP status to answer (Platega retries anything but 200). */
async function handleCallback(headers, body) {
  if (!enabled() || !same(headers['x-merchantid'], merchantId()) || !same(headers['x-secret'], secret())) return { code: 401, result: 'unauthorized' };
  const id = String(body?.id || '');
  if (!id) return { code: 200, result: 'empty' };
  const { RubOrder } = db();
  let order = await RubOrder.findOne({ where: { transactionId: id } });
  if (!order) { const m = /^rub:(\d+)$/.exec(String(body.payload || '')); if (m) order = await RubOrder.findByPk(Number(m[1])); }
  if (!order) { logger.warn(`Platega callback for an unknown payment ${id}`); return { code: 200, result: 'unknown' }; }
  if (!order.transactionId) {
    await RubOrder.update({ transactionId: id }, { where: { id: order.id, transactionId: null } });
    await order.reload();
  }
  if (order.transactionId !== id) return { code: 200, result: 'mismatch' };
  return { code: 200, result: await applyStatus(order, { status: body.status, amount: body.amount, currency: body.currency, transactionId: id }) };
}

/** The person came back from the form: ask Platega (a callback may come later). Returns the order, fresh. */
async function check(orderId, userId) {
  const { RubOrder } = db();
  const order = await RubOrder.findOne({ where: { id: Number(orderId) || 0, userId: String(userId) } });
  if (!order) return null;
  if (['created', 'canceled'].includes(order.status) && order.transactionId && enabled()) {
    try {
      const t = await api('GET', `/transaction/${encodeURIComponent(order.transactionId)}`);
      await applyStatus(order, { status: t.status, amount: t.paymentDetails?.amount, currency: t.paymentDetails?.currency, transactionId: order.transactionId });
    } catch (err) { logger.warn(`Platega status of order #${order.id}: ${err.message}`); }
    await order.reload();
  }
  return order;
}

// ---- for the platform's owners (/platform → «Платежи») ----
function utcDayStart(now, daysBack = 0) {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() - daysBack);
  return day;
}

/** Money that came in: rubles and paid orders today, for 7 and 30 days and all the time; the average check. */
async function stats(now = new Date()) {
  const { RubOrder } = db();
  const dayStart = utcDayStart(now);
  const since = (d) => ({ status: 'paid', paidAt: { [Op.gte]: d } });
  const [today, week, month, total, n, nToday, open, refunds] = await Promise.all([
    RubOrder.sum('amount', { where: since(dayStart) }), RubOrder.sum('amount', { where: since(utcDayStart(now, 6)) }),
    RubOrder.sum('amount', { where: since(utcDayStart(now, 29)) }), RubOrder.sum('amount', { where: { status: 'paid' } }),
    RubOrder.count({ where: { status: 'paid' } }), RubOrder.count({ where: since(dayStart) }),
    RubOrder.count({ where: { status: 'created', transactionId: { [Op.ne]: null } } }), RubOrder.count({ where: { status: 'chargeback' } })
  ]);
  return { today: today || 0, week: week || 0, month: month || 0, total: total || 0, count: n, countToday: nToday, open, chargebacks: refunds, avg: n ? Math.round((total || 0) / n) : 0 };
}

/**
 * The payment funnel of the last `days` days by the source of the visit (web/middleware/visitSource.js): how many times the
 * payment window was opened, how many orders were made, how many were paid and for how much. Rows: { source, opened,
 * orders, paid, sum }, the best first; totals in `all`. Orders made before the funnel existed have no source ("—").
 */
async function funnel(days = 30, now = new Date()) {
  const { RubOrder, CheckoutOpen, sequelize } = db();
  const since = utcDayStart(now, Math.max(0, Math.trunc(days) - 1));
  const [opens, orders] = await Promise.all([
    CheckoutOpen.findAll({ where: { day: { [Op.gte]: since.toISOString().slice(0, 10) } }, attributes: ['source', [sequelize.fn('SUM', sequelize.col('opened')), 'n']], group: ['source'], raw: true }),
    RubOrder.findAll({ where: { createdAt: { [Op.gte]: since } }, attributes: ['source', 'status', 'amount'], raw: true })
  ]);
  const rows = new Map();
  const row = (k) => { const key = k || '—'; if (!rows.has(key)) rows.set(key, { source: key, opened: 0, orders: 0, paid: 0, sum: 0 }); return rows.get(key); };
  for (const o of opens) row(o.source).opened += Number(o.n) || 0;
  for (const o of orders) { const r = row(o.source); r.orders++; if (o.status === 'paid') { r.paid++; r.sum += o.amount; } }
  const list = [...rows.values()].sort((a, b) => b.sum - a.sum || b.paid - a.paid || b.opened - a.opened);
  const all = list.reduce((t, r) => ({ opened: t.opened + r.opened, orders: t.orders + r.orders, paid: t.paid + r.paid, sum: t.sum + r.sum }), { opened: 0, orders: 0, paid: 0, sum: 0 });
  return { days, rows: list, all };
}

/**
 * Are the shop's keys accepted? Asks Platega about a transaction that cannot exist: «not found» means the keys work,
 * 401 means they do not. Returns { ok, text }.
 */
async function ping() {
  if (!enabled()) return { ok: false, text: 'Ключи не заданы: впишите PLATEGA_MERCHANT_ID и PLATEGA_SECRET в .env и перезапустите бота.' };
  try {
    const res = await fetchDirect(`${apiBase()}/transaction/00000000-0000-0000-0000-000000000000`, { method: 'GET', signal: AbortSignal.timeout(REQUEST_MS), headers: { 'X-MerchantId': merchantId(), 'X-Secret': secret() } }, fetchImpl);
    if (res.status === 401 || res.status === 403) return { ok: false, text: 'Platega не приняла ключи (401): проверьте PLATEGA_MERCHANT_ID и PLATEGA_SECRET.' };
    if (res.status === 404 || res.ok || res.status === 400) return { ok: true, text: 'Platega отвечает и принимает ключи магазина.' };
    return { ok: false, text: `Platega ответила ${res.status}. Попробуйте позже.` };
  } catch (err) {
    return { ok: false, text: `Platega недоступна: ${err.message}` };
  }
}

/** The owner asks Platega about one order again (a lost callback). Returns the order, fresh. */
async function recheck(orderId) {
  const order = await db().RubOrder.findByPk(Number(orderId) || 0);
  if (!order) throw new PayError('Заказ не найден.');
  return check(order.id, order.userId);
}

module.exports = { takeBack, emailOf, setEmail, rememberDiscordEmail, cleanEmail, stats, funnel, ping, recheck, PayError, MAX_RUB, PACKAGE_DEFAULTS, TITLE, enabled, packages, setPackages, quote, createPayment, credit, applyStatus, handleCallback, check, _setFetch: (f) => { fetchImpl = f; } };
