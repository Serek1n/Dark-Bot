const router = require('express').Router();
const { rateLimit } = require('../../middleware/rateLimit');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild } = require('../../discordApi');
const { getSettings } = require('../../utils/common');
const pulse = require('../../../bot/modules/pulse');
const records = require('../../../bot/utils/records');
const limit = rateLimit({ windowMs: 60000, max: 40 });

router.post('/layout', limit, async (req, res) => {
  const { layout } = req.body;
  if (!['classic','dusk'].includes(layout)) return res.sendStatus(400);
  await records.set('0', 'pulse_layout', req.user.id, { layout });
  res.sendStatus(204);
});

router.get('/:guildId/pulse', ensureGuildAccess, async (req, res) => {
  const id = req.params.guildId;
  const [guild, settings] = await Promise.all([getGuild(id), getSettings(id)]);
  const live = require('../../botBridge').getClient()?.guilds?.cache?.get(id);
  const snapshot = await pulse.refresh(live, settings).catch(() => null);
  const data = await pulse.view(id, req.user.id, res.locals.access, snapshot);
  res.render('dashboard/pulse', { guild, settings, active: 'pulse', pulse: data, filters: req.query });
});

router.post('/:guildId/pulse', ensureGuildAccess, limit, async (req, res) => {
  const id = req.params.guildId;
  const { feed } = await pulse.view(id, req.user.id, res.locals.access);
  await pulse.update(id, req.user.id, req.body.action, req.body, feed);
  res.redirect('/dashboard/' + id + '/pulse');
});
module.exports = router;
