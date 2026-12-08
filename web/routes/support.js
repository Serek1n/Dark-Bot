// /support-pack — Support Pack: what it gives, the person's status (active / Support Alumni), and paying for it: a month or a
// year in rubles (Platega, the same orders as the wallet's) or a month for DARK Coins after months paid in rubles.
// Nothing renews by itself. Open to everyone; paying needs signing in.
const express = require('express');
const { signedIn } = require('../middleware/ensureAuth');
const { rateLimit } = require('../middleware/rateLimit');

const router = express.Router();
const sp = () => require('../../bot/modules/supportPack');
const rub = () => require('../../bot/modules/rubShop');
const coins = () => require('../../bot/modules/darkCoins');
const ads = () => require('../../bot/modules/communityAds');
const db = () => require('../../db');
require('../../shared/time'); // fmtDate / fmtNum for the templates
const limit = rateLimit({ windowMs: 60 * 1000, max: 15, message: 'Слишком много запросов. Подождите минуту.' });
const back = (q) => `/support-pack${q ? `?${q}` : ''}`;

router.get('/', async (req, res) => {
  const me = req.isAuthenticated?.() ? req.user.id : null;
  const s = await sp().settings();
  const [status, balance, buyerEmail, orders] = me
    ? await Promise.all([sp().status(me), coins().balanceOf(me), db().UserEmail.findByPk(me),
      db().RubOrder.findAll({ where: { userId: me, packageKey: Object.keys(sp().PACKAGES) }, order: [['id', 'DESC']], limit: 10 })])
    : [null, 0, null, []];
  const orderId = me ? Number(req.query.paid || req.query.payfail || req.query.pay) || 0 : 0;
  const order = orderId ? await rub().check(orderId, me) : null;
  res.render('support/index', {
    title: 'Support Pack', me, s, status, balance, buyerEmail, orders, order: order && sp().isPackage(order.packageKey) ? order : null,
    P: sp().PACKAGES, A: ads(), rubOn: rub().enabled(), key: coins().newKey(),
    needEmail: req.query.need === 'email', paySoon: req.query.pay === 'soon', pick: String(req.query.pick || ''),
    done: req.query.done || null, error: req.query.err ? String(req.query.err).slice(0, 200) : null
  });
});

router.post('/pay', signedIn, limit, async (req, res) => {
  const pkg = String(req.body.pkg || '');
  if (!sp().isPackage(pkg)) return res.redirect(back('err=' + encodeURIComponent('Такого срока нет.')));
  try {
    const { order } = await rub().createPayment(req.user.id, { pkg });
    res.redirect(back(`pay=${order.id}#order`));
  } catch (e) {
    if (!(e instanceof rub().PayError) && !(e instanceof coins().CoinError)) throw e;
    if (e.needEmail) return res.redirect(back(`need=email&pick=${pkg}#email`));
    if (e.stub) return res.redirect(back(`pay=soon&pick=${pkg}#buy`));
    res.redirect(back(`err=${encodeURIComponent(e.message)}#buy`));
  }
});

router.post('/coins', signedIn, limit, async (req, res) => {
  const key = /^[a-f0-9]{24}$/.test(String(req.body.key || '')) ? String(req.body.key) : coins().newKey();
  try {
    await sp().buyWithCoins(req.user.id, key);
    res.redirect(back('done=coins'));
  } catch (e) {
    if (!(e instanceof sp().SupportError) && !(e instanceof coins().CoinError)) throw e;
    res.redirect(back(`err=${encodeURIComponent(e.message)}#buy`));
  }
});

module.exports = router;
