const express = require('express');
const { Op } = require('sequelize');
const { PermissionFlagsBits: P } = require('discord.js');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuildChannels, getGuild, getUsers } = require('../../discordApi');
const { ModLog, Warning, Report } = require('../../../db');
const { clampInt, snowflake, saved, getSettings } = require('../../utils/common');
const { pickChannels, noPerm } = require('../../utils/channels');
const { getClient } = require('../../botBridge');

// «Наказания» — one module with tabs: overview, active punishments, warnings, automatic punishments, reports (the former
// module «Жалобы», same data and switch), the log and the settings. The old addresses (/moderation, /moderation/rules)
// keep working.
const router = express.Router();
const mod = () => require('../../../bot/modules/moderation');
const { formatDuration } = require('../../../bot/utils/duration');
const ACTIONS = ['warn', 'unwarn', 'mute', 'unmute', 'kick', 'ban', 'unban', 'clear', 'automod', 'note', 'role_mute', 'unrole_mute', 'quarantine', 'unquarantine', 'restrict', 'unrestrict', 'temprole', 'untemprole'];
const textChannels = (channels) => channels.filter((c) => c.type === 0 || c.type === 5);
const base = (req, page, extra) => ({ guild: extra.guild, settings: extra.settings, formatDuration, active: page, ...extra });

/** What the bot may do on this server, in words: its permissions and how high its role is. Null when the bot is not here. */
function botReadiness(guildId) {
  const g = getClient()?.guilds?.cache?.get(guildId);
  const me = g?.members?.me;
  if (!me) return null;
  const has = (f) => Boolean(me.permissions?.has?.(f));
  const top = me.roles?.highest;
  const above = top ? [...g.roles.cache.values()].filter((r) => r.id !== g.id && r.comparePositionTo(top) > 0 && !r.managed).sort((a, b) => b.position - a.position) : [];
  return {
    perms: [['Тайм-аут (мут)', has(P.ModerateMembers)], ['Выгонять', has(P.KickMembers)], ['Банить', has(P.BanMembers)], ['Управлять сообщениями', has(P.ManageMessages)]],
    role: top ? top.name : null,
    above: above.slice(0, 8).map((r) => r.name),
    aboveCount: above.length
  };
}

// ---- Обзор ----
router.get('/:guildId/moderation', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const week = new Date(Date.now() - 7 * 86400000);
  const [warns, cases7, openReports, tempBans, recent, reports] = await Promise.all([
    Warning.count({ where: { guildId, revokedAt: null } }),
    ModLog.count({ where: { guildId, createdAt: { [Op.gte]: week } } }),
    Report.count({ where: { guildId, status: 'open' } }),
    ModLog.count({ where: { guildId, action: 'ban', active: true } }),
    ModLog.findAll({ where: { guildId }, order: [['createdAt', 'DESC']], limit: 6 }),
    Report.findAll({ where: { guildId, status: 'open' }, order: [['createdAt', 'DESC']], limit: 5 })
  ]);
  const failedAuto = await Warning.count({ where: { guildId, autoAction: { [Op.like]: '%"status":"failed"%' }, createdAt: { [Op.gte]: week } } });
  const users = await getUsers([...new Set(recent.flatMap((l) => [l.userId, l.moderatorId]).concat(reports.flatMap((r) => [r.targetId, r.reporterId])))]);
  const { parseThresholds } = mod();
  res.render('dashboard/moderation', base(req, 'moderation', {
    guild, settings, users, recent, reports, ready: botReadiness(guildId), thresholds: parseThresholds(settings.modWarnThresholds),
    stats: { warns, cases7, openReports, tempBans, failedAuto }
  }));
});

// ---- Наказания: what is running now (temporary bans, mutes that have not run out) ----
router.get('/:guildId/moderation-punishments', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const now = Date.now();
  const [bans, mutes] = await Promise.all([
    ModLog.findAll({ where: { guildId, action: 'ban', active: true }, order: [['expiresAt', 'ASC']], limit: 100 }),
    ModLog.findAll({ where: { guildId, action: 'mute', createdAt: { [Op.gte]: new Date(now - 28 * 86400000) } }, order: [['createdAt', 'DESC']], limit: 300 })
  ]);
  // a mute counts while its time has not run out and no unmute came after it
  const unmutes = await ModLog.findAll({ where: { guildId, action: 'unmute', createdAt: { [Op.gte]: new Date(now - 28 * 86400000) } }, attributes: ['userId', 'createdAt'] });
  const seen = new Set();
  const running = mutes.filter((m) => {
    const end = new Date(m.createdAt).getTime() + Number(m.duration || 0);
    if (end <= now || seen.has(m.userId)) return false;
    if (unmutes.some((u) => u.userId === m.userId && new Date(u.createdAt) > new Date(m.createdAt))) return false;
    seen.add(m.userId); return true;
  }).map((m) => ({ ...m.get(), endsAt: new Date(new Date(m.createdAt).getTime() + Number(m.duration || 0)) }));
  const permBans = await ModLog.findAll({ where: { guildId, action: 'ban', active: false, duration: null }, order: [['createdAt', 'DESC']], limit: 30 });
  // punishments by roles and temporary roles: what runs now, with lifting and extending (stage 5)
  const { RolePunishment, TempRole } = require('../../../db');
  const q = snowflake(req.query.user) || '';
  const [rolePuns, tempRoles] = await Promise.all([
    RolePunishment.findAll({ where: { guildId, active: true, ...(q ? { userId: q } : {}) }, order: [['id', 'DESC']], limit: 200 }),
    TempRole.findAll({ where: { guildId, ...(q ? { userId: q } : {}) }, order: [['expiresAt', 'ASC']], limit: 200 })
  ]);
  const users = await getUsers([...new Set([...bans, ...running, ...permBans].flatMap((l) => [l.userId, l.moderatorId]).concat(rolePuns.flatMap((r) => [r.userId, r.givenBy]), tempRoles.flatMap((t) => [t.userId, t.givenBy])).filter((x) => x && /^\d+$/.test(x)))]);
  const cfg = require('../../../bot/utils/moduleConfig').read(settings, 'mod');
  const roleName = (id) => getClient()?.guilds?.cache?.get(guildId)?.roles?.cache?.get(id)?.name || null;
  const restoredRoles = req.query.lifted === '1' && /^\d+$/.test(req.query.restored || '') ? {
    given: clampInt(req.query.restored, 0, 250, 0),
    skipped: clampInt(req.query.skipped, 0, 250, 0)
  } : null;
  res.render('dashboard/moderation-punishments', base(req, 'moderation-punishments', { guild, settings, bans, mutes: running, permBans, users, rolePuns, tempRoles, cfg, roleName, q, restoredRoles, modfail: String(req.query.modfail || '').slice(0, 300) }));
});

// Lifting a running punishment from the panel: the bot does it in Discord and writes the case.
router.post('/:guildId/moderation-punishments/lift', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const userId = snowflake(req.body.userId);
  const kind = req.body.kind === 'ban' ? 'ban' : 'mute';
  const g = getClient()?.guilds?.cache?.get(guildId);
  if (!userId || !g) return res.redirect(saved(guildId, 'moderation-punishments', 'invalid'));
  // the same right as in Discord: «Управлять сервером» opens the panel, but lifting a ban needs «Банить», a mute — «Отправлять подумать»
  const denied = await appeals().mayDecide(g, req.user?.id, kind) || await require('../../../bot/utils/permissions').panelHierarchyError(g, req.user?.id, userId);
  if (denied) return res.redirect(`/dashboard/${guildId}/moderation-punishments?modfail=${encodeURIComponent(denied)}`);
  const reason = `Снято в панели${req.user?.username ? ` (${req.user.username})` : ''}`;
  try {
    if (kind === 'ban') await mod().unbanUser(g, userId, { moderatorId: req.user?.id || g.client.user.id, reason });
    else {
      const member = await g.members.fetch(userId).catch(() => null);
      if (!member) return res.redirect(saved(guildId, 'moderation-punishments', 'notmember'));
      const why = mod().whyCannot(g, member, 'unmute');
      if (why) return res.redirect(`/dashboard/${guildId}/moderation-punishments?modfail=${encodeURIComponent(why)}`);
      await member.timeout(null, reason);
      await require('../../../bot/utils/modlog').recordAndAnnounce(g, { userId, moderatorId: req.user?.id || g.client.user.id, action: 'unmute', reason });
    }
  } catch (err) {
    return res.redirect(`/dashboard/${guildId}/moderation-punishments?modfail=${encodeURIComponent(require('../../../bot/utils/punishable').apiErrorText(err, kind === 'ban' ? 'ban' : 'unmute'))}`);
  }
  res.redirect(saved(guildId, 'moderation-punishments', 'lifted'));
});

/** A punishment by role or a temporary role from the panel: lift now, or extend. Needs «Управлять ролями» and a target below the moderator. */
async function roleAction(req, res, which) {
  const { guildId } = req.params;
  const back = (flag, why) => res.redirect(why ? `/dashboard/${guildId}/moderation-punishments?modfail=${encodeURIComponent(why)}` : saved(guildId, 'moderation-punishments', flag));
  const g = getClient()?.guilds?.cache?.get(guildId);
  if (!g) return back('offline');
  const { RolePunishment, TempRole } = require('../../../db');
  const row = which === 'role' ? await RolePunishment.findOne({ where: { id: clampInt(req.params.id, 1, 2147483647, 0), guildId, active: true } })
    : await TempRole.findOne({ where: { id: clampInt(req.params.id, 1, 2147483647, 0), guildId } });
  if (!row) return back('invalid');
  const moderator = await g.members.fetch(req.user?.id).catch(() => null);
  if (g.ownerId !== req.user?.id && !moderator?.permissions?.has?.(P.ManageRoles)) return back(null, 'Для этого нужно право «Управлять ролями» на сервере.');
  const h = await require('../../../bot/utils/permissions').panelHierarchyError(g, req.user?.id, row.userId);
  if (h) return back(null, h);
  try {
    if (req.params.act === 'lift') {
      if (which === 'role') {
        const result = await require('../../../bot/modules/punishments').lift(g, row, { by: req.user?.id, reason: String(req.body.reason || '').slice(0, 200) || 'Снято в панели' });
        if (!result.ok) return back(null, 'Это наказание уже не действует.');
        if (row.kind === 'quarantine') {
          return res.redirect(`${saved(guildId, 'moderation-punishments', 'lifted')}&restored=${result.given.length}&skipped=${result.skipped.length}`);
        }
      } else {
        await require('../../../bot/modules/tempRoles').removeWithCase(g, row, { byId: req.user?.id, reason: 'Снята в панели' });
      }
      return back('lifted');
    }
    const ms = require('../../../bot/utils/duration').parseDuration(String(req.body.duration || ''));
    if (!ms) return back(null, 'Не понял срок продления: например, 1d или 12h.');
    if (which === 'role') await require('../../../bot/modules/punishments').extend(row, ms, req.user?.id);
    else await require('../../../bot/modules/tempRoles').extendWithCase(row, ms, req.user?.id);
    return back('saved');
  } catch (err) { return back(null, err.message); }
}
router.post('/:guildId/moderation-punishments/role/:id(\\d+)/:act(lift|extend)', ensureGuildAccess, (req, res) => roleAction(req, res, 'role'));
router.post('/:guildId/moderation-punishments/temprole/:id(\\d+)/:act(lift|extend)', ensureGuildAccess, (req, res) => roleAction(req, res, 'temp'));

// ---- Предупреждения ----
router.get('/:guildId/moderation-warnings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const f = { state: ['active', 'revoked', 'all'].includes(req.query.state) ? req.query.state : 'active', user: snowflake(req.query.user) || '', auto: req.query.auto === 'failed' ? 'failed' : '' };
  const where = { guildId };
  if (f.state === 'active') where.revokedAt = null;
  if (f.state === 'revoked') where.revokedAt = { [Op.ne]: null };
  if (f.user) where.userId = f.user;
  if (f.auto) where.autoAction = { [Op.like]: '%"status":"failed"%' };
  const page = clampInt(req.query.page, 0, 1000, 0);
  const [rows, total] = await Promise.all([Warning.findAll({ where, order: [['id', 'DESC']], limit: 50, offset: page * 50 }), Warning.count({ where })]);
  const users = await getUsers([...new Set(rows.flatMap((w) => [w.userId, w.moderatorId, w.revokedBy].filter(Boolean)))]);
  const parse = (t) => { try { return JSON.parse(t || 'null'); } catch { return null; } };
  const expireDays = Number(settings.modWarnExpireDays) || 0;
  res.render('dashboard/moderation-warnings', base(req, 'moderation-warnings', {
    guild, settings, users, total, page, f, expireDays,
    rows: rows.map((w) => ({ ...w.get(), auto: parse(w.autoAction), expired: expireDays > 0 && new Date(w.createdAt) < new Date(Date.now() - expireDays * 86400000) })),
    describe: (a) => (a ? mod().describeEscalation(a) : null), punishmentName: mod().punishmentName, modfail: String(req.query.modfail || '').slice(0, 300)
  }));
});

router.post('/:guildId/moderation-warnings/:id/revoke', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const w = await Warning.findOne({ where: { id: clampInt(req.params.id, 1, 2147483647, 0), guildId } });
  if (!w) return res.redirect(saved(guildId, 'moderation-warnings', 'invalid'));
  const gg = getClient()?.guilds?.cache?.get(guildId);
  const denied = await appeals().mayDecide(gg, req.user?.id, 'warn') || await require('../../../bot/utils/permissions').panelHierarchyError(gg, req.user?.id, w.userId);
  if (denied) return res.redirect(`/dashboard/${guildId}/moderation-warnings?modfail=${encodeURIComponent(denied)}`);
  const reason = String(req.body.reason || '').trim().slice(0, 200) || 'Снято в панели';
  if (!(await mod().revokeWarning(w, { by: req.user?.id || 'panel', reason, guild: gg || null }))) return res.redirect(saved(guildId, 'moderation-warnings', 'warn_already'));
  const g = getClient()?.guilds?.cache?.get(guildId);
  if (g) await require('../../../bot/utils/modlog').recordAndAnnounce(g, { userId: w.userId, moderatorId: req.user?.id || g.client.user.id, action: 'unwarn', reason: `Снято предупреждение #${w.id}: ${reason}` }).catch(() => {});
  res.redirect(saved(guildId, 'moderation-warnings', 'unwarned'));
});

// ---- Автонаказания ----
router.get('/:guildId/moderation-auto', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const week = new Date(Date.now() - 30 * 86400000);
  const recent = await Warning.findAll({ where: { guildId, autoAction: { [Op.ne]: null }, createdAt: { [Op.gte]: week } }, order: [['id', 'DESC']], limit: 20 });
  const users = await getUsers([...new Set(recent.map((w) => w.userId))]);
  const parse = (t) => { try { return JSON.parse(t || 'null'); } catch { return null; } };
  res.render('dashboard/moderation-auto', base(req, 'moderation-auto', {
    guild, settings, users, thresholds: mod().parseThresholds(settings.modWarnThresholds), ready: botReadiness(guildId),
    cfg: require('../../../bot/utils/moduleConfig').read(settings, 'mod'), roles: (await require('../../discordApi').getGuildRoles(guildId).catch(() => [])).filter((r) => r.name !== '@everyone' && !r.managed).sort((a, b) => b.position - a.position),
    recent: recent.map((w) => ({ id: w.id, userId: w.userId, createdAt: w.createdAt, auto: parse(w.autoAction) })), describe: (a) => mod().describeEscalation(a)
  }));
});

/** Saves the "N warnings -> action" rows from the form. */
function saveThresholds(settings, body) {
  const list = (v) => [].concat(v ?? []);
  const counts = list(body.thrCount), acts = list(body.thrAction), mins = list(body.thrMinutes);
  const { parseThresholds, ESCALATION_ACTIONS } = mod();
  const rows = counts.map((c, i) => ({ count: clampInt(c, 0, 100, 0), action: ESCALATION_ACTIONS.includes(acts[i]) ? acts[i] : 'mute', minutes: clampInt(mins[i], 0, 40320 * 52, 0) }));
  // One rule per number of warnings (the last one wins); mutes are limited by Discord to 28 days.
  const byCount = new Map(rows.filter((r) => r.count >= 1).map((r) => [r.count, { ...r, minutes: r.action === 'mute' ? Math.min(Math.max(r.minutes, 1), 40320) : r.action === 'kick' ? 0 : r.minutes }]));
  settings.modWarnThresholds = JSON.stringify(parseThresholds(JSON.stringify([...byCount.values()])));
}

router.post('/:guildId/moderation/auto', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  settings.modEscalateNeedsPerm = req.body.modEscalateNeedsPerm === 'on';
  settings.modWarnExpireDays = clampInt(req.body.modWarnExpireDays, 0, 365, settings.modWarnExpireDays);
  saveThresholds(settings, req.body);
  await settings.save();
  res.redirect(saved(req.params.guildId, 'moderation-auto'));
});

// ---- Жалобы (the former module) ----
router.get('/:guildId/moderation-reports', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings, channels] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId)]);
  const status = ['open', 'done', 'ignored', 'all'].includes(req.query.status) ? req.query.status : 'open';
  const where = status === 'all' ? { guildId } : { guildId, status };
  const [rows, counts] = await Promise.all([
    Report.findAll({ where, order: [['id', 'DESC']], limit: 50 }),
    Promise.all(['open', 'done', 'ignored'].map((s) => Report.count({ where: { guildId, status: s } })))
  ]);
  const users = await getUsers([...new Set(rows.flatMap((r) => [r.targetId, r.reporterId, r.handledBy].filter(Boolean)))]);
  const { CATEGORIES } = require('../../../bot/modules/reports');
  res.render('dashboard/moderation-reports', base(req, 'moderation-reports', { guild, settings, channels: textChannels(channels), rows, users, status, counts: { open: counts[0], done: counts[1], ignored: counts[2] }, CATEGORIES }));
});

router.post('/:guildId/moderation/reports', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const missing = await pickChannels(req.body, settings, req.params.guildId, { reportChannelId: 'post' });
  settings.reportDailyLimit = clampInt(req.body.reportDailyLimit, 1, 50, 5);
  settings.reportJoinAlert = req.body.reportJoinAlert === 'on';
  await settings.save();
  res.redirect(missing.length ? noPerm(req.params.guildId, 'moderation-reports', missing) : saved(req.params.guildId, 'moderation-reports'));
});

// Closing a report from the panel without a punishment: the message in Discord loses its buttons.
router.post('/:guildId/moderation-reports/:id/ignore', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const r = await Report.findOne({ where: { id: clampInt(req.params.id, 1, 2147483647, 0), guildId } });
  if (!r || r.status !== 'open') return res.redirect(saved(guildId, 'moderation-reports', 'invalid'));
  // only an open report is closed: two admins pressing at once close it once
  const [n] = await Report.update({ status: 'ignored', decision: 'Отклонена в панели', handledBy: req.user?.id || null }, { where: { id: r.id, status: 'open' } });
  if (n) await require('../../../bot/modules/reports').refreshReportMessage?.(await Report.findByPk(r.id)).catch(() => {});
  res.redirect(saved(guildId, 'moderation-reports', 'reportclosed'));
});

// ---- Журнал ----
router.get('/:guildId/moderation-log', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const action = ACTIONS.includes(req.query.action) ? req.query.action : '';
  const user = snowflake(req.query.user) || '';
  const page = clampInt(req.query.page, 0, 1000, 0);
  const where = { guildId };
  if (action) where.action = action;
  if (user) where[Op.or] = [{ userId: user }, { moderatorId: user }];
  const [logs, total] = await Promise.all([ModLog.findAll({ where, order: [['createdAt', 'DESC']], limit: 50, offset: page * 50 }), ModLog.count({ where })]);
  const users = await getUsers(logs.flatMap((l) => [l.userId, l.moderatorId]));
  res.render('dashboard/moderation-log', base(req, 'moderation-log', { guild, settings, logs, users, action, user, page, total }));
});

// ---- Общие вердикты: open ones first, then the decided, expired and cancelled ----
router.get('/:guildId/moderation-verdicts', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const vd = require('../../../bot/modules/verdicts');
  const status = Object.keys(vd.STATUS).includes(req.query.status) ? req.query.status : '';
  const [guild, settings, list] = await Promise.all([getGuild(guildId), getSettings(guildId), vd.list(guildId, { status: status || null, limit: 100 })]);
  const users = await getUsers([...new Set(list.flatMap((v) => [v.targetId, v.createdBy, ...v.votes.map((x) => x.moderatorId)]))]);
  const cfg = require('../../../bot/utils/moduleConfig').read(settings, 'mod');
  res.render('dashboard/moderation-verdicts', base(req, 'moderation-verdicts', { guild, settings, list, users, status, cfg, VD: vd }));
});
router.post('/:guildId/moderation-verdicts/:id(\\d+)/cancel', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const v = await require('../../../db').Verdict.findOne({ where: { guildId, id: Number(req.params.id), status: 'open' } });
  if (v) {
    await v.update({ status: 'cancelled', decidedAt: new Date(), note: `отменён в панели${req.user?.id ? ` (<@${req.user.id}>)` : ''}` });
    const g = getClient()?.guilds?.cache?.get(guildId);
    if (g) await require('../../../bot/modules/verdicts').refresh(g, await getSettings(guildId), v);
  }
  res.redirect(saved(guildId, 'moderation-verdicts'));
});

// ---- История участника: everything about one member, in the viewer's own view of histories ----
router.get('/:guildId/moderation-member/:userId(\\d{15,25})', ensureGuildAccess, async (req, res) => {
  const { guildId, userId } = req.params;
  const h = require('../../../bot/modules/memberHistory');
  const view = await h.viewOf(req.user?.id || '0');
  const [guild, settings, hist] = await Promise.all([getGuild(guildId), getSettings(guildId), h.entries(guildId, userId, view)]);
  const users = await getUsers([...new Set([userId, ...hist.items.map((x) => x.by).filter(Boolean)])]);
  res.render('dashboard/moderation-member', base(req, 'moderation-log', { guild, settings, userId, hist, users, H: h }));
});
router.post('/:guildId/moderation-member/view', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const h = require('../../../bot/modules/memberHistory');
  if (req.user?.id) await h.saveView(req.user.id, req.body.reset === '1' ? h.DEFAULT_VIEW : h.viewFromForm(req.body));
  const back = snowflake(req.body.userId);
  res.redirect(back ? `/dashboard/${guildId}/moderation-member/${back}?saved=1` : saved(guildId, 'moderation-log'));
});

// ---- Настройки ----
router.get('/:guildId/moderation-settings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings, channels, roles] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId), require('../../discordApi').getGuildRoles(guildId).catch(() => [])]);
  const cfg = require('../../../bot/utils/moduleConfig').read(settings, 'mod');
  // the check of the mute and quarantine roles in the channels (the bot's own view of the server)
  const g = getClient()?.guilds?.cache?.get(guildId);
  const P2 = require('../../../bot/modules/punishments');
  // each punish role: what a member with it can still do in the channels (null: the bot is offline)
  const checks = g ? Object.fromEntries(cfg.punishRoles.filter((r) => r.roleId).map((r) => [r.id, P2.checkPunishRole(g, r, cfg.quarantineChannelId)])) : null;
  // a role at or above the bot's highest one: the bot can neither give nor take it (a badge by the list); the alarm mode now
  const botTop = await require('../../utils/roles').botTopPosition(guildId).catch(() => null);
  const lockdown = await require('../../../db').GuildLockdownState.findByPk(guildId).catch(() => null);
  const snapMod = require('../../../bot/modules/structureSnapshots');
  const snaps = await snapMod.list(guildId).catch(() => []);
  const snapDepth = g ? await snapMod.depthOf(g) : snapMod.FREE_DEPTH;
  res.render('dashboard/moderation-settings', base(req, 'moderation-settings', { guild, settings, channels: textChannels(channels), ready: botReadiness(guildId), cfg, checks, permPresets: require('../../../bot/utils/moduleConfig').PERM_PRESETS, botTop, lockdown, botHere: Boolean(g), snaps, snapDepth,
    lockdownPartial: req.query.lockdownPartial === '1',
    snapErr: req.query.snap ? String(req.query.snap).slice(0, 20) : null,
    roles: roles.filter((r) => r.name !== '@everyone' && !r.managed).sort((a, b) => b.position - a.position), fixed: req.query.fixed ? String(req.query.fixed).slice(0, 40) : null }));
});

// the roles of punishments, the restriction roles, reason presets, the ladder (all in modConfig: bot/utils/moduleConfig.js)
router.post('/:guildId/moderation/modcfg', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const mc = require('../../../bot/utils/moduleConfig');
  // an empty step of the ladder (no «at») is not a step
  for (const k of Object.keys(req.body)) { const m = /^ladder_(\d+)_at$/.exec(k); if (m && !String(req.body[k]).trim()) for (const x of Object.keys(req.body)) if (x.startsWith(`ladder_${m[1]}_`)) delete req.body[x]; }
  const { values, fieldErrors } = mc.fromForm('mod', req.body);
  const page = req.body._page === 'auto' ? 'moderation-auto' : 'moderation-settings';
  const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
  if (Object.keys(fieldErrors).length) return wantsJson ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/${page}?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  const settings = await getSettings(guildId);
  if (values.ladder) values.ladder = values.ladder.filter((st) => (st.action === 'punish_role' ? st.punishRoleId : !['temprole', 'restrict'].includes(st.action) || st.roleId || st.punishRoleId));
  mc.write(settings, 'mod', values);
  if (req.body._page === 'auto') {
    settings.modEscalateNeedsPerm = req.body.modEscalateNeedsPerm === 'on';
    settings.modWarnExpireDays = clampInt(req.body.modWarnExpireDays, 0, 365, settings.modWarnExpireDays);
  }
  await settings.save();
  if (wantsJson) return res.json({ ok: true });
  res.redirect(saved(guildId, page));
});

// «Тревожный режим»: on (the same as /lockdown on) or off (every changed channel back as it was)
router.post('/:guildId/moderation/lockdown', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const g = getClient()?.guilds?.cache?.get(guildId);
  if (!g) return res.redirect(saved(guildId, 'moderation-settings', 'offline'));
  const ld = require('../../../bot/modules/lockdown');
  if (req.body.action === 'off') {
    const result = await ld.lift(g, { by: req.user?.id || null });
    if (!result.ok && !result.notActive) return res.redirect(`/dashboard/${guildId}/moderation-settings?lockdownPartial=1#raid`);
    return res.redirect(`/dashboard/${guildId}/moderation-settings?saved=1#raid`);
  }
  const settings = await getSettings(guildId);
  const cfg = require('../../../bot/utils/moduleConfig').read(settings, 'mod');
  const notify = settings.modLogChannelId ? g.channels.cache.get(settings.modLogChannelId) : null;
  await ld.start(g, { mode: req.body.mode === 'slowmode' ? 'slowmode' : 'lock', slowmodeSec: cfg.raidSlowmodeSec, reason: String(req.body.reason || '').slice(0, 200) || 'включён из панели',
    by: req.user?.id || null, minutes: clampInt(req.body.minutes, 0, 1440, 0), pauseInvites: req.body.invites === 'on', notify });
  res.redirect(`/dashboard/${guildId}/moderation-settings?saved=1#raid`);
});

// ---- Снимки структуры (bot/modules/structureSnapshots.js): take one, look at what a restore would do, run its steps ----
const snapshots = () => require('../../../bot/modules/structureSnapshots');
router.post('/:guildId/moderation/snapshots', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const g = getClient()?.guilds?.cache?.get(guildId);
  if (!g) return res.redirect(saved(guildId, 'moderation-settings', 'offline'));
  const r = await snapshots().take(g, { reason: 'manual', by: req.user?.id || null });
  res.redirect(`/dashboard/${guildId}/moderation-settings?${r.error ? `snap=${r.error}` : r.same ? 'snap=same' : 'saved=1'}#snapshots`);
});
router.get('/:guildId/moderation-snapshot/:id(\\d+)', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const snap = await snapshots().get(guildId, req.params.id);
  if (!snap) return res.redirect(saved(guildId, 'moderation-settings', 'invalid'));
  const g = getClient()?.guilds?.cache?.get(guildId);
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const st = snapshots().status(guildId);
  const by = snap.by ? await getUsers([snap.by]).catch(() => ({})) : {};
  res.render('dashboard/moderation-snapshot', base(req, 'moderation-settings', { guild, settings, snap, plan: g ? snapshots().plan(g, snap) : null, run: st && st.snapId === snap.id ? st : null,
    busy: Boolean(st && !st.finishedAt && st.snapId !== snap.id), byName: (snap.by && by[snap.by]?.name) || null, err: req.query.err ? String(req.query.err).slice(0, 20) : null }));
});
router.post('/:guildId/moderation-snapshot/:id(\\d+)/step/:step(roles|categories|channels|perms)', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const g = getClient()?.guilds?.cache?.get(guildId);
  const snap = await snapshots().get(guildId, req.params.id);
  if (!g || !snap) return res.redirect(saved(guildId, 'moderation-settings', g ? 'invalid' : 'offline'));
  const r = await snapshots().runStep(g, snap, req.params.step, { by: req.user?.id || null });
  res.redirect(`/dashboard/${guildId}/moderation-snapshot/${snap.id}${r.error ? `?err=${r.error}` : '?started=1'}`);
});
router.post('/:guildId/moderation-snapshot/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const snap = await snapshots().get(guildId, req.params.id);
  if (snap) await snap.destroy();
  res.redirect(`/dashboard/${guildId}/moderation-settings?saved=1#snapshots`);
});

// «Проставить запреты»: the denies of the mute role, or «only the review channel» of the quarantine role, in every channel
router.post('/:guildId/moderation/roles/fix', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const g = getClient()?.guilds?.cache?.get(guildId);
  if (!g) return res.redirect(saved(guildId, 'moderation-settings', 'offline'));
  const cfg = require('../../../bot/utils/moduleConfig').read(await getSettings(guildId), 'mod');
  const P2 = require('../../../bot/modules/punishments');
  // a punish role of the list by its id; the older form names the kind (mute or quarantine)
  const entry = req.body.punishRoleId ? P2.punishRoleOf(cfg, String(req.body.punishRoleId)) : null;
  const kind = req.body.kind === 'quarantine' ? 'quarantine' : 'role_mute';
  const roleId = entry ? entry.roleId : kind === 'quarantine' ? cfg.quarantineRoleId : cfg.muteRoleId;
  if (!roleId) return res.redirect(saved(guildId, 'moderation-settings', 'invalid'));
  try {
    const r = entry ? await P2.fixPunishRole(g, entry, cfg.quarantineChannelId) : await P2.fixChannels(g, kind, roleId, cfg.quarantineChannelId);
    res.redirect(`/dashboard/${guildId}/moderation-settings?fixed=${r.done}-${r.failed}`);
  } catch (err) { res.redirect(`/dashboard/${guildId}/moderation-settings?invalid=1`); }
});

// ---- Дело: the case, its notes and changes, a new note, a new reason ----
router.get('/:guildId/moderation-case/:n(\\d+)', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { CaseNote, RolePunishment, TempRole } = require('../../../db');
  const n = clampInt(req.params.n, 1, 2147483647, 0);
  const entry = await ModLog.findOne({ where: { guildId, caseNumber: n } });
  if (!entry) return res.redirect(saved(guildId, 'moderation-log', 'invalid'));
  const [guild, settings, notes, rolePun, tempRole, history] = await Promise.all([getGuild(guildId), getSettings(guildId),
    CaseNote.findAll({ where: { guildId, caseNumber: n }, order: [['id', 'ASC']] }), RolePunishment.findOne({ where: { guildId, caseNumber: n } }), TempRole.findOne({ where: { guildId, caseNumber: n } }),
    ModLog.findAll({ where: { guildId, userId: entry.userId }, order: [['id', 'DESC']], limit: 10 })]);
  const users = await getUsers([...new Set([entry.userId, entry.moderatorId, ...notes.map((x) => x.authorId), ...history.map((h) => h.moderatorId)].filter(Boolean))]);
  const punLabels = await require('../../../bot/modules/punishments').caseLabels(guildId, [entry.caseNumber, ...history.map((h) => h.caseNumber)], settings);
  res.render('dashboard/moderation-case', base(req, 'moderation-log', { guild, settings, entry, notes, rolePun, tempRole, history, users, punLabels }));
});
router.post('/:guildId/moderation-case/:n(\\d+)/:what(note|reason)', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const n = clampInt(req.params.n, 1, 2147483647, 0);
  const entry = await ModLog.findOne({ where: { guildId, caseNumber: n } });
  const text = String(req.body.text || '').trim().slice(0, 900);
  if (!entry || !text) return res.redirect(`/dashboard/${guildId}/moderation-case/${n}?invalid=1`);
  const { CaseNote } = require('../../../db');
  if (req.params.what === 'reason') {
    if (entry.userId === req.user?.id) return res.redirect(`/dashboard/${guildId}/moderation-case/${n}?invalid=1`); // nobody rewrites his own case
    await CaseNote.create({ guildId, caseNumber: n, authorId: req.user?.id || null, kind: 'reason', text: `Причина изменена. Было: ${String(entry.reason || '—').slice(0, 900)}` });
    await entry.update({ reason: text });
  } else {
    await CaseNote.create({ guildId, caseNumber: n, authorId: req.user?.id || null, kind: 'note', text });
  }
  res.redirect(`/dashboard/${guildId}/moderation-case/${n}?saved=1`);
});

router.post('/:guildId/moderation/settings', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const missing = await pickChannels(req.body, settings, req.params.guildId, { modLogChannelId: 'post' });
  settings.modDmEnabled = req.body.modDmEnabled === 'on';
  settings.modRequireReason = req.body.modRequireReason === 'on';
  await settings.save();
  res.redirect(missing.length ? noPerm(req.params.guildId, 'moderation-settings', missing) : saved(req.params.guildId, 'moderation-settings'));
});

// ---- the old forms (bookmarks, other pages): still accepted ----
router.post('/:guildId/moderation', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const missing = await pickChannels(req.body, settings, req.params.guildId, { modLogChannelId: 'post', reportChannelId: 'post' });
  if (req.body.reportDailyLimit !== undefined) settings.reportDailyLimit = clampInt(req.body.reportDailyLimit, 1, 50, 5);
  if (req.body.reportChannelId !== undefined) settings.reportJoinAlert = req.body.reportJoinAlert === 'on';
  await settings.save();
  res.redirect(missing.length ? noPerm(req.params.guildId, 'moderation-settings', missing) : saved(req.params.guildId, 'moderation-settings'));
});
router.post('/:guildId/moderation/rules', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  settings.modDmEnabled = req.body.modDmEnabled === 'on';
  settings.modRequireReason = req.body.modRequireReason === 'on';
  settings.modEscalateNeedsPerm = req.body.modEscalateNeedsPerm === 'on';
  settings.modWarnExpireDays = clampInt(req.body.modWarnExpireDays, 0, 365, settings.modWarnExpireDays);
  saveThresholds(settings, req.body);
  await settings.save();
  res.redirect(saved(req.params.guildId, 'moderation-auto'));
});

// ---- Апелляции: the queue, one appeal (punishment, the author's text, comments, decision), the settings ----
const appeals = () => require('../../../bot/modules/appeals');
router.get('/:guildId/moderation-appeals', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { Appeal } = require('../../../db');
  const [guild, settings, channels] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId)]);
  const status = ['new', 'review', 'info', 'approved', 'rejected', 'all'].includes(req.query.status) ? req.query.status : 'new';
  const where = status === 'all' ? { guildId } : { guildId, status };
  const { AppealGuildPass } = require('../../../db');
  const [rows, counts, passes] = await Promise.all([
    Appeal.findAll({ where, order: [['id', 'DESC']], limit: 60 }),
    Promise.all(['new', 'review', 'info', 'approved', 'rejected'].map((x) => Appeal.count({ where: { guildId, status: x } }))),
    AppealGuildPass.findAll({ where: { guildId }, order: [['id', 'DESC']], limit: 30 })
  ]);
  const users = await getUsers([...new Set([...rows.flatMap((r) => [r.userId, r.moderatorId]), ...passes.flatMap((x) => [x.userId, x.approvedBy])].filter(Boolean))]);
  // the appeal server as the bot sees it: its channels and roles to choose from, what it may do there
  const AG = require('../../../bot/modules/appealGuild');
  const ag = settings.appealGuildId ? getClient()?.guilds?.cache?.get(settings.appealGuildId) : null;
  const agInfo = ag ? { name: ag.name, channels: [...ag.channels.cache.values()].filter((c) => c.type === 0).sort((a, b) => a.position - b.position).map((c) => ({ id: c.id, name: c.name })),
    roles: [...ag.roles.cache.values()].filter((r) => r.id !== ag.id && !r.managed).sort((a, b) => b.position - a.position).map((r) => ({ id: r.id, name: r.name })) } : null;
  res.render('dashboard/moderation-appeals', base(req, 'moderation-appeals', { guild, settings, channels: textChannels(channels), rows, users, status, passes, AG, agInfo, agCheck: AG.check(settings),
    counts: { new: counts[0], review: counts[1], info: counts[2], approved: counts[3], rejected: counts[4] }, AP: appeals(), panelUrl: (process.env.WEB_BASE_URL || '').replace(/\/+$/, ''), error: req.query.err ? String(req.query.err).slice(0, 300) : null }));
});

router.get('/:guildId/moderation-appeals/:id(\\d+)', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { Appeal, AppealNote } = require('../../../db');
  const appeal = await Appeal.findOne({ where: { id: Number(req.params.id), guildId } });
  if (!appeal) return res.redirect(saved(guildId, 'moderation-appeals', 'invalid'));
  const [guild, settings, notes, others] = await Promise.all([getGuild(guildId), getSettings(guildId), AppealNote.findAll({ where: { appealId: appeal.id }, order: [['id', 'ASC']] }),
    Appeal.findAll({ where: { guildId, userId: appeal.userId, id: { [Op.ne]: appeal.id } }, order: [['id', 'DESC']], limit: 10 })]);
  const history = await ModLog.findAll({ where: { guildId, userId: appeal.userId }, order: [['id', 'DESC']], limit: 15 });
  const users = await getUsers([...new Set([appeal.userId, appeal.moderatorId, ...notes.map((n) => n.authorId), ...history.map((h) => h.moderatorId)].filter(Boolean))]);
  // what an approval would do right now (the punishment may have ended or the bot may lack a right)
  let check = null;
  const g = getClient()?.guilds?.cache?.get(guildId);
  if (g && appeals().OPEN.includes(appeal.status)) check = await appeals().liftCheck(g, appeal).catch(() => null);
  const mayDecide = appeals().OPEN.includes(appeal.status) ? await appeals().mayDecide(g, req.user?.id, appeal.kind) : null;
  const punLabels = await require('../../../bot/modules/punishments').caseLabels(guildId, [appeal.caseNumber, ...history.map((h) => h.caseNumber)], settings);
  res.render('dashboard/moderation-appeal', base(req, 'moderation-appeals', { guild, settings, appeal, notes, others, history, users, check, mayDecide, punLabels, AP: appeals(), error: req.query.err ? String(req.query.err).slice(0, 300) : null }));
});

const back = (guildId, id, err) => `/dashboard/${guildId}/moderation-appeals/${id}${err ? `?err=${encodeURIComponent(err)}` : '?saved=1'}`;
router.post('/:guildId/moderation-appeals/:id(\\d+)/decide', ensureGuildAccess, async (req, res) => {
  const { guildId, id } = req.params;
  try {
    await appeals().decide(id, guildId, req.user?.id, String(req.body.decision || ''), req.body.reason);
    res.redirect(back(guildId, id));
  } catch (e) {
    if (!(e instanceof appeals().AppealError)) throw e;
    res.redirect(back(guildId, id, e.message));
  }
});
router.post('/:guildId/moderation-appeals/:id(\\d+)/comment', ensureGuildAccess, async (req, res) => {
  const { guildId, id } = req.params;
  try {
    await appeals().comment(id, guildId, req.user?.id, req.body.text, req.body.visible === 'on');
    res.redirect(back(guildId, id));
  } catch (e) {
    if (!(e instanceof appeals().AppealError)) throw e;
    res.redirect(back(guildId, id, e.message));
  }
});
router.post('/:guildId/moderation/appeals', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const settings = await getSettings(guildId);
  settings.appealsEnabled = req.body.appealsEnabled === 'on';
  settings.appealsMaxOpen = clampInt(req.body.appealsMaxOpen, 1, 10, 2);
  settings.appealsCooldownDays = clampInt(req.body.appealsCooldownDays, 0, 365, 7);
  settings.appealsLinks = req.body.appealsLinks === 'on';
  const kinds = Object.keys(appeals().KINDS).filter((k) => req.body[`kind_${k}`] === 'on');
  settings.appealsKinds = kinds.join(',');
  settings.appealsDm = req.body.appealsDm === 'on';
  const missing = await pickChannels(req.body, settings, guildId, { appealsChannelId: 'post' });
  await settings.save();
  res.redirect(missing.length ? noPerm(guildId, 'moderation-appeals', missing) : saved(guildId, 'moderation-appeals'));
});

// ---- the appeal server ----
const agBack = (guildId, err) => (err ? `/dashboard/${guildId}/moderation-appeals?err=${encodeURIComponent(err)}#appeal-guild` : saved(guildId, 'moderation-appeals'));
router.post('/:guildId/moderation/appeal-guild', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const AG = require('../../../bot/modules/appealGuild');
  const settings = await getSettings(guildId);
  const b = req.body;
  const mode = AG.MODES.includes(b.appealGuildMode) ? b.appealGuildMode : 'off';
  const agId = snowflake(b.appealGuildId) || null;
  if (agId && agId === guildId) return res.redirect(agBack(guildId, 'Сервер апелляций должен быть отдельным сервером, не этим.'));
  if (agId && agId !== settings.appealGuildId) {
    // the bot will make invites, give roles and kick people there: only for someone who manages that server too
    const ag = getClient()?.guilds?.cache?.get(agId);
    if (!ag) return res.redirect(agBack(guildId, 'Бот не состоит на этом сервере — сначала пригласите его туда.'));
    const me = await ag.members.fetch(req.user?.id).catch(() => null);
    const manages = ag.ownerId === req.user?.id || Boolean(me?.permissions?.has?.(P.ManageGuild));
    if (!manages) return res.redirect(agBack(guildId, 'Нужно право «Управлять сервером» на сервере апелляций — выбрать можно только сервер, которым вы управляете.'));
  }
  const ag = agId ? getClient()?.guilds?.cache?.get(agId) : null;
  const chId = snowflake(b.appealInviteChannelId) || null;
  const roleId = snowflake(b.appealGuildRoleId) || null;
  settings.appealGuildId = agId;
  settings.appealInviteChannelId = chId && ag?.channels?.cache?.has(chId) ? chId : null;
  settings.appealGuildRoleId = roleId && ag?.roles?.cache?.has(roleId) ? roleId : null;
  settings.appealGuildMode = mode;
  settings.appealGuildKinds = Object.keys(appeals().KINDS).filter((k) => b[`agkind_${k}`] === 'on').join(',') || 'ban';
  settings.appealInviteHours = clampInt(b.appealInviteHours, 1, 168, 48);
  settings.appealGuildThread = b.appealGuildThread === 'on';
  settings.appealGuildKickOnDone = b.appealGuildKickOnDone === 'on';
  settings.appealGuildStrict = AG.STRICT.includes(b.appealGuildStrict) ? b.appealGuildStrict : 'off';
  if (mode !== 'off' && (!settings.appealGuildId || !settings.appealInviteChannelId)) {
    settings.appealGuildMode = 'off';
    await settings.save();
    return res.redirect(agBack(guildId, 'Сохранено, но режим выключен: выберите сервер апелляций и канал для приглашений.'));
  }
  await settings.save();
  res.redirect(saved(guildId, 'moderation-appeals'));
});
router.post('/:guildId/moderation-appeals/pass/:id(\\d+)/:act(approve|reject)', ensureGuildAccess, async (req, res) => {
  const { guildId, id, act } = req.params;
  const AG = require('../../../bot/modules/appealGuild');
  try {
    await AG.decide(Number(id), guildId, req.user?.id, act, req.body.reason, { client: getClient() });
    res.redirect(`/dashboard/${guildId}/moderation-appeals?saved=1#passes`);
  } catch (e) {
    if (!(e instanceof appeals().AppealError)) throw e;
    res.redirect(`/dashboard/${guildId}/moderation-appeals?err=${encodeURIComponent(e.message.slice(0, 300))}#passes`);
  }
});

module.exports = router;
module.exports.botReadiness = botReadiness;
