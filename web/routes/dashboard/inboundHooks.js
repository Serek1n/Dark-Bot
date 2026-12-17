// «Вебхуки → Входящие»: addresses where outside services post JSON, the field map into a Discord message, the forum
// bridge (one post per outside item) and «Проверить» on a sample (bot/modules/inboundHooks.js). Needs the same right as
// the webhooks page: «Управлять вебхуками». The full address is shown once, after creating or «Новая ссылка».
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels } = require('../../discordApi');
const { saved } = require('../../utils/common');
const { rateLimit } = require('../../middleware/rateLimit');

const router = express.Router();
const hooks = () => require('../../../bot/modules/inboundHooks');
const db = () => require('../../../db');
const limit = rateLimit({ windowMs: 60_000, max: 20, message: 'Слишком много действий с вебхуками. Подождите минуту.' });
const TYPES = [0, 5, 15, 16]; // text, announcements, forum, media
const PAGE = 'webhooks-inbound';

function needRights(req, res, next) {
  if (require('../../utils/rights').panelRights(req).webhooks) return next();
  return res.status(403).render('error', { message: 'Для входящих вебхуков нужно право «Управлять вебхуками» на этом сервере.' });
}
const back = (guildId, query) => `/dashboard/${guildId}/${PAGE}?${query}`;

router.get(`/:guildId/${PAGE}`, ensureGuildAccess, needRights, async (req, res) => {
  const { guildId } = req.params;
  const [guild, all, list] = await Promise.all([getGuild(guildId), getGuildChannels(guildId).catch(() => []), db().InboundHook.findAll({ where: { guildId }, order: [['id', 'ASC']] })]);
  const fresh = req.session?.inboundUrl && list.some((h) => h.id === req.session.inboundUrl.id) ? req.session.inboundUrl : null;
  if (req.session) delete req.session.inboundUrl;
  const preview = req.session?.inboundPreview || null;
  if (req.session) delete req.session.inboundPreview;
  const ownerSp = await require('../../../bot/modules/supportPack').ownerHasSp(guild?.owner_id, { fresh: true }).catch(() => false);
  res.render('dashboard/webhooks-inbound', {
    guild, channels: all.filter((c) => TYPES.includes(c.type)), hooks: list.map((h) => ({ ...h.get({ plain: true }), t: JSON.parse(h.template || '{}'), f: JSON.parse(h.filter || '{}'), b: JSON.parse(h.bridge || '{}'), hasSecret: Boolean(h.signingSecret) })),
    presets: hooks().PRESETS, fresh, preview, max: ownerSp ? hooks().MAX_SP : hooks().MAX_FREE, ownerSp, perMinute: hooks().PER_MINUTE, active: PAGE,
    error: req.query.error ? String(req.query.error).slice(0, 200) : null
  });
});

router.post(`/:guildId/${PAGE}`, limit, ensureGuildAccess, needRights, async (req, res) => {
  const { guildId } = req.params;
  const preset = hooks().PRESETS[req.body.preset];
  try {
    const channels = await getGuildChannels(guildId);
    // a preset fills the map; the admin edits it afterwards
    const body = preset && req.body.preset !== 'custom' ? {
      ...req.body, ...preset.template, fields: '', filterPath: preset.filter.path || '', filterValues: (preset.filter.values || []).join(', '),
      keyPath: preset.bridge.keyPath || '', statePath: preset.bridge.statePath || '', tags: Object.entries(preset.bridge.tags || {}).map(([k, v]) => `${k} = ${v}`).join('\n'), close: (preset.bridge.close || []).join(', ')
    } : req.body;
    const values = hooks().fromForm(body);
    if (!channels.some((c) => c.id === values.channelId && TYPES.includes(c.type))) throw new Error('Этот канал не подходит: нужен текстовый канал, новости или форум.');
    const guild = await getGuild(guildId);
    const { hook, url } = await hooks().create(guildId, guild?.owner_id, values, { createdBy: req.user?.id || null, secret: String(req.body.secret || '').trim(), replyToken: String(req.body.replyToken || '').trim() });
    if (req.session) req.session.inboundUrl = { id: hook.id, url };
    res.redirect(saved(guildId, PAGE, 'created'));
  } catch (err) {
    res.redirect(back(guildId, `error=${encodeURIComponent(err.message)}`));
  }
});

router.post(`/:guildId/${PAGE}/:id(\\d+)`, limit, ensureGuildAccess, needRights, async (req, res) => {
  const { guildId } = req.params;
  const hook = await db().InboundHook.findOne({ where: { guildId, id: Number(req.params.id) } });
  if (!hook) return res.redirect(saved(guildId, PAGE, 'invalid'));
  try {
    const values = hooks().fromForm(req.body);
    const channels = await getGuildChannels(guildId);
    if (!channels.some((c) => c.id === values.channelId && TYPES.includes(c.type))) throw new Error('Этот канал не подходит: нужен текстовый канал, новости или форум.');
    const secret = String(req.body.secret || '').trim();
    const extra = req.body.clearSecret === 'on' ? { signingSecret: null } : secret ? { signingSecret: require('../../../db/crypto').encrypt(secret.slice(0, 200)) } : {};
    const replyToken = String(req.body.replyToken || '').trim();
    if (req.body.clearReply === 'on') { extra.replyToken = null; values.replyRepo = null; } else if (replyToken) extra.replyToken = require('../../../db/crypto').encrypt(replyToken.slice(0, 300));
    if (values.channelId !== hook.channelId) await db().InboundThread.destroy({ where: { hookId: hook.id } }); // posts of the old forum are not followed
    await hook.update({ ...values, ...extra });
    hooks().forgetReplyThreads();
    res.redirect(saved(guildId, PAGE));
  } catch (err) {
    res.redirect(back(guildId, `error=${encodeURIComponent(err.message)}`));
  }
});

router.post(`/:guildId/${PAGE}/:id(\\d+)/rotate`, limit, ensureGuildAccess, needRights, async (req, res) => {
  const r = await hooks().rotate(req.params.guildId, req.params.id);
  if (r && req.session) req.session.inboundUrl = { id: r.hook.id, url: r.url };
  res.redirect(saved(req.params.guildId, PAGE, r ? 'rotated' : 'invalid'));
});

router.post(`/:guildId/${PAGE}/:id(\\d+)/delete`, limit, ensureGuildAccess, needRights, async (req, res) => {
  const ok = await hooks().remove(req.params.guildId, req.params.id);
  res.redirect(saved(req.params.guildId, PAGE, ok ? 'deleted' : 'invalid'));
});

// «Проверить»: what a sample JSON gives — nothing is sent; with «send» it is posted to the channel as a test
router.post(`/:guildId/${PAGE}/:id(\\d+)/preview`, limit, ensureGuildAccess, needRights, async (req, res) => {
  const { guildId } = req.params;
  const hook = await db().InboundHook.findOne({ where: { guildId, id: Number(req.params.id) } });
  if (!hook) return res.redirect(saved(guildId, PAGE, 'invalid'));
  const sample = String(req.body.sample || '').slice(0, 20000);
  const headers = {};
  const ev = String(req.body.event || '').trim();
  if (ev) headers['x-github-event'] = ev.slice(0, 60);
  const p = hooks().preview(hook, sample, headers);
  let sent = null;
  if (!p.error && req.body.send === 'on' && p.passes && p.message) {
    const client = require('../../botBridge').getClient();
    sent = client ? await hooks().deliver(client, hook, p.data, headers) : 'bot_offline';
  }
  const m = p.message?.embeds?.[0] || null;
  if (req.session) {
    req.session.inboundPreview = { id: hook.id, sample, event: ev, error: p.error || null, passes: p.passes, key: p.key, state: p.state, sent,
      content: p.message?.content || '', embed: m ? { title: m.title || '', url: m.url || '', description: m.description || '', fields: m.fields || [], footer: m.footer?.text || '' } : null,
      button: p.message?.components?.[0]?.components?.[0]?.data || null };
  }
  res.redirect(back(guildId, `checked=${hook.id}#hook-${hook.id}`));
});

module.exports = router;
