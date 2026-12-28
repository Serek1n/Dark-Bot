const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuildChannels, getGuildRoles, getGuild, botApi } = require('../../discordApi');
const { Op } = require('sequelize');
const { VoiceRole, TempVoiceChannel, VoiceRoomLog, VoiceRoomPref, ProjectSpace, sequelize } = require('../../../db');
const { clampInt } = require('../../utils/common');
const { getUsers } = require('../../discordApi');
const { roleGuard } = require('../../utils/roles');
const { snowflake, saved, getSettings } = require('../../utils/common');

const { extraTriggers, triggerFor, triggerAccess, MAX_EXTRA } = require('../../../bot/utils/voiceTriggers');

const { pickChannels, noPerm } = require('../../utils/channels');
const router = express.Router();
// what the bot posts goes out in the server's language
const i18nOut = (body, guildId) => require('../../../i18n').translatePayload(body, require('../../../i18n').langOf(guildId));

// ---- «Временные голосовые»: tabs (the former module «Голосовые роли» is the tab temp-voice-roles) ----
async function pageData(req, page) {
  const { guildId } = req.params;
  const [guild, settings, channels, allRoles, guard] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId), getGuildRoles(guildId), roleGuard(guildId, req.user?.id)]);
  const voiceRoles = await VoiceRole.findAll({ where: { guildId }, order: [['id', 'ASC']] });
  return { guild, settings, channels, roles: guard.annotate(allRoles), voiceRoles, voiceRoleCount: voiceRoles.length, triggers: extraTriggers(settings), maxTriggers: MAX_EXTRA, active: page };
}

router.get('/:guildId/temp-voice', ensureGuildAccess, async (req, res) => {
  const data = await pageData(req, 'temp-voice');
  const rooms = await TempVoiceChannel.findAll({ where: { guildId: req.params.guildId }, order: [['createdAt', 'DESC']], limit: 50 });
  res.render('dashboard/temp-voice', { ...data, rooms, users: await getUsers(rooms.map((r) => r.ownerId)) });
});
for (const page of ['temp-voice-rooms', 'temp-voice-panel', 'temp-voice-roles']) {
  router.get(`/:guildId/${page}`, ensureGuildAccess, async (req, res) => res.render(`dashboard/${page}`, await pageData(req, page)));
}

const room = () => require('../../../bot/modules/voiceRoom');

// ---- Права доступа: what owners may change; their white and black lists are remembered per owner ----
router.get('/:guildId/temp-voice-access', ensureGuildAccess, async (req, res) => {
  const data = await pageData(req, 'temp-voice-access');
  const prefs = await VoiceRoomPref.count({ where: { guildId: req.params.guildId } });
  res.render('dashboard/temp-voice-access', { ...data, accessRules: triggerAccess(data.settings), perms: room().ownerPerms(data.settings), OWNER_PERMS: room().OWNER_PERMS, ACCESS: room().ACCESS, prefs });
});
router.post('/:guildId/temp-voice/access', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  settings.tempVoiceOwnerPerms = JSON.stringify(Object.fromEntries(room().OWNER_PERMS.map(([k]) => [k, req.body[`perm_${k}`] === 'on'])));
  settings.tempVoiceDefaultAccess = room().ACCESS[req.body.tempVoiceDefaultAccess] ? req.body.tempVoiceDefaultAccess : 'open';
  const roleList = (v) => JSON.stringify([...new Set([].concat(v ?? []).map(snowflake).filter(Boolean))].slice(0, 50));
  settings.tempVoiceDenyRoles = roleList(req.body.denyRoles);
  settings.tempVoiceAllowRoles = roleList(req.body.allowRoles);
  if (req.body.managerBypass !== undefined) {
    const { rules } = triggerAccess(settings);
    settings.tempVoiceTriggerAccess = packRules(req.body.managerBypass === 'on', rules);
  }
  await settings.save();
  res.redirect(saved(req.params.guildId, 'temp-voice-access'));
});

function packRules(bypass, rules) {
  return JSON.stringify({ bypass, rules: Array.from(rules, ([channelId, rule]) => ({ channelId, ...rule })) });
}

router.post('/:guildId/temp-voice/access/trigger', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const settings = await getSettings(guildId);
  const channelId = snowflake(req.body.channelId);
  const invalid = () => res.redirect(saved(guildId, 'temp-voice-access', 'invalid'));
  if (!triggerFor(settings, channelId) || !['inherit', 'custom'].includes(req.body.mode)) return invalid();
  const { bypass, rules } = triggerAccess(settings);
  if (req.body.mode === 'inherit') rules.delete(channelId);
  else {
    const available = new Set((await getGuildRoles(guildId)).filter((r) => r.id !== guildId && !r.managed).map((r) => r.id));
    const list = (v) => [...new Set([].concat(v ?? []).map(String))];
    const deny = list(req.body.denyRoles), allow = list(req.body.allowRoles);
    if (deny.length > 50 || allow.length > 50 || [...deny, ...allow].some((id) => !available.has(id))) return invalid();
    rules.set(channelId, { deny, allow });
  }
  settings.tempVoiceTriggerAccess = packRules(bypass, rules);
  await settings.save();
  res.redirect(saved(guildId, 'temp-voice-access'));
});

// ---- Автоматизация: hand-over, limits against spam ----
router.get('/:guildId/temp-voice-auto', ensureGuildAccess, async (req, res) => res.render('dashboard/temp-voice-auto', await pageData(req, 'temp-voice-auto')));
router.post('/:guildId/temp-voice/auto', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  settings.tempVoiceAutoTransfer = req.body.tempVoiceAutoTransfer === 'on';
  settings.tempVoiceCooldownSec = clampInt(req.body.tempVoiceCooldownSec, 0, 3600, 15);
  settings.tempVoiceMaxRooms = clampInt(req.body.tempVoiceMaxRooms, 0, 500, 0);
  await settings.save();
  res.redirect(saved(req.params.guildId, 'temp-voice-auto'));
});

// ---- Статистика и история ----
router.get('/:guildId/temp-voice-stats', ensureGuildAccess, async (req, res) => {
  const data = await pageData(req, 'temp-voice-stats');
  const { guildId } = req.params;
  const since = (d) => new Date(Date.now() - d * 86400000);
  const action = String(req.query.action || '').replace(/[^a-z]/g, '').slice(0, 20);
  const [created7, created30, byAction, topOwners, log, rooms] = await Promise.all([
    VoiceRoomLog.count({ where: { guildId, action: 'create', createdAt: { [Op.gte]: since(7) } } }),
    VoiceRoomLog.count({ where: { guildId, action: 'create', createdAt: { [Op.gte]: since(30) } } }),
    VoiceRoomLog.findAll({ where: { guildId, createdAt: { [Op.gte]: since(30) } }, attributes: ['action', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['action'], raw: true }),
    VoiceRoomLog.findAll({ where: { guildId, action: 'create', createdAt: { [Op.gte]: since(30) } }, attributes: ['actorId', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['actorId'], order: [[sequelize.literal('n'), 'DESC']], limit: 5, raw: true }),
    VoiceRoomLog.findAll({ where: action ? { guildId, action } : { guildId }, order: [['id', 'DESC']], limit: 60, raw: true }),
    TempVoiceChannel.count({ where: { guildId } })
  ]);
  const users = await getUsers([...new Set(log.flatMap((l) => [l.actorId, l.targetId]).concat(topOwners.map((t) => t.actorId)).filter(Boolean))]);
  res.render('dashboard/temp-voice-stats', { ...data, created7, created30, byAction, topOwners, log, rooms, users, action });
});

// ---- Настройки: remembered owner settings, default quality ----
router.get('/:guildId/temp-voice-settings', ensureGuildAccess, async (req, res) => {
  const data = await pageData(req, 'temp-voice-settings');
  res.render('dashboard/temp-voice-settings', { ...data, A: require('../../../shared/settingsSchema').attrs, prefs: await VoiceRoomPref.count({ where: { guildId: req.params.guildId } }) });
});
router.post('/:guildId/temp-voice/settings', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  settings.tempVoiceRemember = req.body.tempVoiceRemember === 'on';
  settings.tempVoiceBitrate = clampInt(req.body.tempVoiceBitrate, 0, 384, 0);
  if (settings.tempVoiceBitrate && settings.tempVoiceBitrate < 8) settings.tempVoiceBitrate = 8;
  await settings.save();
  res.redirect(saved(req.params.guildId, 'temp-voice-settings'));
});
router.post('/:guildId/temp-voice/prefs-reset', ensureGuildAccess, async (req, res) => {
  await VoiceRoomPref.destroy({ where: { guildId: req.params.guildId } });
  res.redirect(saved(req.params.guildId, 'temp-voice-settings', 'deleted'));
});

// ---- voice roles: exceptions ----
router.post('/:guildId/voice-roles/exclude', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const channels = await getGuildChannels(guildId);
  const voice = new Set(channels.filter((c) => [2, 13].includes(c.type)).map((c) => c.id));
  const settings = await getSettings(guildId);
  settings.voiceRolesExclude = JSON.stringify([].concat(req.body.exclude ?? []).filter((id) => voice.has(id)).slice(0, 50));
  await settings.save();
  res.redirect(saved(guildId, 'temp-voice-roles'));
});

router.post('/:guildId/temp-voice', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const missing = await pickChannels(req.body, settings, req.params.guildId, { tempVoiceJoinChannelId: 'voice' });
  settings.tempVoiceCategoryId = snowflake(req.body.tempVoiceCategoryId);
  settings.tempVoiceNameTemplate = String(req.body.tempVoiceNameTemplate || '').trim().slice(0, 90) || settings.tempVoiceNameTemplate;
  settings.tempVoiceUserLimit = Math.max(0, Math.min(99, parseInt(req.body.tempVoiceUserLimit, 10) || 0));
  settings.tempVoiceKind = req.body.tempVoiceKind === 'stage' ? 'stage' : 'voice';
  // More trigger channels: rows trig_channel[], trig_category[], trig_name[], trig_limit[] (an empty channel drops the row)
  const col = (k) => [].concat(req.body[k] ?? []);
  const chs = col('trig_channel'), cats = col('trig_category'), names = col('trig_name'), limits = col('trig_limit'), kinds = col('trig_kind');
  const seen = new Set([settings.tempVoiceJoinChannelId].filter(Boolean));
  const extra = [];
  chs.forEach((c, i) => {
    const channelId = snowflake(c);
    if (!channelId || seen.has(channelId) || extra.length >= MAX_EXTRA) return;
    seen.add(channelId);
    extra.push({ channelId, categoryId: snowflake(cats[i]) || null, name: String(names[i] || '').trim().slice(0, 90), limit: Math.max(0, Math.min(99, parseInt(limits[i], 10) || 0)), kind: kinds[i] === 'stage' ? 'stage' : 'voice' });
  });
  settings.tempVoiceTriggers = JSON.stringify(extra);
  const { bypass, rules } = triggerAccess(settings);
  for (const id of rules.keys()) if (!seen.has(id)) rules.delete(id);
  settings.tempVoiceTriggerAccess = packRules(bypass, rules);
  await settings.save();
  res.redirect(missing.length ? noPerm(req.params.guildId, 'temp-voice-rooms', missing) : saved(req.params.guildId, 'temp-voice-rooms'));
});

// ---- Voice roles: a role while in voice ----
router.post('/:guildId/voice-roles', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const roleId = snowflake(req.body.roleId);
  const channelId = snowflake(req.body.channelId);
  const [roles, channels] = await Promise.all([getGuildRoles(guildId), getGuildChannels(guildId)]);
  if (!roleId || !roles.some((r) => r.id === roleId)) return res.redirect(saved(guildId, 'temp-voice-roles', 'invalid'));
  if (channelId && !channels.some((c) => c.id === channelId && [2, 13].includes(c.type))) return res.redirect(saved(guildId, 'temp-voice-roles', 'badchannel'));
  if ((await roleGuard(guildId, req.user?.id)).check(roleId)) return res.redirect(saved(guildId, 'temp-voice-roles', 'rolenotallowed'));
  if ((await VoiceRole.count({ where: { guildId } })) >= 25) return res.redirect(saved(guildId, 'temp-voice-roles', 'toomany'));
  const scope = !channelId && ['temp', 'regular'].includes(req.body.scope) ? req.body.scope : 'any';
  const [row] = await VoiceRole.findOrCreate({ where: { guildId, roleId, channelId: channelId || null }, defaults: { scope } });
  if (row.scope !== scope) await row.update({ scope });
  res.redirect(saved(guildId, 'temp-voice-roles'));
});

router.post('/:guildId/voice-roles/:id/delete', ensureGuildAccess, async (req, res) => {
  await VoiceRole.destroy({ where: { id: Number(req.params.id) || 0, guildId: req.params.guildId } });
  res.redirect(saved(req.params.guildId, 'temp-voice-roles', 'deleted'));
});

// The message with the buttons that owners of rooms use (rename, close, trust, kick, ban, region, delete).
router.post('/:guildId/temp-voice/panel', ensureGuildAccess, async (req, res) => {
  const guildId = req.params.guildId;
  const channelId = snowflake(req.body.channelId);
  const channels = await getGuildChannels(guildId);
  if (!channelId || !channels.some((c) => c.id === channelId && [0, 5].includes(c.type))) return res.redirect(saved(guildId, 'temp-voice-panel', 'invalid'));
  const settings = await getSettings(guildId);
  const payload = require('../../../bot/modules/voiceRoom').panelPayload({ lang: require('../../../i18n').langOf(guildId), look: require('../../../bot/modules/appearance').read(settings) });
  try {
    await require('../../../services/panelMessages').postPanel(botApi, settings, channelId, payload, { channel: 'tempVoicePanelChannelId', message: 'tempVoicePanelMessageId' }, (b) => i18nOut(b, guildId));
    res.redirect(saved(guildId, 'temp-voice-panel', 'vpanel'));
  } catch (err) {
    const { errorKey } = require('../../../bot/utils/discordErrors');
    res.redirect(`/dashboard/${guildId}/temp-voice-panel?whfail=1&reason=${errorKey(err) === 'perm' ? 'panelperm' : 'panel'}`);
  }
});

// ---- Пространства и уборка: project spaces (/space) and tidying idle threads and channels (bot/modules/spaces.js) ----
const mc = () => require('../../../bot/utils/moduleConfig');
router.get('/:guildId/temp-voice-spaces', ensureGuildAccess, async (req, res) => {
  const data = await pageData(req, 'temp-voice-spaces');
  const { guildId } = req.params;
  const spaces = await ProjectSpace.findAll({ where: { guildId }, order: [['createdAt', 'DESC']], limit: 100 });
  const sp = require('../../../bot/modules/spaces');
  res.render('dashboard/temp-voice-spaces', {
    ...data, spaces, users: await getUsers(spaces.map((s) => s.ownerId)), spaceCfg: sp.spaceConfig(data.settings), cleanCfg: sp.cleanupConfig(data.settings),
    lastRun: sp.lastCleanup.get(guildId) || null, grace: sp.GRACE, errors: req.query.err ? String(req.query.err).split(',') : []
  });
});
for (const key of ['spaces', 'cleanup']) {
  router.post(`/:guildId/temp-voice/${key}`, ensureGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const { values, fieldErrors } = mc().fromForm(key, req.body);
    const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
    if (key === 'cleanup' && !Object.keys(fieldErrors).length) {
      // moving channels needs two different categories; one without the other would never run
      const from = values.channelsCategoryId; const to = values.archiveCategoryId;
      if (values.channelsDays && (!from || !to)) fieldErrors[from ? 'archiveCategoryId' : 'channelsCategoryId'] = 'required';
      else if (from && to && from === to) fieldErrors.archiveCategoryId = 'same';
    }
    if (Object.keys(fieldErrors).length) return wantsJson ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/temp-voice-spaces?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
    const settings = await getSettings(guildId);
    mc().write(settings, key, values);
    await settings.save();
    if (wantsJson) return res.json({ ok: true });
    res.redirect(saved(guildId, 'temp-voice-spaces'));
  });
}
router.post('/:guildId/temp-voice/spaces/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const space = await ProjectSpace.findOne({ where: { guildId, id: req.params.id } });
  // the channels are deleted by the bot: while it is offline the space stays as it is, so no channels are left behind
  const guild = require('../../botBridge').getClient()?.guilds?.cache?.get(guildId);
  if (space && !guild) return res.redirect(`/dashboard/${guildId}/temp-voice-spaces?invalid=1&err=offline`);
  if (space && !await require('../../../bot/modules/spaces').destroy(guild, space, 'Пространство удалено в веб-панели')) {
    return res.redirect(`/dashboard/${guildId}/temp-voice-spaces?invalid=1`);
  }
  res.redirect(saved(guildId, 'temp-voice-spaces', 'deleted'));
});

// ---- Группы, фокус и сцены: sessions of rooms and questions of stages (bot/modules/voiceSessions.js) ----
router.get('/:guildId/temp-voice-sessions', ensureGuildAccess, async (req, res) => {
  const data = await pageData(req, 'temp-voice-sessions');
  const { guildId } = req.params;
  const { VoiceSession, StageQuestion } = require('../../../db');
  const [sessions, questions] = await Promise.all([
    VoiceSession.findAll({ where: { guildId }, order: [['createdAt', 'DESC']], limit: 100 }),
    StageQuestion.findAll({ where: { guildId, status: 'pending' }, order: [['id', 'ASC']], limit: 100 })
  ]);
  res.render('dashboard/temp-voice-sessions', {
    ...data, sessions, questions, users: await getUsers([...sessions.map((s) => s.ownerId), ...questions.map((q) => q.userId)]),
    cfg: mc().read(data.settings, 'voiceplus'), errors: req.query.err ? String(req.query.err).split(',') : []
  });
});
router.post('/:guildId/temp-voice/voiceplus', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { values, fieldErrors } = mc().fromForm('voiceplus', req.body);
  const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
  if (Object.keys(fieldErrors).length) return wantsJson ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/temp-voice-sessions?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  const settings = await getSettings(guildId);
  mc().write(settings, 'voiceplus', values);
  await settings.save();
  if (wantsJson) return res.json({ ok: true });
  res.redirect(saved(guildId, 'temp-voice-sessions'));
});
router.post('/:guildId/temp-voice/sessions/:id(\\d+)/end', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const session = await require('../../../db').VoiceSession.findOne({ where: { guildId, id: req.params.id } });
  // people are moved back and mutes taken off by the bot: while it is offline the session stays as it is
  const guild = require('../../botBridge').getClient()?.guilds?.cache?.get(guildId);
  if (session && !guild) return res.redirect(`/dashboard/${guildId}/temp-voice-sessions?invalid=1&err=offline`);
  if (session) await require('../../../bot/modules/voiceSessions').endSession(guild, session);
  res.redirect(saved(guildId, 'temp-voice-sessions', 'deleted'));
});
router.post('/:guildId/temp-voice/questions/:id(\\d+)/remove', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const guild = require('../../botBridge').getClient()?.guilds?.cache?.get(guildId) || null;
  await require('../../../bot/modules/voiceSessions').removeQuestion(guildId, req.params.id, req.user?.id || null, guild);
  res.redirect(saved(guildId, 'temp-voice-sessions', 'deleted'));
});

module.exports = router;
