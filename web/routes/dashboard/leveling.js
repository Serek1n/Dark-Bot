const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuildChannels, getGuild, getUsers, botApi } = require('../../discordApi');
const { MemberProfile, LevelRole } = require('../../../db');
const { clampInt, snowflake, saved, getSettings } = require('../../utils/common');

const { pickChannels, noPerm } = require('../../utils/channels');
const { roleGuard } = require('../../utils/roles');
const router = express.Router();

// ---- Leveling: one module, its tabs (Начисление · Награды и роли · Множители · Уведомления и топ · Данные и участники) ----
const TABS = ['leveling', 'leveling-rewards', 'leveling-notify', 'leaderboard', 'leveling-data'];
router.get(TABS.map((t) => '/:guildId/' + t), ensureGuildAccess, async (req, res) => {
  const tab = req.path.split('/').pop();
  const [guild, settings, channels] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId), getGuildChannels(req.params.guildId)]);
  // Result of the last manual level change (the redirect carries it in the query string).
  let adjusted = null;
  const q = req.query;
  if (q.adjusted && snowflake(q.u)) {
    const users = await getUsers([q.u]);
    adjusted = { name: users[q.u]?.name || q.u, from: clampInt(q.from, 0, 1000, 0), to: clampInt(q.to, 0, 1000, 0), roles: ['ok', 'fail', 'blocked', 'none'].includes(q.roles) ? q.roles : 'none' };
  }
  const rolesPart = tab === 'leveling-rewards' ? await require('./levelRoles').levelRolesData(req.params.guildId, req.user?.id) : { roles: [], levelRoles: [], sync: null };
  const publicUrl = `${(process.env.WEB_BASE_URL || '').replace(/\/+$/, '')}/top/${req.params.guildId}`;
  let members = [];
  const track = ['chat', 'voice'].includes(req.query.track) ? req.query.track : 'total';
  if (tab === 'leaderboard') {
    const rows = await require('../../../bot/modules/leveling').getLeaderboard(req.params.guildId, 100, track);
    const users = rows.length ? await getUsers(rows.map((r) => r.userId)) : {};
    members = rows.map((r) => ({ ...r.get({ plain: true }), name: users[r.userId]?.name || r.userId, avatar: users[r.userId]?.avatar || '' }));
  }
  res.render('dashboard/leveling', { A: require('../../../shared/settingsSchema').attrs, guild, settings, channels, adjusted, publicUrl, members, track, prefillUser: snowflake(q.user) || '', ...rolesPart, active: tab });
});

// Manual level change: add, take away or set an exact level. Roles for levels are updated right away.
router.post('/:guildId/leveling/adjust', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const from = req.body.back === 'leaderboard' ? 'leaderboard' : 'leveling-data';
  const userId = snowflake(req.body.userId);
  if (!userId) return res.redirect(saved(guildId, from, 'baduser') + '#adjust');
  const problem = await require('../../utils/members').memberProblem(guildId, userId);
  if (problem) return res.redirect(saved(guildId, from, problem) + '#adjust');
  const mode = ['add', 'remove', 'set'].includes(req.body.mode) ? req.body.mode : 'add';
  const { MAX_LEVEL } = require('../../../bot/modules/leveling');
  const amount = clampInt(req.body.amount, mode === 'set' ? 0 : 1, MAX_LEVEL, mode === 'set' ? 0 : 1);

  const result = await require('../../../services/levels').adjustLevel(guildId, userId, mode, amount); // the same as /level
  if (!result) return res.redirect(saved(guildId, from, 'invalid') + '#adjust');

  // Level roles (best effort: the member may have left, or the bot may not be allowed to give a role).
  let roles = 'none';
  try {
    const settings = await getSettings(guildId);
    const levelRoles = (await LevelRole.findAll({ where: { guildId } })).map((r) => ({ level: r.level, roleId: r.roleId, track: r.track, keep: Boolean(r.keep) }));
    if (levelRoles.length) {
      const { computeAdjustRoleChanges } = require('../../../bot/modules/levelRoles');
      const member = await botApi.get(`/guilds/${guildId}/members/${userId}`).then((r) => r.data).catch(() => null);
      if (member && !member.user?.bot) {
        const { add, remove } = computeAdjustRoleChanges(levelRoles, result.level, member.roles || [], settings.levelRolesReplace, result.level < result.previousLevel);
        const reason = { headers: { 'X-Audit-Log-Reason': encodeURIComponent('Уровень изменён администратором') } };
        const guard = await roleGuard(guildId, req.user?.id);
        let failed = false; let blocked = false;
        for (const id of add) {
          if (guard.check(id)) { blocked = true; continue; }
          await botApi.put(`/guilds/${guildId}/members/${userId}/roles/${id}`, null, reason).catch(() => { failed = true; });
        }
        for (const id of remove) {
          if (guard.check(id)) { blocked = true; continue; }
          await botApi.delete(`/guilds/${guildId}/members/${userId}/roles/${id}`, reason).catch(() => { failed = true; });
        }
        roles = failed ? 'fail' : blocked ? 'blocked' : 'ok';
      }
    }
  } catch (err) {
    roles = 'fail';
  }
  res.redirect(`/dashboard/${guildId}/${from}?adjusted=1&u=${userId}&from=${result.previousLevel}&to=${result.level}&roles=${roles}#adjust`);
});

// A tab's form says which part it holds (_section): only those fields change, so a switch that is not on this tab is not
// read as «off». A form without it (older pages, scripts) holds everything, as before.
router.post('/:guildId/leveling', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const part = String(req.body._section || '');
  const has = (p) => !part || part === p;
  const back = { accrual: 'leveling', rewards: 'leveling-rewards', notify: 'leveling-notify' }[part] || 'leveling';
  let missing = [];
  if (has('accrual')) {
  // Chat direction
  settings.chatEnabled = req.body.chatEnabled === 'on';
  const min = clampInt(req.body.xpPerMessageMin, 1, 1000, settings.xpPerMessageMin);
  const max = clampInt(req.body.xpPerMessageMax, 1, 1000, settings.xpPerMessageMax);
  settings.xpPerMessageMin = Math.min(min, max);
  settings.xpPerMessageMax = Math.max(min, max);
  settings.xpCooldownSeconds = clampInt(req.body.xpCooldownSeconds, 0, 3600, settings.xpCooldownSeconds);
  settings.chatCoinsPerMessage = clampInt(req.body.chatCoinsPerMessage, 0, 10000, settings.chatCoinsPerMessage);
  // Voice direction
  settings.voiceEnabled = req.body.voiceEnabled === 'on';
  settings.voiceXpPerMinute = clampInt(req.body.voiceXpPerMinute, 0, 500, settings.voiceXpPerMinute);
  settings.voiceCoinsPerMinute = clampInt(req.body.voiceCoinsPerMinute, 0, 10000, settings.voiceCoinsPerMinute);
  settings.voiceSkipMuted = req.body.voiceSkipMuted === 'on';
  settings.voiceMinMembers = clampInt(req.body.voiceMinMembers, 1, 10, settings.voiceMinMembers);
  }
  if (has('rewards')) {
  settings.crystalsPerLevel = clampInt(req.body.crystalsPerLevel, 0, 10000, settings.crystalsPerLevel);
  if (part === 'rewards') settings.levelRolesReplace = req.body.levelRolesReplace === 'on';
  }
  if (has('notify')) {
  missing = await pickChannels(req.body, settings, req.params.guildId, { levelUpChannelId: 'post' });
  settings.levelUpInVoice = req.body.levelUpInVoice === 'on';
  const { DESTINATIONS } = require('../../../bot/utils/levelUp');
  settings.levelUpDestination = DESTINATIONS.includes(req.body.levelUpDestination) ? req.body.levelUpDestination : 'auto';
  settings.levelUpMessage = String(req.body.levelUpMessage || '').trim().slice(0, 1500) || null;
  settings.levelUpEmbed = req.body.levelUpEmbed === 'on';
  settings.levelUpEmbedData = require('../../utils/embedForm').embedFromBody(req.body, 'levelUpEmbedData');
  settings.levelUpRewardOnly = req.body.levelUpRewardOnly === 'on';
  settings.levelUpEvery = clampInt(req.body.levelUpEvery, 1, 100, 1);
  settings.levelUpEveryUntil = clampInt(req.body.levelUpEveryUntil, 0, 1000, 0);
  }
  await settings.save();
  res.redirect(missing.length ? noPerm(req.params.guildId, back, missing) : saved(req.params.guildId, back));
});

// ---- Leaderboard (read-only) ----
// Import levels from another bot's export (JSON is read in the browser and sent here).
router.post('/:guildId/leveling/import', ensureGuildAccess, express.json({ limit: '25mb' }), async (req, res) => {
  try {
    const { importLacuna } = require('../../../bot/modules/importLevels');
    const result = await importLacuna(req.params.guildId, req.body && req.body.users);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Ошибка импорта' });
  }
});
// Body-parser problems (too large, bad JSON) answer in JSON too, so the page can show them.
router.use('/:guildId/leveling/import', (err, req, res, next) => {
  if (!err) return next();
  res.status(err.status || 400).json({ ok: false, error: err.type === 'entity.too.large' ? 'Файл слишком большой' : 'Не удалось прочитать файл' });
});

// Export all members' levels (JSON in the same shape the import reads, or CSV for spreadsheets).
router.get('/:guildId/leveling/export', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { totalXpForLevel } = require('../../../bot/modules/leveling');
  // plain rows with only the needed columns: 20x faster than full models on a big server
  const profiles = await MemberProfile.findAll({ where: { guildId }, order: [['xp', 'DESC']], attributes: ['userId', 'level', 'xp', 'messageCount', 'voiceSeconds', 'balance', 'chatXp', 'voiceXp', 'crystals'], raw: true });
  const rows = profiles.map((p) => ({
    userId: p.userId,
    level: p.level,
    xp: Number(p.xp),
    progress: Math.max(0, Number(p.xp) - totalXpForLevel(p.level)),
    messages: Number(p.messageCount),
    voiceSeconds: Number(p.voiceSeconds || 0),
    balance: Number(p.balance),
    chatXp: Number(p.chatXp || 0),
    voiceXp: Number(p.voiceXp || 0),
    crystals: Number(p.crystals || 0)
  }));

  if (req.query.format === 'csv') {
    const lines = ['user_id,level,xp,chat_xp,voice_xp,messages,voice_seconds,coins,crystals', ...rows.map((r) => [r.userId, r.level, r.xp, r.chatXp, r.voiceXp, r.messages, r.voiceSeconds, r.balance, r.crystals].join(','))];
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="levels-${guildId}.csv"` });
    return res.send('\ufeff' + lines.join('\n'));
  }

  const data = rows.map((r) => ({
    _id: r.userId,
    activities: {
      levels: [
        {
          guild_id: guildId,
          experience: { total: r.xp, current: r.progress, level: r.level },
          activity: { total_messages: r.messages, total_voice_time: r.voiceSeconds }
        }
      ],
      wallets: [{ guild_id: guildId, currencies: [{ id: 'DEFAULT', amount: r.balance }] }]
    },
    // Extra data of this bot: both level directions and the second currency.
    dark: { chatXp: r.chatXp, voiceXp: r.voiceXp, crystals: r.crystals }
  }));
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="levels-${guildId}.json"` });
  res.send(JSON.stringify(data, null, 2));
});


// The public leaderboard page: on/off and the level from which members appear there (a card on the levels page).
router.post('/:guildId/leveling/public', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  settings.leaderboardPublic = req.body.leaderboardPublic === 'on';
  settings.leaderboardMinLevel = clampInt(req.body.leaderboardMinLevel, 0, 1000, 0);
  await settings.save();
  res.redirect(`/dashboard/${req.params.guildId}/leveling-notify?saved=1#public-top`);
});

module.exports = router;
