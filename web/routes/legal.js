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
const BOT_UPDATED = '18 декабря 2026 г.';

function contact() {
  return process.env.CONTACT_INFO || 'владельцу бота в Discord (контакты указаны в описании приложения)';
}
// description and canonical address for search engines (partials/head)
const seo = (path, description) => ({ path, description });
const common = () => ({ updated: UPDATED, service: support.serviceName(), contactLine: support.line() });

router.get('/terms', (req, res) => res.render('legal/agreement', { ...common(), title: 'Пользовательское соглашение', seo: seo('/terms', 'Пользовательское соглашение сервиса Dark Bot: условия использования сайта, панели управления и платных услуг.') }));
router.get('/privacy', (req, res) => res.render('legal/policy', { ...common(), title: 'Политика конфиденциальности', seo: seo('/privacy', 'Политика конфиденциальности Dark Bot: какие данные собирает сайт, как они используются, хранятся и защищаются.') }));
router.get('/terms/bot', (req, res) => res.render('legal/terms-bot', { updated: BOT_UPDATED, contact: contact(), title: 'Условия использования бота', seo: seo('/terms/bot', 'Условия использования Discord-бота Dark: что запрещено, модерация, каталог сообществ, DARK Coins, музыка.') }));
router.get('/privacy/bot', (req, res) => res.render('legal/privacy-bot', { updated: BOT_UPDATED, contact: contact(), title: 'Данные бота Dark', seo: seo('/privacy/bot', 'Какие данные Discord хранит бот Dark, сколько и зачем, как получить их копию или удалить.') }));
router.get('/support', (req, res) => res.render('legal/support', { contacts: support.contacts(), title: 'Поддержка', seo: seo('/support', 'Поддержка Dark Bot: как связаться с командой по вопросам оплаты, работы бота и панели.') }));

module.exports = router;
