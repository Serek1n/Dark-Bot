const express = require('express');
const passport = require('passport');
require('../../shared/time'); // fmtDate / fmtNum for the templates
require('../../shared/plural'); // countOf for the templates

const router = express.Router();

// ?next=/appeals… : where to come back after signing in. Only the public pages (appeals, communities, the platform page) are
// accepted — never another site.
const safeNext = (v) => (typeof v === 'string' && /^\/(appeals(\/\d{1,10}|\/new)?|(?:communities|designs)(\/\d{1,10})?|platform|wallet|support-pack|me)(\?[\w=&%.-]{0,200})?(#[\w-]{1,60})?$/.test(v) ? v : null);
router.get('/login', (req, res, next) => {
  const to = safeNext(req.query.next);
  if (to && req.session) req.session.returnTo = to;
  next();
}, passport.authenticate('discord'));

router.get(
  '/callback',
  passport.authenticate('discord', { failureRedirect: '/', keepSessionInfo: true }),
  async (req, res) => {
    // the referral program: a first sign-in after an invitation link (the cookie of web/middleware/visitSource.js)
    if (req.visitRef && req.user?.id) {
      await require('../../bot/modules/referrals').bind(req.user.id, req.visitRef).catch(() => null);
      res.clearCookie(require('../middleware/visitSource').COOKIE_REF, { path: '/' });
    }
    const to = safeNext(req.session?.returnTo);
    if (req.session) delete req.session.returnTo;
    res.redirect(to || '/dashboard');
  }
);

// A test access for the payment provider's moderators (who have no account on our servers): with DEMO_LOGIN_KEY in .env
// (at least 24 characters), /auth/demo accepts the key in a form and signs in as a separate test user with no servers.
// The test account can see the wallet, tariffs, payment and the catalog.
// DEMO_USER_ID may not be the ID of an owner of the bot: the test access would then open every server and «Платформа DARK».
const DEMO_FALLBACK = '100000000000000777';
const DEMO_ID = () => {
  const id = String(process.env.DEMO_USER_ID || '');
  const owners = (process.env.BOT_OWNER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return /^\d{17,20}$/.test(id) && !owners.includes(id) ? id : DEMO_FALLBACK;
};
function demoKeyOk(given) {
  const key = String(process.env.DEMO_LOGIN_KEY || '');
  if (key.length < 24) return false;
  return require('../security').matchesSecret(given, key);
}
router.get('/demo', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if ((process.env.DEMO_LOGIN_KEY || '').length < 24) return res.status(404).render('error', { message: 'Страница не найдена.' });
  return res.render('demo-login');
});
router.post('/demo', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!demoKeyOk(req.body?.key)) return res.status(404).render('error', { message: 'Страница не найдена.' });
  const user = { id: DEMO_ID(), username: 'test-access', global_name: 'Тестовый доступ', avatar: null, guilds: [], guildsAt: Date.now(), guildsOkAt: Date.now() + 10 * 365 * 86400000, demo: true };
  req.session.regenerate((err) => {
    if (err) return next(err);
    req.login(user, (e) => (e ? next(e) : res.redirect('/wallet')));
  });
});

/** The Discord token of this session stops working at Discord too, not only here. Best effort: never holds the logout up. */
function revokeToken(user) {
  try {
    const { decrypt } = require('../../db/crypto');
    const token = user?.accessToken ? decrypt(user.accessToken) : null;
    if (!token || !process.env.DISCORD_CLIENT_ID || !process.env.DISCORD_CLIENT_SECRET) return;
    const body = new URLSearchParams({ token, token_type_hint: 'access_token', client_id: process.env.DISCORD_CLIENT_ID, client_secret: process.env.DISCORD_CLIENT_SECRET });
    require('axios').post('https://discord.com/api/oauth2/token/revoke', body.toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 5000 }).catch(() => {});
  } catch { /* nothing to revoke */ }
}

function logout(req, res, next) {
  revokeToken(req.user);
  req.logout((err) => {
    if (err) return next(err);
    req.session.destroy(() => res.redirect('/'));
  });
}
router.post('/logout', logout);
// Logging out is POST only: a link on another site must not be able to sign an admin out.

module.exports = router;
module.exports.safeNext = safeNext;
module.exports.demoKeyOk = demoKeyOk;
module.exports.demoId = DEMO_ID;
