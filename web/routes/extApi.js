// The outside API of servers: /api/v1/ext (docs/plan/06-SECURITY-REVIEW-API.md, bot/modules/apiKeys.js). A site or a game
// server of the owners calls it with «Authorization: Bearer <key>». It is mounted before the session, passport and the
// CSRF guard: no cookie is read, the key alone says which server it is about. No CORS headers — a page in a browser cannot
// read the answers. Every answer is JSON: { ok: true, ... } or { ok: false, error: { code, message } }.
const express = require('express');
const keys = () => require('../../bot/modules/apiKeys');

const router = express.Router();
const client = () => require('../botBridge').getClient?.();

router.use((req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }); next(); });
router.use(express.json({ limit: '8kb', type: () => true }));

// every request: the key first
router.use(async (req, res, next) => {
  try {
    req.apiKey = await keys().authenticate(req.headers.authorization, req.ip || req.socket?.remoteAddress || '?');
    next();
  } catch (err) { next(err); }
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((data) => res.json({ ok: true, ...data })).catch(next);

router.get('/server', wrap(async (req) => {
  keys().need(req.apiKey, 'server.read');
  return { server: keys().guildInfo(client(), req.apiKey.guildId) };
}));
router.get('/members/:userId', wrap(async (req) => {
  keys().need(req.apiKey, 'members.read');
  return { member: await keys().member(req.apiKey.guildId, req.params.userId) };
}));
router.get('/links/:provider/:externalId', wrap(async (req) => {
  keys().need(req.apiKey, 'members.read');
  return { member: await keys().byLink(client(), req.apiKey.guildId, req.params.provider, req.params.externalId) };
}));
router.get('/leaderboard', wrap(async (req) => {
  keys().need(req.apiKey, 'members.read');
  return { leaderboard: await keys().leaderboard(req.apiKey.guildId, { track: String(req.query.track || 'total'), limit: req.query.limit }) };
}));
router.post('/members/:userId/coins', wrap(async (req) => ({ result: await keys().moveCoins(req.apiKey, req.params.userId, req.body || {}) })));

router.use((req, res) => res.status(404).json({ ok: false, error: { code: 'not_found', message: 'Нет такого метода API.' } }));
router.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ ok: false, error: { code: 'too_large', message: 'Тело запроса — до 8 КБ.' } });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, error: { code: 'json', message: 'Тело запроса — JSON.' } });
  if (err instanceof keys().ApiError) {
    if (err.retryAfter) res.set('Retry-After', String(err.retryAfter));
    return res.status(err.status).json({ ok: false, error: { code: err.code, message: err.message } });
  }
  require('../../bot/utils/logger').error(`[ext-api] ${req.method} ${req.path} (key ${req.apiKey?.prefix || '-'}): ${err.message}`);
  return res.status(500).json({ ok: false, error: { code: 'internal', message: 'Внутренняя ошибка. Попробуйте позже.' } });
});

module.exports = router;
