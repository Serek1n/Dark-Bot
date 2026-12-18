// «ИИ-собеседник»: the settings of the bot's talk in the chat, the state of its model and today's numbers
// (bot/modules/chatAi.js).
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');

const router = express.Router();
const mc = () => require('../../../bot/utils/moduleConfig');
const chat = () => require('../../../bot/modules/chatAi');
const wantsJson = (req) => require('../../middleware/fetchProtocol').wantsJson(req);

router.get('/:guildId/chat-ai', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings, channels] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId)]);
  const on = require('../../../bot/utils/features').isEnabled(settings, 'chatAi');
  if (on) chat().prepare(); // the model is fetched now, not with the first message
  res.render('dashboard/chat-ai', {
    guild, settings, channels, active: 'chat-ai', cfg: mc().read(settings, 'chatai'), on, status: chat().status(), today: chat().todayOf(guildId),
    errors: req.query.err ? String(req.query.err).split(',') : []
  });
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
