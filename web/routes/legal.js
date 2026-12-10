// The public documents and support — always open, before and after signing in.
//   /terms, /privacy — the User agreement and the Privacy policy on the payment provider's templates (Platega), filled
//   with the service's name, the date and the contacts; /terms/bot, /privacy/bot — the detailed rules and data of the
//   Discord bot (required by Discord for the app profile); /support — how to reach the team.
const express = require('express');
const support = require('../utils/support');
require('../../shared/time'); // fmtDate / fmtNum for the templates

const router = express.Router();

// Date the texts were last edited. Bump it whenever the documents change.
const UPDATED = '2 декабря 2026 г.';
const BOT_UPDATED = '10 декабря 2026 г.';

function contact() {
  return process.env.CONTACT_INFO || 'владельцу бота в Discord (контакты указаны в описании приложения)';
}
const common = () => ({ updated: UPDATED, service: support.serviceName(), contactLine: support.line() });

router.get('/terms', (req, res) => res.render('legal/agreement', { ...common(), title: 'Пользовательское соглашение' }));
router.get('/privacy', (req, res) => res.render('legal/policy', { ...common(), title: 'Политика конфиденциальности' }));
router.get('/terms/bot', (req, res) => res.render('legal/terms-bot', { updated: BOT_UPDATED, contact: contact(), title: 'Условия использования бота' }));
router.get('/privacy/bot', (req, res) => res.render('legal/privacy-bot', { updated: BOT_UPDATED, contact: contact(), title: 'Данные бота Dark' }));
router.get('/support', (req, res) => res.render('legal/support', { contacts: support.contacts(), title: 'Поддержка' }));

module.exports = router;
