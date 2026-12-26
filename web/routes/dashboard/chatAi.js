// «ИИ-собеседник»: the settings of the bot's talk in the chat, the state of its model and today's numbers
// (bot/modules/chatAi.js).
const express = require('express');
const { PermissionFlagsBits } = require('discord.js');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');
const records = require('../../../bot/utils/records');
const providers = require('../../../bot/modules/providers');
const studio = require('../../../bot/modules/studio');
const { EXTERNAL_MODES, externalModeOf, externalModeFor, localModeOf } = require('../../../bot/utils/chatModes');
const { probeHandlers } = require('../../utils/aiProviderProbe');
const { canManageProviders, requireProviderManager } = require('../../utils/aiProviderAccess');

const router = express.Router();
const mc = () => require('../../../bot/utils/moduleConfig');
const chat = () => require('../../../bot/modules/chatAi');
const wantsJson = (req) => require('../../middleware/fetchProtocol').wantsJson(req);

router.get('/:guildId/chat-ai', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings, channels] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId)]);
  const on = require('../../../bot/utils/features').isEnabled(settings, 'chatAi');
  if (on) chat().prepare(); // the model is fetched now, not with the first message
  const canManage = await canManageProviders(req, guild);
  const day = new Date().toISOString().slice(0, 10);
  const [profile, provider, budgetUsed] = await Promise.all([
    records.get(guildId, 'studio'),
    canManage ? records.get(guildId, 'provider', 'guild') : null,
    canManage ? records.get(guildId, 'token_budget', day + ':chat') : null
  ]);
  const cfg = mc().read(settings, 'chatai');
  const channel = channels.find((c) => c.id === profile?.channel && (c.type === 0 || c.type === 5));
  const scope = mc().scopeOf(settings, 'chatAi');
  const allowed = channel && mc().scopeAllows({ ...scope, allowRoles: [], exceptRoles: [] }, {
    channelId: channel.id, parentId: channel.parent_id
  }).ok;
  const replyMode = externalModeOf(profile);
  const mode = externalModeFor(profile, cfg, channel?.id, channel?.parent_id);
  const localMode = localModeOf(cfg, channel?.id, channel?.parent_id);
  const live = require('../../botBridge').getClient()?.guilds?.cache?.get(guildId);
  const me = live?.members?.me;
  const permissions = canManage && channel && me ? live.channels?.cache?.get(channel.id)?.permissionsFor?.(me) : null;
  if (canManage) res.set('Cache-Control', 'no-store');
  res.render('dashboard/chat-ai', {
    guild, settings, channels, active: 'chat-ai', cfg, on, status: chat().status(), today: chat().todayOf(guildId),
    chatProvider: canManage ? { ...providers.formState(provider), ...await providers.diagnostics(guildId, 'guild', provider) } : null,
    externalChat: {
      enabled: Boolean(profile?.external), channel: profile?.channel || '', budget: profile?.budget ?? 10000,
      channelExists: Boolean(channel), allowed, mode, localMode, replyMode, budgetUsed: Number(budgetUsed) || 0,
      missingPermissions: Boolean(permissions && !permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])),
      limitedRoles: Boolean(scope.allowRoles.length || scope.exceptRoles.length),
      shareHistory: Boolean(profile?.historySince), shareWiki: profile?.shareWiki === true,
      localFallback: profile?.localFallback === true
    },
    errors: req.query.err ? String(req.query.err).split(',') : []
  });
});

router.post('/:guildId/chat-ai/provider/test', ensureGuildAccess, ...probeHandlers(studio.probe, 'chat-ai', '#chat-provider'));

router.post('/:guildId/chat-ai/provider', ensureGuildAccess, requireProviderManager, async (req, res) => {
  const { guildId } = req.params;
  const back = () => res.redirect(saved(guildId, 'chat-ai') + '#chat-provider');
  if (req.body.intent === 'key') {
    try { await providers.configure(guildId, 'guild', req.body); }
    catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return res.status(400).render('error', { message: 'Проверьте поставщика, ключ, модель, суточный лимит и настройку DATA_KEY.' });
    }
    return back();
  }
  if (req.body.intent !== 'settings') return res.sendStatus(400);
  const external = req.body.external === 'on';
  const channel = req.body.channel || '';
  const budget = Number(req.body.budget);
  const replyMode = req.body.replyMode ?? 'inherit';
  if (!EXTERNAL_MODES.includes(replyMode)) return res.status(400).render('error', { message: 'Выберите режим ответов внешнего API.' });
  const channels = await getGuildChannels(guildId);
  if ((external || channel) && !channels.some((c) => (c.type === 0 || c.type === 5) && c.id === channel) ||
      !Number.isSafeInteger(budget) || budget < 1 || budget > 1000000) {
    return res.status(400).render('error', { message: 'Выберите текстовый канал и задайте суточный лимит от 1 до 1 000 000 токенов.' });
  }
  await studio.configureExternal(guildId, {
    external, channel, budget, shareHistory: req.body.shareHistory === 'on', shareWiki: req.body.shareWiki === 'on',
    localFallback: req.body.localFallback === 'on', replyMode
  });
  return back();
});

router.post('/:guildId/chat-ai/settings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { values, fieldErrors } = mc().fromForm('chatai', req.body);
  if (values.channels) {
    // one row per channel: a channel listed twice keeps its first row
    const seen = new Set();
    values.channels = values.channels.filter((c) => !seen.has(c.channelId) && seen.add(c.channelId));
  }
  if (Object.keys(fieldErrors).length) return wantsJson(req) ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/chat-ai?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  const settings = await getSettings(guildId);
  mc().write(settings, 'chatai', values);
  await settings.save();
  if (wantsJson(req)) return res.json({ ok: true });
  res.redirect(saved(guildId, 'chat-ai'));
});

// «Забыть разговор»: what the bot remembers of its channels' talk (in memory only) is dropped
router.post('/:guildId/chat-ai/forget', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const settings = await getSettings(guildId);
  for (const c of mc().read(settings, 'chatai').channels) chat().forget(c.channelId);
  res.redirect(saved(guildId, 'chat-ai', 'forgotten'));
});

module.exports = router;
