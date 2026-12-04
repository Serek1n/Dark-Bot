const express = require('express');
const { Op } = require('sequelize');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getGuildRoles, getUsers } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');
const mc = require('../../../bot/utils/moduleConfig');

// ---- The pages of the modules that were commands only: «Голосования», «Мини-игры», «Напоминания» ----
const router = express.Router();
const PAGES = { polls: 'polls', fun: 'fun', reminders: 'reminders' };

async function base(req, key) {
  const { guildId } = req.params;
  const [guild, settings, channels, roles] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId), getGuildRoles(guildId)]);
  return { guild, settings, channels, roles: roles.filter((r) => r.name !== '@everyone'), active: PAGES[key], cfg: mc.read(settings, key), scopeCfg: mc.scopeOf(settings, key) };
}

router.get('/:guildId/polls', ensureGuildAccess, async (req, res) => {
  const { Poll } = require('../../../db');
  const data = await base(req, 'polls');
  const status = req.query.status === 'ended' ? 'ended' : 'live';
  const rows = await Poll.findAll({ where: { guildId: req.params.guildId, ended: status === 'ended', action: null }, order: [['id', 'DESC']], limit: 50 });
  const users = await getUsers([...new Set(rows.map((p) => p.authorId).filter(Boolean))]);
  const live = await Poll.count({ where: { guildId: req.params.guildId, ended: false } });
  res.render('dashboard/polls', { ...data, rows, users, status, live, NEVER: require('../../../bot/modules/polls').NEVER.getTime() });
});
router.post('/:guildId/polls/:id(\\d+)/end', ensureGuildAccess, async (req, res) => {
  const ok = await require('../../../bot/modules/polls').endNow(req.params.guildId, Number(req.params.id));
  res.redirect(saved(req.params.guildId, 'polls', ok ? 'pollended' : 'invalid'));
});

router.get('/:guildId/fun', ensureGuildAccess, async (req, res) => {
  const data = await base(req, 'fun');
  // the server's best players in the mini-games (duels first), with their names
  const top = await require('../../../bot/modules/funPvp').leaderboard(req.params.guildId, 10).catch(() => []);
  const users = top.length ? await require('../../discordApi').getUsers(top.map((r) => r.userId)).catch(() => ({})) : {};
  res.render('dashboard/fun', { ...data, top, users, ANSWERS: require('../../../bot/commands/fun/fun').ANSWERS, economyOn: require('../../../bot/utils/features').isEnabled(data.settings, 'economy') });
});

router.get('/:guildId/reminders', ensureGuildAccess, async (req, res) => {
  const { Reminder } = require('../../../db');
  const data = await base(req, 'reminders');
  const q = String(req.query.q || '').trim();
  const where = { guildId: req.params.guildId, remindAt: { [Op.gt]: new Date(0) } };
  if (/^\d{15,25}$/.test(q)) where.userId = q;
  else if (q) where.text = { [Op.like]: `%${q.replace(/[%_]/g, '')}%` };
  const [rows, total] = await Promise.all([Reminder.findAll({ where, order: [['remindAt', 'ASC']], limit: 100 }), Reminder.count({ where: { guildId: req.params.guildId } })]);
  const users = await getUsers([...new Set(rows.map((r) => r.userId))]);
  res.render('dashboard/reminders', { ...data, rows, users, q, total });
});
router.post('/:guildId/reminders/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  const { Reminder } = require('../../../db');
  const n = await Reminder.destroy({ where: { id: Number(req.params.id), guildId: req.params.guildId } });
  if (n) require('../../../bot/utils/scheduler').poke('reminders');
  res.redirect(saved(req.params.guildId, 'reminders', n ? 'reminderdeleted' : 'invalid'));
});

// One way to save the settings of these modules (and of the tickets' and the branding's own forms that post here):
// the fields the form names in _fields, checked by bot/utils/moduleConfig.js.
router.post('/:guildId/config/:key', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const key = String(req.params.key);
  if (!['polls', 'fun', 'reminders', 'brand', 'quests', 'music'].includes(key)) return res.status(404).json({ ok: false });
  const page = key === 'brand' ? 'settings' : key === 'quests' ? 'economy-quests' : key === 'music' ? 'music' : PAGES[key];
  const { values, fieldErrors } = mc.fromForm(key, req.body);
  const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
  if (Object.keys(fieldErrors).length) return wantsJson ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/${page}?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  const settings = await getSettings(guildId);
  if (key === 'fun' && values.betMin !== undefined && values.betMax !== undefined && values.betMax < values.betMin) [values.betMin, values.betMax] = [values.betMax, values.betMin];
  mc.write(settings, key, values);
  await settings.save();
  if (key === 'brand') require('../../../bot/modules/branding').forget(guildId);
  if (wantsJson) return res.json({ ok: true });
  res.redirect(saved(guildId, page));
});

// «Экономика → Квесты»: the settings and how members do today (bot/modules/quests.js)
router.get('/:guildId/economy-quests', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const q = require('../../../bot/modules/quests');
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const { sequelize } = require('../../../db');
  const { QueryTypes } = require('sequelize');
  const [today] = await sequelize.query(
    "SELECT COUNT(DISTINCT userId) AS members, SUM(CASE WHEN completedAt IS NOT NULL THEN 1 ELSE 0 END) AS done, COUNT(*) AS total FROM member_quests WHERE guildId = ? AND period = 'daily' AND periodKey = ?",
    { replacements: [guildId, q.dayKey()], type: QueryTypes.SELECT });
  const [week] = await sequelize.query(
    "SELECT SUM(CASE WHEN completedAt IS NOT NULL THEN 1 ELSE 0 END) AS done, SUM(CASE WHEN completedAt IS NOT NULL THEN rewardCoins ELSE 0 END) AS coins FROM member_quests WHERE guildId = ? AND periodKey >= ?",
    { replacements: [guildId, q.weekKey()], type: QueryTypes.SELECT });
  const cfg = mc.read(settings, 'quests');
  // what a member would get today: the same generator the bot uses
  const sample = { daily: q.generate(cfg, 'daily', guildId, 'example', q.dayKey()), weekly: q.generate(cfg, 'weekly', guildId, 'example', q.weekKey()) };
  res.render('dashboard/economy-quests', { guild, settings, cfg, today: today || {}, week: week || {}, sample, titleOf: q.titleOf, rewardText: q.rewardText,
    economyOn: require('../../../bot/utils/features').isEnabled(settings, 'economy'), active: 'economy-quests' });
});

module.exports = router;
