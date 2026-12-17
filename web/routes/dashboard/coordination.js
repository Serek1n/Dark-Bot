// «Сбор групп и очереди»: the settings of /lfg and /queue, the groups being gathered, the queues with their statistics
// (bot/modules/lfg.js, bot/modules/helpQueues.js).
const express = require('express');
const { Op } = require('sequelize');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getGuildRoles, getUsers } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');

const router = express.Router();
const db = () => require('../../../db');
const mc = () => require('../../../bot/utils/moduleConfig');
const client = () => require('../../botBridge').getClient();

router.get('/:guildId/groups', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { LfgGroup, LfgMember } = db();
  // roles are only picked here (who may gather, who hosts), the bot never gives them: no hierarchy check needed
  const [guild, settings, channels, roles] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId), getGuildRoles(guildId)]);
  const groups = await LfgGroup.findAll({ where: { guildId, status: { [Op.in]: ['open', 'checkin'] } }, order: [['startsAt', 'ASC']], limit: 100 });
  const counts = groups.length ? await LfgMember.findAll({ where: { groupId: { [Op.in]: groups.map((g) => g.id) } }, attributes: ['groupId', 'state'], raw: true }) : [];
  const queues = await require('../../../bot/modules/helpQueues').stats(guildId);
  res.render('dashboard/groups', {
    guild, settings, channels, roles, active: 'groups', cfg: mc().read(settings, 'coord'), groups, counts, queues,
    users: await getUsers(groups.map((g) => g.ownerId)), errors: req.query.err ? String(req.query.err).split(',') : []
  });
});

router.post('/:guildId/groups/settings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { values, fieldErrors } = mc().fromForm('coord', req.body);
  const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
  if (Object.keys(fieldErrors).length) return wantsJson ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/groups?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  const settings = await getSettings(guildId);
  mc().write(settings, 'coord', values);
  await settings.save();
  if (wantsJson) return res.json({ ok: true });
  res.redirect(saved(guildId, 'groups'));
});

router.post('/:guildId/groups/lfg/:id(\\d+)/cancel', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  await require('../../../bot/modules/lfg').cancelFromPanel(client(), guildId, req.params.id, req.user?.id || 'panel');
  res.redirect(saved(guildId, 'groups', 'deleted'));
});

router.post('/:guildId/groups/queue/:id(\\d+)', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const q = await db().HelpQueue.findOne({ where: { guildId, id: req.params.id } });
  if (!q) return res.redirect(saved(guildId, 'groups'));
  const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (name.length >= 2) q.name = name;
  const ids = [].concat(req.body.hostRoles || []).map(String).filter((x) => /^\d{17,20}$/.test(x)).slice(0, 10);
  q.hostRoles = JSON.stringify(ids);
  q.open = req.body.open === 'on' || req.body.open === 'true' || req.body.open === '1';
  await q.save();
  const c = client();
  if (c?.guilds?.cache?.has?.(guildId)) require('../../../bot/modules/helpQueues').refresh(c, q);
  if (require('../../middleware/fetchProtocol').wantsJson(req)) return res.json({ ok: true });
  res.redirect(saved(guildId, 'groups'));
});

router.post('/:guildId/groups/queue/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { HelpQueue, QueueEntry } = db();
  const q = await HelpQueue.findOne({ where: { guildId, id: req.params.id } });
  if (q) {
    const c = client();
    const msg = c ? await c.channels?.cache?.get(q.channelId)?.messages?.fetch?.(q.messageId).catch(() => null) : null;
    if (msg) await msg.delete().catch(() => {});
    require('../../../bot/utils/liveEdit').forget(`queue:${q.id}`);
    await QueueEntry.update({ status: 'left', doneAt: new Date() }, { where: { queueId: q.id, status: 'waiting' } });
    await q.destroy();
  }
  res.redirect(saved(guildId, 'groups', 'deleted'));
});

// ---- Турниры (bot/modules/tournaments.js) ----
router.get('/:guildId/groups-tournaments', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { Tournament, TournamentEntrant, TournamentMatch } = db();
  const [guild, settings, channels] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId)]);
  const list = await Tournament.findAll({ where: { guildId }, order: [['createdAt', 'DESC']], limit: 50 });
  const ids = list.map((t) => t.id);
  const [entrants, disputed] = ids.length ? await Promise.all([
    TournamentEntrant.findAll({ where: { tournamentId: { [Op.in]: ids } }, attributes: ['id', 'tournamentId', 'name'], raw: true }),
    TournamentMatch.findAll({ where: { tournamentId: { [Op.in]: ids }, status: 'disputed' }, attributes: ['tournamentId'], raw: true })
  ]) : [[], []];
  res.render('dashboard/groups-tournaments', { guild, settings, channels, active: 'groups-tournaments', list, entrants, disputed, users: await getUsers(list.map((t) => t.ownerId)) });
});
router.post('/:guildId/groups/tournament/:id(\\d+)/cancel', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  await require('../../../bot/modules/tournaments').cancelFromPanel(client(), guildId, req.params.id, req.user?.id || 'panel');
  res.redirect(saved(guildId, 'groups-tournaments', 'deleted'));
});

// ---- Встречи (/meet, bot/modules/meetPlanner.js) и карточки задач в форумах (/board, bot/modules/forumBoard.js) ----
router.get('/:guildId/groups-meet', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { MeetPoll, MeetVote } = db();
  const [guild, settings, channels, roles] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId), getGuildRoles(guildId)]);
  const polls = await MeetPoll.findAll({ where: { guildId }, order: [['createdAt', 'DESC']], limit: 50 });
  const votes = polls.length ? await MeetVote.findAll({ where: { pollId: { [Op.in]: polls.map((p) => p.id) } }, attributes: ['pollId', 'slots'], raw: true }) : [];
  const voters = {};
  for (const v of votes) if (v.slots && v.slots !== '[]') voters[v.pollId] = (voters[v.pollId] || 0) + 1;
  const columns = await require('../../../bot/modules/forumBoard').boardOf(guildId);
  const people = [...polls.map((p) => p.ownerId), ...columns.flatMap((c) => c.cards.map((x) => x.assigneeId))].filter(Boolean);
  res.render('dashboard/groups-meet', {
    guild, settings, channels, roles, active: 'groups-meet', cfg: mc().read(settings, 'coord'), polls, voters, columns,
    users: await getUsers([...new Set(people)]), errors: req.query.err ? String(req.query.err).split(',') : []
  });
});
router.post('/:guildId/groups-meet/settings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { values, fieldErrors } = mc().fromForm('coord', req.body);
  const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
  if (Object.keys(fieldErrors).length) return wantsJson ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/groups-meet?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  const settings = await getSettings(guildId);
  mc().write(settings, 'coord', values);
  await settings.save();
  if (wantsJson) return res.json({ ok: true });
  res.redirect(saved(guildId, 'groups-meet'));
});
router.post('/:guildId/groups-meet/poll/:id(\\d+)/close', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  await require('../../../bot/modules/meetPlanner').closeFromPanel(client(), guildId, req.params.id);
  res.redirect(saved(guildId, 'groups-meet', 'deleted'));
});
router.post('/:guildId/groups-meet/card/:id(\\d+)/stage', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const stage = String(req.body.stage || '');
  const board = require('../../../bot/modules/forumBoard');
  if (board.STAGES.some((s) => s.key === stage)) await board.moveFromPanel(client(), guildId, req.params.id, stage, req.user?.id || 'panel');
  if (require('../../middleware/fetchProtocol').wantsJson(req)) return res.json({ ok: true });
  res.redirect(saved(guildId, 'groups-meet'));
});
router.post('/:guildId/groups-meet/card/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const c = await db().BoardCard.findOne({ where: { guildId, id: req.params.id } });
  if (c) {
    const ch = client()?.channels?.cache?.get(c.channelId);
    const msg = ch?.messages && c.messageId ? await ch.messages.fetch(c.messageId).catch(() => null) : null;
    if (msg) await msg.delete().catch(() => {});
    await c.destroy();
  }
  res.redirect(saved(guildId, 'groups-meet', 'deleted'));
});

module.exports = router;
