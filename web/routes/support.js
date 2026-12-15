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
const checkout = require('../checkout');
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
  const trial = me ? await sp().trialFor(me, s) : false; // the first month at the trial price
  const looks = me ? await require('../../bot/modules/spCosmetics').choicesFor(me) : null; // the profile card frames
  res.render('support/index', {
    title: 'Support Pack', me, s, trial, status, ending: sp().endingSoon(status), looks, balance, buyerEmail, orders, order: order && sp().isPackage(order.packageKey) ? order : null,
    P: sp().PACKAGES, A: ads(), SPT: require('../../bot/modules/spTags'), rubOn: rub().enabled(), key: coins().newKey(),
    needEmail: req.query.need === 'email', paySoon: req.query.pay === 'soon', pick: String(req.query.pick || ''),
    done: req.query.done || null, error: req.query.err ? String(req.query.err).slice(0, 200) : null
  });
});

router.post('/pay', signedIn, limit, async (req, res) => {
  const pkg = String(req.body.pkg || '');
  if (!sp().isPackage(pkg)) return checkout.wantsJson(req) ? res.status(400).json({ error: req.lang === 'en' ? 'No such term.' : 'Такого срока нет.' }) : res.redirect(back('err=' + encodeURIComponent('Такого срока нет.')));
  if (checkout.wantsJson(req)) return checkout.payJson(req, res, pkg); // the payment window
  try {
    const { order } = await rub().createPayment(req.user.id, { pkg }, { source: require('../middleware/visitSource').orderSource(req) });
    res.redirect(back(`pay=${order.id}#order`));
  } catch (e) {
    if (!(e instanceof rub().PayError) && !(e instanceof coins().CoinError)) throw e;
    if (e.needEmail) return res.redirect(back(`need=email&pick=${pkg}#email`));
    if (e.stub) return res.redirect(back(`pay=soon&pick=${pkg}#buy`));
    res.redirect(back(`err=${encodeURIComponent(e.message)}#buy`));
  }
});

router.post('/coins', signedIn, limit, async (req, res) => {
  const key = /^[a-f0-9]{24}(-[ps])?$/.test(String(req.body.key || '')) ? String(req.body.key) : coins().newKey();
  try {
    const plus = req.body.plus === '1';
    await sp().buyWithCoins(req.user.id, key, { plus });
    res.redirect(back(plus ? 'done=coinsplus' : 'done=coins'));
  } catch (e) {
    if (!(e instanceof sp().SupportError) && !(e instanceof coins().CoinError)) throw e;
    res.redirect(back(`err=${encodeURIComponent(e.message)}#buy`));
  }
});

// The frame of the profile card: allowed or not is decided by the status in the database (bot/modules/spCosmetics.js)
router.post('/frame', signedIn, limit, async (req, res) => {
  try {
    const k = await require('../../bot/modules/spCosmetics').setFrame(req.user.id, String(req.body.frame || ''));
    res.redirect(back(`done=${k ? 'frame' : 'noframe'}#looks`));
  } catch (e) {
    if (!(e instanceof sp().SupportError)) throw e;
    res.redirect(back(`err=${encodeURIComponent(e.message)}#looks`));
  }
});

// /support-pack/tags — new SP-tags waiting for a check; owners with Support Pack+ vote for or against them
router.get('/tags', signedIn, async (req, res) => {
  const T = require('../../bot/modules/spTags');
  const [plus, list] = await Promise.all([sp().isPlus(req.user.id), T.pending(req.user.id)]);
  res.render('support/tags', { title: 'Новые SP-теги', plus, list, me: req.user.id, T, done: req.query.done || null, error: req.query.err ? String(req.query.err).slice(0, 200) : null });
});
router.post('/tags/:id(\\d+)', signedIn, limit, async (req, res) => {
  const T = require('../../bot/modules/spTags');
  try {
    const tag = await T.vote(req.user.id, req.params.id, req.body.vote === 'yes');
    res.redirect(`/support-pack/tags?done=${tag.status === 'pending' ? 'voted' : tag.status}`);
  } catch (e) {
    if (!(e instanceof T.TagError)) throw e;
    res.redirect(`/support-pack/tags?err=${encodeURIComponent(e.message)}`);
  }
});

module.exports = router;
