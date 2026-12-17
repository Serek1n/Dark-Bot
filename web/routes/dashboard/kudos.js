// «Уровни → Благодарности»: the settings of thanks for useful messages, the most useful members and the latest thanks
// with «Удалить» for the ones given for show (bot/modules/kudos.js).
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getUsers } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');

const router = express.Router();
const mc = () => require('../../../bot/utils/moduleConfig');
const kudos = () => require('../../../bot/modules/kudos');

router.get('/:guildId/leveling-kudos', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const cfg = mc().read(settings, 'kudos');
  const [top, recent] = await Promise.all([
    kudos().top(guildId, { limit: 20, halfLifeDays: cfg.halfLifeDays }),
    require('../../../db').Kudos.findAll({ where: { guildId }, order: [['createdAt', 'DESC']], limit: 50, raw: true })
  ]);
  const ids = [...new Set([...top.map((x) => x.userId), ...recent.flatMap((k) => [k.fromId, k.toId])])];
  res.render('dashboard/leveling-kudos', { guild, settings, cfg, top, recent, categories: kudos().CATEGORIES, users: await getUsers(ids), active: 'leveling-kudos', errors: req.query.err ? String(req.query.err).split(',') : [] });
});

router.post('/:guildId/leveling-kudos/settings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { values, fieldErrors } = mc().fromForm('kudos', req.body);
  const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
  if (Object.keys(fieldErrors).length) return wantsJson ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/leveling-kudos?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  const settings = await getSettings(guildId);
  mc().write(settings, 'kudos', values);
  await settings.save();
  if (wantsJson) return res.json({ ok: true });
  res.redirect(saved(guildId, 'leveling-kudos'));
});

router.post('/:guildId/leveling-kudos/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  await kudos().remove(req.params.guildId, req.params.id);
  res.redirect(saved(req.params.guildId, 'leveling-kudos', 'deleted'));
});

module.exports = router;
