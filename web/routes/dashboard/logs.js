const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { settingsChanged } = require('../../botBridge');
const { getGuildChannels, getGuild, getGuildRoles, botApi } = require('../../discordApi');
const { CATEGORIES, KEYS: LOG_KEYS } = require('../../../bot/utils/logCategories');
const { setupLogForum } = require('../../utils/logForum');
const { parseJson, snowflake, getSettings } = require('../../utils/common');
const logger = require('../../../bot/utils/logger');

const router = express.Router();

// ---- Logs: the "Логи" forum (one post per kind of event, filled through a webhook) ----

router.get('/:guildId/logs', ensureGuildAccess, async (req, res) => {
  const [guild, settings, channels, roles] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId), getGuildChannels(req.params.guildId), getGuildRoles(req.params.guildId).catch(() => [])]);
  res.render('dashboard/logs', {
    guild,
    settings,
    channels,
    roles: (roles || []).filter((r) => r.id !== req.params.guildId && !r.managed).sort((a, b) => b.position - a.position),
    ignoreChannels: parseJson(settings.logIgnoreChannels, []),
    ignoreRoles: parseJson(settings.logIgnoreRoles, []),
    forums: channels.filter((c) => c.type === 15),
    categories: CATEGORIES,
    threads: parseJson(settings.logThreads, {}),
    disabled: new Set(parseJson(settings.logDisabled, [])),
    active: 'logs'
  });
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

router.post('/:guildId/logs', ensureGuildAccess, async (req, res) => {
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
  if (!action && sameForum && settings.logWebhookId && settings.logWebhookToken) {
    await save();
    return back('saved');
  }
  try {
    const result = await setupLogForum(botApi, forumId, {
      webhookId: sameForum ? settings.logWebhookId : null,
      webhookToken: sameForum ? settings.logWebhookToken : null,
      threads: sameForum ? parseJson(settings.logThreads, {}) : {}
    });
    // Leaving an old forum: its webhook is no longer needed.
    if (!sameForum && settings.logWebhookId) await botApi.delete(`/webhooks/${settings.logWebhookId}`).catch(() => {});
    settings.logForumChannelId = forumId;
    settings.logWebhookId = result.webhookId;
    settings.logWebhookToken = result.webhookToken;
    settings.logThreads = JSON.stringify(result.threads);
    await save();
    return back(result.created.length ? 'logready' : 'saved');
  } catch (err) {
    logger.warn(`Log forum setup failed (${guildId}, ${forumId}): ${err.code || err.name}`);
    await save();
    return back(err.code === 'notforum' ? 'lognoforum' : err.code === 'perm' ? 'logperm' : 'logfail');
  }
});

module.exports = router;
