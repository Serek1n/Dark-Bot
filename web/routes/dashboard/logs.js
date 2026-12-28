const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { settingsChanged } = require('../../botBridge');
const { getGuildChannels, getGuild, getGuildRoles, botApi } = require('../../discordApi');
const { CATEGORIES, KEYS: LOG_KEYS } = require('../../../bot/utils/logCategories');
const { setupLogForum } = require('../../utils/logForum');
const { parseJson, snowflake, getSettings } = require('../../utils/common');
const logger = require('../../../bot/utils/logger');
const serverLog = require('../../../bot/modules/serverLog');
const { baseEmbed } = require('../../../bot/utils/embeds');
const { rateLimit } = require('../../middleware/rateLimit');
const { langOf, translatePayload } = require('../../../i18n');
const { withLock } = require('../../../bot/utils/lock');

const router = express.Router();
const testLimit = rateLimit({ windowMs: 60_000, max: 6, key: (req) => req.params.guildId });
const SEND_ERRORS = {
  unconfigured: 'Форум, вебхук или тема для этой категории не настроены.',
  disabled: 'Эта категория логов отключена.',
  webhook: 'Вебхук удалён или его ключ больше не действует.',
  thread: 'Тема логов не найдена в Discord.',
  archived: 'Тема логов находится в архиве.',
  perm: 'Discord отказал в доступе. Проверьте права бота и вебхука.',
  timeout: 'Discord не ответил вовремя.',
  ratelimit: 'Discord ограничил частоту отправки.',
  discord: 'Discord не принял сообщение.'
};

// ---- Logs: the "Логи" forum (one post per kind of event, filled through a webhook) ----

router.get('/:guildId/logs', ensureGuildAccess, async (req, res) => {
  const [guild, settings, channels, roles] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId), getGuildChannels(req.params.guildId), getGuildRoles(req.params.guildId).catch(() => [])]);
  const threads = parseJson(settings.logThreads, {});
  res.render('dashboard/logs', {
    guild,
    settings,
    channels,
    roles: (roles || []).filter((r) => r.id !== req.params.guildId && !r.managed).sort((a, b) => b.position - a.position),
    ignoreChannels: parseJson(settings.logIgnoreChannels, []),
    ignoreRoles: parseJson(settings.logIgnoreRoles, []),
    forums: channels.filter((c) => c.type === 15),
    categories: CATEGORIES,
    threads,
    disabled: new Set(parseJson(settings.logDisabled, [])),
    deliveries: await serverLog.storedDeliveryStatus(req.params.guildId, settings.logWebhookId, threads).catch(() => ({})),
    sendErrors: SEND_ERRORS,
    canTest: Boolean(req.access?.full || req.access?.scopes?.has('settings.core')),
    active: 'logs'
  });
});

router.post('/:guildId/logs/test', ensureGuildAccess, testLimit, async (req, res) => {
  const { guildId } = req.params;
  const key = req.body?.category;
  if (!LOG_KEYS.includes(key)) return res.status(400).render('error', { message: 'Выберите категорию логов.' });
  const settings = await getSettings(guildId);
  const thread = parseJson(settings.logThreads, {})[key];
  const embed = baseEmbed().setTitle('Тестовая запись логов').setDescription('Проверка доставки из веб-панели Dark-Bot.');
  const localized = translatePayload({ embeds: [embed] }, langOf(guildId, thread, settings.logForumChannelId)).embeds[0];
  const result = await serverLog.testForum(guildId, key, localized);
  if (!result.ok) return res.status(400).render('error', { message: SEND_ERRORS[result.error] || SEND_ERRORS.discord });
  return res.redirect(`/dashboard/${guildId}/logs?logtested=1#delivery`);
});

/** What is written and what is left out: the categories, channels, roles and bots (nothing in Discord changes). */
async function saveConfig(settings, body, guildId) {
  const enabled = new Set(LOG_KEYS.filter((k) => body['cat_' + k] === 'on'));
  settings.logDisabled = JSON.stringify(LOG_KEYS.filter((k) => !enabled.has(k)));
  // What is left out: only channels and roles of this server, at most 100 of each
  const [allChannels, allRoles] = await Promise.all([getGuildChannels(guildId), getGuildRoles(guildId).catch(() => [])]);
  const list = (v) => [].concat(v || []).map(snowflake).filter(Boolean);
  const chIds = new Set(allChannels.map((c) => c.id)); const roleIds = new Set((allRoles || []).map((r) => r.id));
  settings.logIgnoreChannels = JSON.stringify([...new Set(list(body.logIgnoreChannels))].filter((id) => chIds.has(id)).slice(0, 100));
  settings.logIgnoreRoles = JSON.stringify([...new Set(list(body.logIgnoreRoles))].filter((id) => roleIds.has(id) && id !== guildId).slice(0, 100));
  settings.logIgnoreBots = body.logIgnoreBots === 'on';
}

router.post('/:guildId/logs', ensureGuildAccess, (req, res, next) => {
  return withLock(`log-setup:${req.params.guildId}`, () => saveLogs(req, res)).catch(next);
});

async function saveLogs(req, res) {
  const guildId = req.params.guildId;
  const settings = await getSettings(guildId);
  const back = (flag) => res.redirect(`/dashboard/${guildId}/logs?${flag}=1`);

  // Disconnect: the posts stay in Discord, the bot just stops writing.
  if (req.body.action === 'off') {
    if (settings.logWebhookId) await botApi.delete(`/webhooks/${settings.logWebhookId}`, { headers: { 'X-Audit-Log-Reason': encodeURIComponent('Логи отключены') } }).catch(() => {});
    settings.logForumChannelId = null;
    settings.logWebhookId = null;
    settings.logWebhookToken = null;
    settings.logThreads = '{}';
    await settings.save();
    settingsChanged(guildId, 'logs');
    return back('logoff');
  }

  // The page has two forms: «save» changes only what is written (nothing in Discord), «connect»/«setup» only the forum,
  // its topics and the webhook. A form without an action (older pages) does both, as it used to.
  const action = String(req.body.action || '');
  if (action !== 'connect' && action !== 'setup') await saveConfig(settings, req.body, guildId);
  const save = async () => {
    await settings.save();
    settingsChanged(guildId, 'logs');
  };
  if (action === 'save') { await save(); return back('saved'); }

  const forumId = snowflake(req.body.logForumChannelId);
  if (!forumId) {
    await save();
    return back('saved');
  }
  // Only a forum of this very server: the bot would otherwise retag and post into someone else's forum.
  const forums = (await getGuildChannels(guildId)).filter((c) => c.type === 15);
  if (!forums.some((c) => c.id === forumId)) {
    await save();
    return back('lognoforum');
  }
  const sameForum = forumId === settings.logForumChannelId;
  const threads = sameForum ? parseJson(settings.logThreads, {}) : {};
  if (!action && settings.logWebhookId && settings.logWebhookToken && LOG_KEYS.every((key) => threads[key])) {
    await save();
    return back('saved');
  }
  try {
    require('../../../db/crypto').requireWriteKey();
    const saveConnection = async (result) => {
      const previousHook = settings.logWebhookId;
      settings.logForumChannelId = forumId;
      settings.logWebhookId = result.webhookId;
      if (settings.logWebhookToken !== result.webhookToken) settings.logWebhookToken = result.webhookToken;
      settings.logThreads = JSON.stringify(result.threads);
      await save();
      if (previousHook && previousHook !== result.webhookId) await botApi.delete(`/webhooks/${previousHook}`).catch(() => {});
    };
    const result = await setupLogForum(botApi, forumId, {
      webhookId: sameForum ? settings.logWebhookId : null,
      webhookToken: sameForum ? settings.logWebhookToken : null,
      threads
    }, saveConnection);
    await saveConnection(result);
    return back(result.created.length ? 'logready' : 'saved');
  } catch (err) {
    logger.warn(`Log forum setup failed (${guildId}, ${forumId}): ${err.code || err.name}`);
    await save();
    const flags = { DATA_KEY_REQUIRED: 'logkey', notforum: 'lognoforum', perm: 'logperm' };
    return back(flags[err.code] || 'logfail');
  }
}

module.exports = router;
