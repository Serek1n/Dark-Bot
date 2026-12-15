// /wallet — a signed-in person's DARK Coins: balance, the daily bonus, rewards that wait, the journal, and buying coins for
// Telegram Stars (an order is made here for HIS wallet, paid in the Telegram bot).
// The order's page link goes to t.me: the forms of the site may only post to the site itself (CSP form-action 'self').
const express = require('express');
const { signedIn } = require('../middleware/ensureAuth');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
const coins = () => require('../../bot/modules/darkCoins');
const shop = () => require('../../bot/modules/telegramShop');
const rub = () => require('../../bot/modules/rubShop');
const db = () => require('../../db');
require('../../shared/time'); // fmtDate / fmtNum for the templates
const limit = rateLimit({ windowMs: 60 * 1000, max: 15, message: 'Слишком много запросов. Подождите минуту.' });
const checkout = require('../checkout');
const back = (q) => `/wallet${q ? `?${q}` : ''}`;

router.get('/', signedIn, async (req, res) => {
  const me = req.user.id;
  const { DarkCoinPending, DarkCoinOrder, RubOrder } = db();
  const [rubPackages, buyerEmail, rubOrders] = await Promise.all([rub().packages(), db().UserEmail.findByPk(me), RubOrder.findAll({ where: { userId: me }, order: [['id', 'DESC']], limit: 10 })]);
  // back from the payment form (or a fresh order): its state, asked from Platega when the callback is late
  const rubId = Number(req.query.paid || req.query.payfail || req.query.pay) || 0;
  const rubOrder = rubId ? await rub().check(rubId, me) : null;
  const [balance, log, pending, daily, earn, packages, orders, frozen] = await Promise.all([
    coins().balanceOf(me), coins().history(me, 30),
    DarkCoinPending.findAll({ where: { wallet: me }, order: [['id', 'DESC']], limit: 20 }),
    coins().dailyState(me), coins().earnSettings(), shop().packages(),
    DarkCoinOrder.findAll({ where: { userId: me }, order: [['id', 'DESC']], limit: 10 }),
    coins().isFrozen(me)
  ]);
  let order = null; let orderLink = null;
  if (req.query.order) {
    order = await DarkCoinOrder.findOne({ where: { id: Number(req.query.order) || 0, userId: me, status: 'created' } });
    if (order) orderLink = `https://t.me/${await shop().username().catch(() => null)}?start=${order.token}`;
  }
  const spEnding = require('../../bot/modules/supportPack').endingSoon(await require('../../bot/modules/supportPack').status(me)); // the notice before Support Pack ends
  const refStats = await require('../../bot/modules/referrals').summary(me);
  const refLink = `${String(process.env.WEB_BASE_URL || '').replace(/\/+$/, '')}/?ref=${me}`;
  res.render('wallet/index', { spEnding, refStats, refLink, REF: require('../../bot/modules/referrals').REWARD, buyerEmail, needEmail: req.query.need === 'email', editEmail: req.query.email === 'edit', rubPackages, rubOrders, rubOrder, rubOn: rub().enabled(), R: rub(), pick: String(req.query.pick || ''), paySoon: req.query.pay === 'soon', order, orderLink, title: 'Кошелёк DARK Coins', balance, log, pending, daily, earn, packages, orders, frozen, tg: shop().enabled() && (await shop().status()).ok,
    done: req.query.done || null, got: Number(req.query.got) || 0, error: req.query.err ? String(req.query.err).slice(0, 200) : null });
});

router.post('/daily', signedIn, limit, async (req, res) => {
  try {
    const r = await coins().claimDaily(req.user.id);
    res.redirect(back(r.held ? 'done=held' : `done=daily&got=${r.amount}`));
  } catch (e) {
    if (!(e instanceof coins().CoinError)) throw e;
    res.redirect(back(`err=${encodeURIComponent(e.message)}`));
  }
});

router.post('/buy', signedIn, limit, async (req, res) => {
  try {
    // back to the wallet with the order: the page shows the button to Telegram (a form may not redirect to another site)
    const { order } = await shop().createOrder(req.user.id, String(req.body.pkg || ''));
    res.redirect(back(`order=${order.id}`));
  } catch (e) {
    if (!(e instanceof shop().ShopError) && !(e instanceof coins().CoinError)) throw e;
    res.redirect(back(`err=${encodeURIComponent(e.message)}`));
  }
});

// «Оплатить» a tariff or a sum of one's own in rubles (Platega). Without the payment keys: the stub message.
router.post('/pay', signedIn, limit, async (req, res) => {
  const choice = { pkg: String(req.body.pkg || '') };
  if (checkout.wantsJson(req)) return checkout.payJson(req, res, choice.pkg); // the payment window
  try {
    const { order } = await rub().createPayment(req.user.id, choice, { source: require('../middleware/visitSource').orderSource(req) });
    res.redirect(back(`pay=${order.id}#rub`)); // the page shows the link to the form (a form may not redirect to another site)
  } catch (e) {
    if (!(e instanceof rub().PayError) && !(e instanceof coins().CoinError)) throw e;
    if (e.needEmail) return res.redirect(back(`need=email&pick=${encodeURIComponent(choice.pkg)}#rub`));
    if (e.stub) return res.redirect(back(`pay=soon&pick=${encodeURIComponent(choice.pkg)}#rub`));
    res.redirect(back(`err=${encodeURIComponent(e.message)}#rub`));
  }
});

// The payment window was opened (web/public/js/checkout.js): the first step of the funnel on /platform «Платежи»
const openLimit = rateLimit({ windowMs: 60 * 1000, max: 30, message: 'Слишком много запросов.' });
router.post('/checkout-open', signedIn, openLimit, async (req, res) => {
  await checkout.countOpen(req).catch(() => {});
  res.status(204).end();
});

// The buyer's email for purchases (refunds, disputes): typed here when Discord gave none, or to change it
router.post('/email', signedIn, limit, async (req, res) => {
  try {
    await rub().setEmail(req.user.id, req.body.email);
    const pick = String(req.body.pick || '').replace(/[^a-z_]/g, '').slice(0, 10);
    if (req.body.back === 'support') return res.redirect(`/support-pack?done=email${pick ? `&pick=${pick}` : ''}#buy`);
    res.redirect(back(`done=email${pick ? `&pick=${pick}` : ''}#rub`));
  } catch (e) {
    if (!(e instanceof rub().PayError)) throw e;
    res.redirect(back(`err=${encodeURIComponent(e.message)}&email=edit#rub`));
  }
});

module.exports = router;
