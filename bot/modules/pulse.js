// One compact snapshot per guild. Only diagnostics and counters, never credentials or message bodies.
const records = require('../utils/records');
const { inTransaction, GuildSettings, Report, Ticket, Alert, Giveaway, Poll } = require('../../db');
const { Op } = require('sequelize');
const { randomUUID } = require('node:crypto');
const logger = require('../utils/logger');
const DAY = 86400000;
const active = new Map();

// Compact intervals for a single incident key. Legacy resolved entries only have an end time.
function intervals(old, at) {
  if (!old) return [];
  const history = old.history || [old.fixed ? { end: old.at } : { start: old.at }];
  return history.filter(x => !x.end || x.end > at - 30 * DAY).slice(0, 30);
}

function merge(previous, findings, at) {
  const prior = new Map((previous?.items || []).filter(x => (x.fixed ? x.at : x.last) > at - 30 * DAY).map(x => [x.key, x]));
  const items = [];
  for (const [key, finding] of new Map(findings.map(x => [x.key, x]))) {
    const old = prior.get(key);
    prior.delete(key);
    const changed = !old || old.fixed || old.text !== finding.text || old.event !== finding.event;
    const episodes = {};
    if (finding.category === 'error') {
      const history = intervals(old, at);
      if (!old || old.fixed) history.unshift({ start: at });
      episodes.history = history.slice(0, 30);
    }
    items.push({ ...finding, ...episodes, at: changed ? at : old.at, last: at,
      count: episodes.history ? episodes.history.length : changed ? (old?.count || 0) + 1 : old.count,
      id: changed ? randomUUID() : old.id });
  }
  for (const old of prior.values()) {
    if (old.category !== 'error') continue;
    const history = intervals(old, at);
    if (!old.fixed) history[0] = { ...history[0], end: at };
    items.push({ ...old, history, count: history.length, ...(!old.fixed && { fixed: true, at, id: randomUUID() }) });
  }
  // Resolved incidents must not push still-active issues out of the snapshot.
  const newest = (a,b) => b.at - a.at;
  return items.sort((a,b) => Number(Boolean(a.fixed)) - Number(Boolean(b.fixed)) || newest(a,b))
    .slice(0, 250).sort(newest);
}

async function collect(guild, settings, health) {
  const id = guild.id;
  const published = { guildId: id, ended: false, endsAt: { [Op.gt]: new Date() }, messageId: { [Op.ne]: null } };
  const [report, tickets, reports, giveaways, alerts, deletions, polls, profile] = await Promise.all([
    health || require('./health').inspect(guild, settings),
    Ticket.count({ where: { guildId: id, status: 'open' } }),
    Report.count({ where: { guildId: id, status: 'open' } }),
    Giveaway.findAll({ where: published, attributes: ['id','channelId','requiredRoleId','rewardType','rewardRoleId'], raw: true }),
    settings.alertsEnabled ? Alert.findAll({ where: { guildId: id } }) : [],
    settings.automodEnabled ? require('./automodDelivery').outstanding(id) : [],
    Poll.findAll({ where: { ...published, action: null }, attributes: ['id','channelId','rules'], raw: true }),
    settings.chatAiEnabled ? records.get(id, 'studio') : null
  ]);
  const findings = [];
  const success = {};
  const error = (key, page, text, steps, level = 'bad', event) =>
    findings.push({ key, page, text, steps, level, category: 'error', event });
  require('./pulseChecks').inspect(guild, settings, { profile, giveaways, polls }, error);
  for (const item of report.items) {
    if (item.key === 'perm:server') {
      for (const [moduleKey, perms] of require('./health').GUILD_PERMS) {
        const missing = perms.filter(p => item.perms.includes(p));
        if (!missing.length || !require('../utils/features').isEnabled(settings, moduleKey)) continue;
        const page = require('../../web/modules').BY_KEY.get(moduleKey)?.pages[0] || 'overview';
        error('permission:' + moduleKey, page, 'Не хватает прав: ' + missing.map(p => require('../utils/permissionNames').name(p)).join(', '), item.steps, 'warn');
      }
      continue;
    }
    error('health:' + item.key + ':' + item.href, item.href || 'overview', item.text, item.steps, item.level);
  }
  for (const deletion of deletions) {
    const channel = guild.channels?.cache?.get(deletion.channelId);
    error('automod-delete:' + deletion.channelId, 'automod',
      'Не удалось удалить сообщение.' + ' #' + (channel?.name || deletion.channelId),
      'Проверьте право управления сообщениями и исключения канала.');
  }
  if (settings.logsEnabled && settings.logForumChannelId) {
    if (!settings.logWebhookId || !settings.logWebhookToken) {
      error('log-hook', 'logs', 'Вебхук логов недоступен.', 'Переподключите форум логов.');
    } else {
      const threads = require('../../web/utils/common').parseJson(settings.logThreads, {});
      const logs = Object.values(await require('./serverLog').storedDeliveryStatus(id, settings.logWebhookId, threads));
      success.logs = Math.max(0, ...logs.map(x => x.lastSuccess || 0));
      if (logs.some(x => !x.ok)) error('log-send', 'logs', 'Ошибка доставки логов.', 'Проверьте темы форума и выполните тест доставки.');
    }
  }
  const providers = require('./providers');
  for (const [owner,page] of [['guild','chat-ai'],['moderation','automod'],['imageModeration','automod-image-api']]) {
    const cfg = await records.get(id, 'provider', owner);
    if (!cfg) continue;
    const steps = 'Проверьте ключ, модель и лимит. Запустите проверку подключения.';
    try { providers.savedProvider(cfg, owner); }
    catch { error(owner, page, 'Настройки API недействительны.', steps); continue; }
    const last = providers.lastStatus(id, owner, cfg);
    if (last?.ok) success[page] = last.at;
    else if (last) error(owner, page, 'Последний запрос к ИИ не прошёл.' + (last.status ? ' HTTP ' + last.status : ''), steps);
  }
  if (settings.alertsEnabled) {
    const history = require('./alerts/history');
    const statuses = await history.statuses(id, alerts);
    for (const a of alerts) {
      const state = statuses[a.id];
      const channel = guild.channels.cache.get(a.channelId);
      const prefix = a.platform + ' · ' + a.targetId + ' · #' + (channel?.name || a.channelId) + ' — ';
      const reason = history.channelProblem(channel, guild.members.me) || state?.failure;
      if (reason) error('alert:' + a.id, 'alerts', prefix + reason, 'Проверьте подписку, канал и права бота.');
      if (state?.source) error('alert-source:' + a.id, 'alerts', prefix + state.source,
        'Проверьте адрес и доступность источника. Тест в Discord не проверяет источник.', 'warn');
      if (state?.autoFailure) error('alert-auto:' + a.id, 'alerts', prefix + 'Автоотправка: ' + state.autoFailure,
        'Проверьте права бота. Статус обновится после следующей автоматической отправки.');
      if (state?.manualFailure) error('alert-manual:' + a.id, 'alerts', prefix + 'Ручная отправка: ' + state.manualFailure,
        'Проверьте канал и повторите тест.');
      if (state?.success) success.alerts = Math.max(success.alerts || 0, state.success);
    }
  }
  for (const [page, total, text] of [['tickets-list',tickets,'Открытые обращения'],['moderation-reports',reports,'Новые жалобы'],['giveaways',giveaways.length,'Активные розыгрыши'],['polls',polls.length,'Активные голосования']]) {
    if (total) findings.push({ key: page, page, text, total, event: total, category: 'event', level: 'info' });
  }
  const version = require('../../version.json').panel;
  findings.push({ key: 'release', page: 'changelog', text: 'Обновление Dark-Bot', total: version, event: version, category: 'update', level: 'info' });
  return { findings, success };
}

async function refresh(guild, settings, health, { force = false } = {}) {
  if (guild?.available === false || !guild?.members?.me || !settings) return null;
  const settingsRevision = Number(settings.updatedAt) || 0;
  let pending = active.get(guild.id);
  while (pending) {
    const snapshot = await pending;
    if (snapshot.settingsRevision >= settingsRevision) return snapshot;
    pending = active.get(guild.id);
  }
  const run = (async () => {
    const old = await records.get(guild.id, 'pulse');
    if (!force && old?.settingsRevision === settingsRevision && Date.now() - old.at < 30000) return old;
    const { findings, success } = await collect(guild, settings, health);
    const at = Date.now();
    const snapshot = { at, settingsRevision, success: { ...old?.success, ...success }, items: merge(old, findings, at) };
    await records.set(guild.id, 'pulse', 'config', snapshot, new Date(at + 30 * DAY));
    return snapshot;
  })().finally(() => active.delete(guild.id));
  active.set(guild.id, run);
  return run;
}

function visible(snapshot, prefs, canOpen) {
  const items = (snapshot?.items || []).filter(x => canOpen(x.page) && (x.fixed ? x.at : x.last) > Date.now() - 30 * DAY);
  const flags = new Set(items.filter(x => x.category === 'error' && !x.fixed).map(x => x.page));
  const feed = items.filter(x => x.at > (prefs.clear || 0) && !prefs.muted?.includes(x.category))
    .map(x => ({ ...x, unread: x.at > (prefs.read || 0) && !prefs.seen?.includes(x.id) }));
  const stale = Boolean(snapshot && Date.now() - snapshot.at > 10 * 60000);
  return { items, flags, feed, stale, unread: feed.filter(x => x.unread).length, prefs, at: snapshot?.at,
    success: Object.fromEntries(Object.entries(snapshot?.success || {}).filter(([page]) => canOpen(page))) };
}
async function view(id, user, access, snapshot) {
  const [data, prefs] = await Promise.all([snapshot || records.get(id, 'pulse'), records.get(id, 'pulse_user', user)]);
  const result = visible(data, prefs || {}, page => Boolean(access) && require('../../web/modules').canOpen(access, page));
  // A requested live inspection failed. Even a recent snapshot now needs a warning.
  if (snapshot === null && data) result.stale = true;
  return result;
}
async function update(id, user, action, body, feed) {
  await inTransaction(async t => {
    const prefs = await records.get(id, 'pulse_user', user, t) || {};
    const item = feed.find(x => x.id === body.id);
    if (action === 'read' && item) prefs.seen = [...new Set([item.id, ...(prefs.seen || [])])].slice(0,250);
    if (action === 'all' || action === 'clear') {
      prefs[action === 'all' ? 'read' : 'clear'] = Date.now();
      prefs.seen = [];
    }
    if (action === 'prefs') prefs.muted = ['error','event','update'].filter(k => body[k] !== 'on');
    await records.set(id, 'pulse_user', user, prefs, null, t);
  });
}
async function sweep(client) {
  await records.prune(['pulse','alert_status','alert_delivery']);
  for (const guild of client.guilds.cache.values()) {
    try { await refresh(guild, await GuildSettings.findByPk(guild.id)); }
    catch (err) { logger.warn('Pulse check failed', guild.id, err.name); }
  }
}
function start(client) {
  require('../utils/scheduler').createScheduler({ name: 'pulse', nextDue: () => null, maxWaitMs: 300000, run: () => sweep(client) }).start();
}
module.exports = { merge, visible, refresh, view, update, start };
