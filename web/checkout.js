// The payment window (web/public/js/checkout.js, web/views/partials/checkout.ejs) of /wallet and /support-pack: it posts the
// tariff and the buyer's email with fetch and gets JSON back — the address of the provider's payment page or what went
// wrong — instead of the page reloading. A form post without the window (no JavaScript) still gets the old redirects.
// The browser goes to the payment page itself (location), as a form may only post to this site (CSP form-action 'self').
const rub = () => require('../bot/modules/rubShop');
const coins = () => require('../bot/modules/darkCoins');
const i18n = () => require('../i18n');

/** The request comes from the payment window (fetch with Accept: application/json). */
const wantsJson = (req) => /application\/json/.test(String(req.get('accept') || ''));

/** Saves the email typed in the window (if any) and makes the order; answers { payUrl, orderId } or { error, field?, stub? }. */
async function payJson(req, res, pkg) {
  const say = (text) => (req.lang === 'en' ? i18n().t(text, 'en') : text);
  try {
    const email = String(req.body.email || '').trim();
    if (email) {
      const had = await rub().emailOf(req.user.id);
      if (had !== email) {
        try { await rub().setEmail(req.user.id, email); } catch (e) {
          if (e instanceof rub().PayError) return res.status(400).json({ error: say(e.message), field: 'email' });
          throw e;
        }
      }
    }
    const { order, url } = await rub().createPayment(req.user.id, { pkg }, { source: require('./middleware/visitSource').orderSource(req) });
    res.json({ orderId: order.id, payUrl: url });
  } catch (e) {
    if (!(e instanceof rub().PayError) && !(e instanceof coins().CoinError)) throw e;
    res.status(e.stub ? 503 : 400).json({ error: say(e.message), field: e.needEmail ? 'email' : undefined, stub: Boolean(e.stub) });
  }
}

/** The payment window was opened: one more in today's counter of the visitor's source (no person is stored). */
async function countOpen(req) {
  const source = require('./middleware/visitSource').orderSource(req);
  const day = new Date().toISOString().slice(0, 10);
  await require('../db').sequelize.query('INSERT INTO checkout_opens (day, source, opened) VALUES (?, ?, 1) ON CONFLICT (day, source) DO UPDATE SET opened = opened + 1', { replacements: [day, source] });
}

module.exports = { wantsJson, payJson, countOpen };
