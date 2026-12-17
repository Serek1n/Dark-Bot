// «Вебхуки → Исходящие» and «Вебхуки → API-ключи» (docs/plan/06-SECURITY-REVIEW-API.md): events of the bus to the admins'
// own https addresses (bot/modules/outboundHooks.js) and keys for /api/v1/ext (bot/modules/apiKeys.js). Both send the
// server's data out or move its coins, so both are for the owner and administrators only (web/utils/rights.js «full»),
// whatever scopes «Права доступа» gave. A secret and a key are shown once, right after they are made.
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild } = require('../../discordApi');
const { saved } = require('../../utils/common');
const { rateLimit } = require('../../middleware/rateLimit');

const router = express.Router();
const out = () => require('../../../bot/modules/outboundHooks');
const keys = () => require('../../../bot/modules/apiKeys');
const db = () => require('../../../db');
const limit = rateLimit({ windowMs: 60_000, max: 20, message: 'Слишком много действий. Подождите минуту.' });
const OUT = 'webhooks-outbound';
const KEYS = 'api-keys';

function fullOnly(req, res, next) {
  if (require('../../utils/rights').panelRights(req).full) return next();
  return res.status(403).render('error', { message: 'Исходящие вебхуки и API-ключи настраивают только владелец сервера и администраторы: они отдают данные сервера наружу.' });
}
const back = (guildId, page, err) => `/dashboard/${guildId}/${page}?error=${encodeURIComponent(err.message || String(err))}`;
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const take = (req, name) => { const v = req.session?.[name] || null; if (req.session) delete req.session[name]; return v; };

// ---------------------------------------------------------------- outgoing webhooks
router.get(`/:guildId/${OUT}`, ensureGuildAccess, fullOnly, async (req, res) => {
  const { guildId } = req.params;
  const [guild, rows] = await Promise.all([getGuild(guildId), db().OutboundHook.findAll({ where: { guildId }, order: [['id', 'ASC']] })]);
  const ownerSp = await require('../../../bot/modules/supportPack').ownerHasSp(guild?.owner_id, { fresh: true }).catch(() => false);
  const fresh = take(req, 'outboundSecret');
  const tested = take(req, 'outboundPing');
  const { EVENTS } = require('../../../bot/utils/domainEvents');
  res.render('dashboard/webhooks-outbound', {
    guild, active: OUT, ownerSp, max: ownerSp ? out().MAX_SP : out().MAX_FREE, perMinute: out().PER_MINUTE, disableAfter: out().DISABLE_AFTER,
    events: Object.entries(EVENTS).map(([key, e]) => ({ key, title: e.title, fields: e.fields })),
    hooks: rows.map((h) => ({ ...h.get({ plain: true }), list: out().eventsOf(h), log: out().logOf(h) })),
    fresh: fresh && rows.some((h) => h.id === fresh.id) ? fresh : null, tested,
    error: req.query.error ? String(req.query.error).slice(0, 200) : null
  });
});

router.post(`/:guildId/${OUT}`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const { guildId } = req.params;
  try {
    const guild = await getGuild(guildId);
    const { row, secret } = await out().create(guildId, guild?.owner_id, { name: req.body.name, url: req.body.url, events: list(req.body.events) }, { createdBy: req.user?.id || null });
    if (req.session) req.session.outboundSecret = { id: row.id, secret };
    res.redirect(saved(guildId, OUT, 'created'));
  } catch (err) { res.redirect(back(guildId, OUT, err)); }
});

router.post(`/:guildId/${OUT}/:id(\\d+)`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const { guildId } = req.params;
  try {
    await out().update(guildId, req.params.id, { name: req.body.name, url: req.body.url, events: list(req.body.events) });
    res.redirect(saved(guildId, OUT));
  } catch (err) { res.redirect(back(guildId, OUT, err)); }
});

router.post(`/:guildId/${OUT}/:id(\\d+)/:action(on|off)`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const row = await out().setEnabled(req.params.guildId, req.params.id, req.params.action === 'on');
  res.redirect(saved(req.params.guildId, OUT, row ? undefined : 'invalid'));
});

router.post(`/:guildId/${OUT}/:id(\\d+)/rotate`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const r = await out().rotate(req.params.guildId, req.params.id);
  if (r && req.session) req.session.outboundSecret = { id: r.row.id, secret: r.secret };
  res.redirect(saved(req.params.guildId, OUT, r ? 'secretnew' : 'invalid'));
});

router.post(`/:guildId/${OUT}/:id(\\d+)/ping`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const { guildId } = req.params;
  try {
    const r = await out().ping(guildId, req.params.id);
    if (req.session) req.session.outboundPing = { id: Number(req.params.id), ok: r.ok, status: r.status || 0, error: r.error || null, ms: r.ms || 0 };
    res.redirect(`/dashboard/${guildId}/${OUT}#out-${Number(req.params.id)}`);
  } catch (err) { res.redirect(back(guildId, OUT, err)); }
});

router.post(`/:guildId/${OUT}/:id(\\d+)/delete`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const ok = await out().remove(req.params.guildId, req.params.id);
  res.redirect(saved(req.params.guildId, OUT, ok ? 'deleted' : 'invalid'));
});

// ---------------------------------------------------------------- API keys
router.get(`/:guildId/${KEYS}`, ensureGuildAccess, fullOnly, async (req, res) => {
  const { guildId } = req.params;
  const [guild, rows] = await Promise.all([getGuild(guildId), db().ApiKey.findAll({ where: { guildId }, order: [['id', 'ASC']] })]);
  const ownerSp = await require('../../../bot/modules/supportPack').ownerHasSp(guild?.owner_id, { fresh: true }).catch(() => false);
  const fresh = take(req, 'apiKeyFresh');
  const today = {};
  for (const k of rows) if (keys().scopesOf(k).includes('economy.write')) today[k.id] = await keys().movedToday(k).catch(() => 0);
  const base = String(process.env.WEB_BASE_URL || '').replace(/\/+$/, '');
  res.render('dashboard/api-keys', {
    guild, active: KEYS, ownerSp, max: ownerSp ? keys().MAX_SP : keys().MAX_FREE, perMinute: keys().PER_MINUTE, scopes: keys().SCOPES,
    expiry: keys().EXPIRY_DAYS, maxOp: keys().MAX_OP, dailyMax: keys().DAILY_MAX, base: base || '',
    keys: rows.map((k) => ({ ...k.get({ plain: true }), list: keys().scopesOf(k), today: today[k.id] ?? null, expired: Boolean(k.expiresAt && new Date(k.expiresAt) <= new Date()) })),
    fresh: fresh && rows.some((k) => k.id === fresh.id) ? fresh : null,
    error: req.query.error ? String(req.query.error).slice(0, 200) : null
  });
});

router.post(`/:guildId/${KEYS}`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const { guildId } = req.params;
  try {
    const guild = await getGuild(guildId);
    const { row, key } = await keys().create(guildId, guild?.owner_id, { name: req.body.name, scopes: list(req.body.scopes), dailyLimit: req.body.dailyLimit, days: req.body.days }, { createdBy: req.user?.id || null });
    if (req.session) req.session.apiKeyFresh = { id: row.id, key };
    res.redirect(saved(guildId, KEYS, 'keycreated'));
  } catch (err) { res.redirect(back(guildId, KEYS, err)); }
});

router.post(`/:guildId/${KEYS}/:id(\\d+)`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const { guildId } = req.params;
  try {
    await keys().update(guildId, req.params.id, { name: req.body.name, scopes: list(req.body.scopes), dailyLimit: req.body.dailyLimit });
    res.redirect(saved(guildId, KEYS));
  } catch (err) { res.redirect(back(guildId, KEYS, err)); }
});

router.post(`/:guildId/${KEYS}/:id(\\d+)/delete`, limit, ensureGuildAccess, fullOnly, async (req, res) => {
  const ok = await keys().revoke(req.params.guildId, req.params.id);
  res.redirect(saved(req.params.guildId, KEYS, ok ? 'deleted' : 'invalid'));
});

module.exports = router;
