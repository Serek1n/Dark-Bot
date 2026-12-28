const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuildChannels, getGuild, botApi } = require('../../discordApi');
const { GuildSettings } = require('../../../db');
const { snowflake, saved, getSettings } = require('../../utils/common');

const router = express.Router();
const { translatePayload, langOf } = require('../../../i18n');

// ---- Webhooks ----
const webhooks = require('../../webhooks');
const { isEnabled, disabledText } = require('../../../bot/utils/features');
const { rateLimit } = require('../../middleware/rateLimit');
const webhookLimit = rateLimit({ windowMs: 60_000, max: 10, message: 'Слишком много действий с вебхуками. Подождите минуту.' });
const BOT_ID = () => process.env.DISCORD_CLIENT_ID;

// The page shows webhook links (whoever has one can post as that webhook) and creates webhooks in any channel, hidden ones
// included: "Manage Server" is not enough, it takes "Manage Webhooks" or administrator rights, like in Discord itself.
function needWebhookRights(req, res, next) {
  if (require('../../utils/rights').panelRights(req).webhooks) return next();
  return res.status(403).render('error', { message: 'Для раздела «Вебхуки» нужно право «Управлять вебхуками» на этом сервере.' });
}
// Changes are refused while the feature is switched off on the "Функции" page.
async function needFeatureOn(req, res, next) {
  const settings = await GuildSettings.findByPk(req.params.guildId);
  if (!isEnabled(settings, 'webhooks')) return res.redirect(saved(req.params.guildId, 'webhooks', 'invalid'));
  return next();
}
const WEBHOOK_CHANNEL_TYPES = [0, 2, 5, 13, 15, 16];
// Errors travel as a short code (`reason`), turned into text by the page: a link cannot carry arbitrary words to show.
const webhookPage = (guildId, flag, reason) => `/dashboard/${guildId}/webhooks?${flag}=1${reason ? '&reason=' + reason : ''}`;

// The page: webhooks of the bot (for those who may manage webhooks) and the message builder (for every manager).
router.get('/:guildId/webhooks', ensureGuildAccess, (req, res, next) => require('./messages').previewImages(req, res, next), async (req, res) => {
  const guildId = req.params.guildId;
  if (req.query.editor !== undefined) {
    const key = req.query.editor;
    if (typeof key !== 'string' || !req.user?.id || !require('../../utils/rights').panelRights(req).webhooks ||
        await require('../../../bot/utils/records').get(guildId, 'editor', key) !== req.user.id) return res.sendStatus(403);
  }
  const { builderData } = require('./messages');
  const [guild, allChannels, settings, builder] = await Promise.all([getGuild(guildId), getGuildChannels(guildId), GuildSettings.findByPk(guildId), builderData(req)]);
  const channels = allChannels.filter((c) => WEBHOOK_CHANNEL_TYPES.includes(c.type));
  let hooks = []; let error = null;
  if (builder.rights.webhooks) {
    try { hooks = await webhooks.listOwn(guildId, BOT_ID(), settings?.logWebhookId); } catch (err) { error = webhooks.explain(err); }
  }
  res.render('dashboard/webhooks', { guild, channels, settings, hooks, error, featureOff: !isEnabled(settings, 'webhooks'), disabledNote: disabledText(settings, 'webhooks'), active: 'webhooks', ...builder });
});

router.post('/:guildId/webhooks', webhookLimit, ensureGuildAccess, needWebhookRights, needFeatureOn, async (req, res) => {
  const guildId = req.params.guildId;
  const channelId = snowflake(req.body.channelId);
  const name = String(req.body.name || '').trim().slice(0, 32);
  if (!channelId || !name) return res.redirect(saved(guildId, 'webhooks', 'invalid'));
  const channels = await getGuildChannels(guildId);
  if (!channels.some((c) => c.id === channelId && WEBHOOK_CHANNEL_TYPES.includes(c.type))) return res.redirect(saved(guildId, 'webhooks', 'invalid'));
  try {
    await webhooks.create(channelId, name, String(req.body.avatarUrl || '').trim() || null, `Создан через веб-панель (${req.user?.username || req.session?.user?.username || 'админ'})`);
    res.redirect(webhookPage(guildId, 'created'));
  } catch (err) {
    res.redirect(webhookPage(guildId, 'whfail', webhooks.explainKey(err)));
  }
});

router.post('/:guildId/webhooks/panel', webhookLimit, ensureGuildAccess, needWebhookRights, needFeatureOn, async (req, res) => {
  const guildId = req.params.guildId;
  const channelId = snowflake(req.body.channelId);
  const channels = await getGuildChannels(guildId);
  const channel = channelId && channels.find((c) => c.id === channelId && [0, 5].includes(c.type));
  if (!channel) return res.redirect(saved(guildId, 'webhooks', 'invalid'));
  const settings = await getSettings(guildId);
  const payload = require('../../../bot/modules/webhookPanel').panelPayload();
  try {
    const lang = langOf(guildId, channelId, channel.parent_id);
    await require('../../../services/panelMessages').postPanel(botApi, settings, channelId, payload, { channel: 'webhookPanelChannelId', message: 'webhookPanelMessageId' }, (body) => translatePayload(body, lang));
    res.redirect(saved(guildId, 'webhooks', 'wpanel'));
  } catch (err) {
    res.redirect(webhookPage(guildId, 'whfail', webhooks.explainKey(err) === 'perm' ? 'panelperm' : 'panel'));
  }
});

router.post('/:guildId/webhooks/:id/delete', webhookLimit, ensureGuildAccess, needWebhookRights, needFeatureOn, async (req, res) => {
  const guildId = req.params.guildId;
  const settings = await GuildSettings.findByPk(guildId);
  try {
    const hook = (await webhooks.listOwn(guildId, BOT_ID(), settings?.logWebhookId)).find((w) => w.id === req.params.id);
    if (!hook) return res.redirect(saved(guildId, 'webhooks', 'invalid'));
    await webhooks.remove(hook.id, 'Удалён через веб-панель');
    res.redirect(saved(guildId, 'webhooks', 'deleted'));
  } catch (err) {
    res.redirect(webhookPage(guildId, 'whfail', webhooks.explainKey(err)));
  }
});

router.post('/:guildId/webhooks/:id/send', webhookLimit, ensureGuildAccess, needWebhookRights, needFeatureOn, async (req, res) => {
  const guildId = req.params.guildId;
  const test = req.body.intent === 'test';
  const framed = !test && req.body.style !== 'plain';
  const content = test ? null : String(req.body.content || '').trim().slice(0, framed ? 4000 : 2000);
  if (!test && !content) return res.redirect(saved(guildId, 'webhooks', 'invalid'));
  const settings = await GuildSettings.findByPk(guildId);
  try {
    const hook = (await webhooks.listOwn(guildId, BOT_ID(), settings?.logWebhookId)).find((w) => w.id === req.params.id);
    if (!hook) return res.redirect(saved(guildId, 'webhooks', 'invalid'));
    if (!req.guildAccess?.owner && !(test && req.guildAccess?.viaOwnerOverride)) {
      const [guild, member, channel] = await Promise.all(['/guilds/' + guildId, '/guilds/' + guildId + '/members/' + req.user.id, '/channels/' + hook.channel_id].map((path) => botApi.get(path).then((r) => r.data)));
      const perms = require('../../utils/channels').permsFromRest(guildId, guild, member, channel);
      const required = (1n << 29n) | (1n << 10n);
      if (channel.guild_id !== guildId || member.user?.id !== req.user.id || (perms !== null && (perms & required) !== required)) return res.sendStatus(403);
    }
    if (test) {
      await webhooks.send(hook, translatePayload({ content: 'Тестовая запись вебхука.' }, langOf(guildId, hook.channel_id)));
    } else {
      const layout = req.body.style === 'v2' ? String(req.body.layout || 'text').slice(0, 500) : '';
      await webhooks.send(hook, { content, framed, layout, title: String(req.body.title || '').trim().slice(0, 256), username: String(req.body.username || '').trim().slice(0, 80) || null });
    }
    res.redirect(webhookPage(guildId, 'whsent'));
  } catch (err) {
    res.redirect(webhookPage(guildId, 'whfail', webhooks.explainKey(err)));
  }
});

module.exports = router;
