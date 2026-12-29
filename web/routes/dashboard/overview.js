const express = require('express');
const { Op } = require('sequelize');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getBotGuilds, getGuild, getUsers } = require('../../discordApi');
const { GuildSettings, MemberProfile, Warning, ModLog, CustomCommand, Alert, Giveaway } = require('../../../db');
const { refreshUserGuilds } = require('../../utils/userGuilds');
const { inviteUrl } = require('../../../bot/utils/invite');
const { hasManageAccess, getSettings } = require('../../utils/common');
const { discordInvite } = require('../../utils/support');

const router = express.Router();

async function announcedGiveaways() {
  const guildId = process.env.PANEL_GIVEAWAY_GUILD_ID?.trim();
  const channelId = process.env.PANEL_GIVEAWAY_CHANNEL_ID?.trim();
  const snowflake = /^\d{15,25}$/;
  if (!snowflake.test(guildId || '') || !snowflake.test(channelId || '')) return null;
  try {
    const rows = await Giveaway.findAll({
      where: { guildId, channelId, ended: false, endsAt: { [Op.gt]: new Date() }, messageId: { [Op.ne]: null } },
      attributes: ['prize', 'endsAt', 'messageId'],
      order: [['endsAt', 'ASC'], ['id', 'ASC']],
      limit: 3
    });
    const items = rows.filter(({ messageId }) => snowflake.test(messageId)).map(({ prize, endsAt }) => ({ prize, endsAt }));
    if (!items.length) return null;
    return { items, url: discordInvite() || `https://discord.com/channels/${guildId}/${channelId}` };
  } catch (err) {
    require('../../../bot/utils/logger').warn(`Panel giveaway lookup failed: ${err.name}`);
    return null;
  }
}

// ---- Guild picker ----
router.get('/', async (req, res) => {
  const [botGuilds, userGuilds] = await Promise.all([getBotGuilds(), refreshUserGuilds(req, { force: true })]);
  // «Права доступа»: a server is also listed where the person or one of his roles was given scopes; a server in the
  // strict mode lists a «Manage Server» member only if he was given scopes too (owners and administrators always)
  const { PanelRoleAccess } = require('../../../db');
  const access = require('../../utils/access');
  const present = userGuilds.filter((g) => botGuilds.has(g.id));
  const [granted, strictRows] = await Promise.all([
    PanelRoleAccess.findAll({ where: { guildId: present.map((g) => g.id) }, attributes: ['guildId'], group: ['guildId'], raw: true }).catch(() => []),
    GuildSettings.findAll({ where: { guildId: present.map((g) => g.id), panelStrict: true }, attributes: ['guildId', 'panelStrict'] }).catch(() => [])
  ]);
  const grantedIds = new Set(granted.map((r) => r.guildId)); const strict = new Map(strictRows.map((r) => [r.guildId, r]));
  const open = new Set();
  await Promise.all(present.map(async (g) => {
    if (hasManageAccess(g) && !strict.has(g.id)) { open.add(g.id); return; }
    if (!grantedIds.has(g.id) && !hasManageAccess(g)) return;
    const a = await access.resolve(g.id, req.user.id, { guild: g, settings: strict.get(g.id) || null }).catch(() => null);
    if (a && (a.full || a.scopes.size)) open.add(g.id);
  }));
  const guilds = userGuilds.filter((g) => open.has(g.id) || (!botGuilds.has(g.id) && hasManageAccess(g))).map((g) => {
    const live = botGuilds.get(g.id); // the bot's own data has the current name and icon
    return { ...g, name: live?.name || g.name, icon: live ? live.icon : g.icon, botPresent: Boolean(live), inviteUrl: live ? null : inviteUrl(process.env.DISCORD_CLIENT_ID, g.id) };
  });
  // Servers the bot was removed from keep their data for 14 days: tell how long is left.
  const gone = await GuildSettings.findAll({ where: { guildId: guilds.filter((g) => !g.botPresent).map((g) => g.id), leftAt: { [Op.ne]: null } }, attributes: ['guildId', 'leftAt'] });
  const left = new Map(gone.map((r) => [r.guildId, r.leftAt]));
  for (const g of guilds) {
    const at = left.get(g.id);
    if (at) g.daysLeft = Math.max(0, Math.ceil((new Date(at).getTime() + 14 * 86400000 - Date.now()) / 86400000));
  }
  // Servers with the bot first, then the rest, each alphabetically.
  guilds.sort((a, b) => Number(b.botPresent) - Number(a.botPresent) || a.name.localeCompare(b.name));
  res.render('guilds', { guilds });
});


// «Команды бота» on the home page: the slash commands of the modules switched on here (bot/utils/features.js), and the
// prefix of the server's own text commands when those are on. /help is always there: it lists what the member may use.
function botCommandsFor(settings) {
  const { FEATURES, isEnabled } = require('../../../bot/utils/features');
  const out = [];
  for (const f of FEATURES) {
    if (!f.commands.length || !isEnabled(settings, f.key)) continue;
    out.push({ title: f.title, commands: f.commands.slice(0, 4).map((c) => `/${c}`) });
  }
  if (isEnabled(settings, 'customCommands') && settings?.prefix) out.push({ title: 'Префикс своих текстовых команд', commands: [settings.prefix] });
  out.push({ title: 'Команды, которые доступны вам на этом сервере', commands: ['/help'] });
  return out;
}

// ---- Overview ----
router.get('/:guildId', ensureGuildAccess, async (req, res) => {
  const [guild, settings, giveaways] = await Promise.all([
    getGuild(req.params.guildId), getSettings(req.params.guildId), announcedGiveaways()
  ]);
  const where = { guildId: req.params.guildId };
  const [memberCount, warningCount, customCommandCount, alertCount, topMembers, recentLogs] = await Promise.all([
    MemberProfile.count({ where }), Warning.count({ where: { ...where, revokedAt: null } }), CustomCommand.count({ where }), Alert.count({ where }),
    MemberProfile.findAll({ where, order: [['xp', 'DESC']], limit: 7 }),
    ModLog.findAll({ where, order: [['createdAt', 'DESC']], limit: 7 })
  ]);
  const { BY_KEY, moduleStats } = require('../../modules');
  const [users, stats] = await Promise.all([
    getUsers([...topMembers.map((p) => p.userId), ...recentLogs.flatMap((l) => [l.userId, l.moderatorId])]),
    moduleStats(where.guildId)
  ]);
  const selected = BY_KEY.has(String(req.query.m || '')) ? String(req.query.m) : null;
  // "Требует внимания": what an admin should look at now, most urgent first; empty = all is well.
  const mods = res.locals.mods;
  const on = (k) => !mods || (mods.list.find((m) => m.key === k) || {}).on !== false;
  const g = `/dashboard/${req.params.guildId}`;
  const attention = [];
  if (res.locals.sys && !res.locals.sys.botOnline) attention.push({ level: 'bad', icon: 'moderation', text: 'Бот не в сети: команды и автоматические действия не работают', href: `${g}/changelog` });
  // «Жалобы и тикеты» (web/modules.js): [new reports, open tickets]
  const openReports = Number(stats.tickets?.[0]?.value) || 0;
  const openTickets = Number(stats.tickets?.[1]?.value) || 0;
  if (on('report') && openReports) attention.push({ level: 'warn', icon: 'report', text: `Новых жалоб: ${openReports}`, href: `${g}/moderation-reports` });
  if (on('tickets') && openTickets) attention.push({ level: 'warn', icon: 'tickets', text: `Открытых обращений: ${openTickets}`, href: `${g}/tickets-list` });
  if (on('moderation') && !settings.modLogChannelId) attention.push({ level: 'info', icon: 'moderation', text: 'Не выбран канал журнала наказаний', href: `${g}/moderation-settings` });
  if (on('logs') && !settings.logForumChannelId) attention.push({ level: 'info', icon: 'logs', text: 'Логи сервера не настроены', href: `${g}/logs` });
  const access = res.locals.access;
  const canOpen = (page) => require('../../modules').canOpen(access, page);
  if (canOpen('logs') && on('logs') && settings.logForumChannelId && (!settings.logWebhookId || !settings.logWebhookToken)) {
    attention.push({ level: 'warn', icon: 'logs', text: 'Вебхук логов недоступен. Переподключите форум.', href: `${g}/logs#connect` });
  }
  const records = require('../../../bot/utils/records');
  const live = require('../../botBridge').getClient?.()?.guilds?.cache?.get(where.guildId);
  const [logStatus, deletion, observation, healthReport] = await Promise.all([
    canOpen('logs') && on('logs') && settings.logForumChannelId && settings.logWebhookId && settings.logWebhookToken
      ? require('../../../bot/modules/serverLog').storedDeliveryStatus(where.guildId, settings.logWebhookId, require('../../utils/common').parseJson(settings.logThreads, {})).catch(() => ({})) : {},
    canOpen('automod') && on('automod') ? records.get(where.guildId, 'automod_delivery', 'delete').catch(() => null) : null,
    require('../../../bot/modules/operations').observationStatus(where.guildId).catch(() => null),
    live ? require('../../../bot/modules/health').inspect(live, settings).catch((err) => { require('../../../bot/utils/logger').warn(`Health check failed: ${err.message}`); return null; }) : null
  ]);
  if (req.user?.id && access) {
    const pulse = require('../../../bot/modules/pulse');
    const snapshot = await pulse.refresh(live, settings, healthReport).catch(() => null);
    res.locals.pulse = await pulse.view(where.guildId, req.user.id, access, snapshot).catch(() => null);
  }
  const deliveries = Object.values(logStatus);
  const logSuccessAt = Math.max(0, ...deliveries.map((entry) => entry.lastSuccess || 0));
  const recentLogFailure = deliveries.filter((entry) => !entry.ok).sort((a, b) => b.at - a.at)[0];
  if (recentLogFailure) attention.push({ level: 'warn', icon: 'logs', text: 'Часть логов не дошла до Discord', href: `${g}/logs#delivery`, at: recentLogFailure.at });
  if (deletion) attention.push({ level: 'warn', icon: 'moderation', text: 'Автомодерация не смогла удалить сообщение', href: `${g}/automod/check`, at: deletion.at });
  const canResumeRules = Boolean(observation && guild.owner_id && guild.owner_id === req.user?.id && req.access?.full);
  if (observation && (canResumeRules || canOpen('automod'))) attention.push({
    level: 'warn', icon: 'moderation',
    text: observation.expired ? 'Наблюдение закончилось. Правила приостановлены' : observation.endingSoon ? 'Наблюдение скоро закончится. Правила приостановлены' : 'Идёт наблюдение. Правила приостановлены',
    href: canResumeRules ? `${g}/operations#observation` : null, infoOnly: !canResumeRules, at: observation.until
  });
  if (on('welcome') && settings.welcomeEnabled && !settings.welcomeChannelId && !settings.autoRoleId) attention.push({ level: 'info', icon: 'welcome', text: 'Приветствие включено, но канал не выбран', href: `${g}/welcome` });
  // modules an admin can switch on (not a part of another one, not a system section)
  const offCount = mods ? mods.list.filter((m) => !m.partOf && !m.system && m.switchable && !m.on).length : 0;
  if (offCount) attention.push({ level: 'info', icon: 'modules', text: `Выключено модулей: ${offCount}`, href: `${g}/features` });
  const healthFixPlan = (healthReport?.items || []).filter((item) => item.fix).map((item) => {
    const channel = item.channelName || item.fix.channelId;
    item.fixPreview = require('../../../bot/modules/health').fixDescription(item).replace(/<#\d+>/g, '#' + channel);
    return item.fixPreview;
  });
  res.render('dashboard/overview', {
    setupProfiles: require('../../../bot/modules/setupWizard').PROFILES,
    health: healthReport, healthFixPlan,
    healthFixed: req.query.fixed !== undefined ? { ok: Number(req.query.fixed) || 0, fail: Number(req.query.failed) || 0, why: String(req.query.why || '').slice(0, 300) } : null,
    attention, logSuccessAt, canResumeRules,
    giveaways,
    botCommands: botCommandsFor(settings),
    stats,
    selected,
    guild,
    settings,
    topMembers,
    recentLogs,
    users,
    memberCount,
    warningCount,
    customCommandCount,
    alertCount,
    active: 'overview'
  });
});

// «Исправить автоматически»: one problem (key) or every fixable one
router.post('/:guildId/health/fix', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const live = require('../../botBridge').getClient?.()?.guilds?.cache?.get(guildId);
  if (!live) return res.redirect(`/dashboard/${guildId}?fixed=0&failed=1&why=${encodeURIComponent('Бот сейчас не на связи с панелью.')}#health`);
  const settings = await getSettings(guildId);
  const key = String(req.body?.key || '').slice(0, 80);
  const done = await require('../../../bot/modules/health').autofix(live, settings, key ? [key] : null);
  const fail = done.filter((d) => !d.ok);
  res.redirect(`/dashboard/${guildId}?fixed=${done.length - fail.length}&failed=${fail.length}${fail.length ? `&why=${encodeURIComponent(String(fail[0].error).slice(0, 200))}` : ''}#health`);
});

// ---- «Быстрая настройка»: the setup wizard (bot/modules/setupWizard.js) — owners and administrators only ----
const wizard = () => require('../../../bot/modules/setupWizard');
const liveGuild = (guildId) => require('../../botBridge').getClient?.()?.guilds?.cache?.get(guildId) || null;

router.get('/:guildId/setup', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const live = liveGuild(guildId);
  const profile = wizard().PROFILES[req.query.profile] ? String(req.query.profile) : (settings.setupProfile && wizard().PROFILES[settings.setupProfile] ? settings.setupProfile : 'gaming');
  const createChannels = req.query.channels !== '0' && Boolean(live);
  const items = require('../../../i18n').runWith({ lang: req.lang === 'en' ? 'en' : 'ru' }, () => wizard().plan(live || { id: guildId }, settings, profile, { createChannels })); // the ladder's terms in the viewer's language
  const unreachable = live ? require('../../../bot/modules/health').unreachableStaff(live) : null; // roles the bot cannot punish (S6)
  res.render('dashboard/setup', { guild, settings, PROFILES: wizard().PROFILES, profile, items, createChannels, unreachable, botHere: Boolean(live), canApply: Boolean(req.access?.full),
    result: req.query.done ? { done: Number(req.query.done) || 0, failed: Number(req.query.failed) || 0, why: String(req.query.why || '').slice(0, 200) } : null, active: 'overview' });
});

router.post('/:guildId/setup', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  if (!req.access?.full) return res.redirect(`/dashboard/${guildId}/setup?noperm=1`);
  const profile = String(req.body.profile || '');
  if (!wizard().PROFILES[profile]) return res.redirect(`/dashboard/${guildId}/setup?invalid=1`);
  const live = liveGuild(guildId);
  const settings = await getSettings(guildId);
  // the boxes the admin left ticked; a step not ticked is skipped
  const ticked = new Set([].concat(req.body.step || []).map(String));
  const createChannels = req.body.channels === 'on' && Boolean(live);
  const skip = wizard().plan(live || { id: guildId }, settings, profile, { createChannels }).filter((i) => i.change && !ticked.has(i.key)).map((i) => i.key);
  const r = await wizard().apply(live || { id: guildId }, settings, profile, { createChannels, skip, by: req.user?.id });
  const why = r.failed.length ? `&why=${encodeURIComponent(r.failed[0].text + ': ' + r.failed[0].error)}` : '';
  res.redirect(`/dashboard/${guildId}/setup?profile=${profile}&done=${r.done.length}&failed=${r.failed.length}${why}`);
});

module.exports = router;
