// Custom commands v2: «Триггер → Условия → Действия».
//   Triggers:   command (!word after the server's prefix), keyword (a phrase anywhere in a message), join (a member came),
//               role (a member got a role), event (something happened in the bot: a ticket, a punishment, an alarm…,
//               from the event bus bot/utils/domainEvents.js).
//   Conditions: has any of the roles, has none of the roles, in one of the channels, has at least N coins.
//   Actions:    the answer (text and embed from the message editor), give / take a role, XP and coins, a private thread.
//   Otherwise:  what to do when the conditions do not hold (an answer, give / take a role) — instead of staying silent.
//   Delay:      the actions run N minutes later; the wait is kept in the database (automation_jobs) and survives a restart.
// Each rule has its own cooldown per member; a server runs at most RATE_PER_MIN rules a minute (a flood or a loop of
// bots cannot make the bot spam). Rules do not start each other: a role a rule gave does not start «role» rules (givenByRule),
// and the bot's own messages are not read — so there are no chains and no loops. The list of a server is kept in memory and reloaded when it changes (the panel
// runs in this same process, so its saves clear the cache at once).
const { Op } = require('sequelize');
const { CustomCommand } = require('../../db');
const logger = require('../utils/logger');

const TTL_MS = 60_000; // a safety net, in case the panel is run as a separate process
const KINDS = ['command', 'keyword', 'join', 'role', 'event'];
// The events a rule can start on: who the member is (userId), where to answer by default, and the {event.*} variables.
const EVENT_TRIGGERS = {
  'ticket.opened': { title: 'Открыто обращение', member: true, channel: 'channelId', vars: (e) => ({ number: e.number, category: e.category || '' }) },
  'ticket.closed': { title: 'Обращение закрыто', member: true, vars: (e) => ({ number: e.number, reason: e.reason || '' }) },
  'ticket.late': { title: 'Обращение ждёт ответа дольше срока', member: true, channel: 'channelId', vars: (e) => ({ number: e.number, minutes: e.minutes }) },
  'modcase.created': { title: 'Новое наказание', member: true, vars: (e) => ({ case: e.caseNumber, action: e.action, minutes: e.duration ? Math.round(Number(e.duration) / 60000) : 0 }) },
  'voice.ended': { title: 'Участник вышел из голосового', member: true, vars: (e) => ({ minutes: Math.round(Number(e.seconds || 0) / 60) }) },
  'lfg.promoted': { title: 'Участник перешёл из резерва в группу', member: true, vars: (e) => ({ title: e.title || '', slot: e.slot || '' }) },
  'lfg.started': { title: 'Группа собрана', member: false, vars: (e) => ({ title: e.title || '', count: e.count || 0 }) },
  'queue.called': { title: 'Участника вызвали из очереди', member: true, vars: (e) => ({ queue: e.name || '', minutes: Math.round(Number(e.waitSeconds || 0) / 60) }) },
  'tournament.finished': { title: 'Турнир окончен (участник — капитан победителей)', member: true, vars: (e) => ({ title: e.name || '', winner: e.winner || '' }) },
  'onboarding.passed': { title: 'Участник прошёл тур новичка без ошибок', member: true, vars: () => ({}) },
  'meet.chosen': { title: 'Выбрано время встречи (участник — кто выбрал)', member: true, vars: (e) => ({ title: e.title || '', count: e.count || 0 }) },
  'auction.won': { title: 'Участник выиграл аукцион (участник — победитель)', member: true, vars: (e) => ({ title: e.title || '', price: e.price || 0 }) },
  'bounty.done': { title: 'Задача на бирже принята (участник — исполнитель)', member: true, vars: (e) => ({ title: e.title || '', reward: e.reward || 0 }) },
  'kudos.given': { title: 'Участнику сказали спасибо за полезное сообщение (участник — кого благодарят)', member: true, vars: (e) => ({ kind: e.category || '' }) },
  'board.moved': { title: 'Карточка задачи сменила этап (участник — кто сменил)', member: true, vars: (e) => ({ title: e.title || '', stage: e.to || '' }) },
  'raid.triggered': { title: 'Сработал анти-рейд', member: false, vars: (e) => ({ reason: e.reason || '' }) },
  'lockdown.started': { title: 'Включён тревожный режим', member: false, vars: (e) => ({ changed: e.changed || 0 }) },
  'lockdown.lifted': { title: 'Тревожный режим снят', member: false, vars: (e) => ({ restored: e.restored || 0 }) },
  'nuke.detected': { title: 'Сработала защита от сноса сервера', member: true, vars: (e) => ({ count: e.count }) }
};
const MAX_DELAY_MIN = 7 * 24 * 60; // a week
const MAX_JOBS = 1000; // waiting delayed runs per server
const RATE_PER_MIN = 60; // rule runs per server per minute
const rate = new Map(); // guildId -> { n, reset }
const cache = new Map(); // guildId -> { rules, expires }
const lastRun = new Map(); // `${rule}:${user}` -> time
const givenByRule = new Map(); // `${guild}:${user}:${role}` -> time: a role a rule gave does not start role rules again

require('../utils/cacheHooks').dropOnChange(CustomCommand, ['afterSave', 'afterUpsert', 'afterDestroy', 'afterBulkCreate', 'afterBulkUpdate', 'afterBulkDestroy'], cache);

const SNOW = /^\d{15,25}$/;
const parse = (s) => { try { const o = typeof s === 'string' ? JSON.parse(s || '{}') : s; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const ids = (v, max = 25) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map(String).filter((x) => SNOW.test(x)))].slice(0, max);
const int = (v, min, max, def) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : def; };

function conditionsOf(raw, kind = 'command') {
  const c = parse(raw);
  const channelRule = kind === 'command' || kind === 'keyword';
  return { roles: ids(c.roles), notRoles: ids(c.notRoles), channels: channelRule ? ids(c.channels, 50) : [], minBalance: int(c.minBalance, 0, 1e12, 0) };
}
function elseOf(raw) {
  const e = parse(raw);
  const out = {
    response: String(e.response || '').trim().slice(0, 2000),
    giveRole: SNOW.test(String(e.giveRole || '')) ? String(e.giveRole) : null,
    takeRole: SNOW.test(String(e.takeRole || '')) ? String(e.takeRole) : null
  };
  out.reply = Boolean(out.response);
  return out.reply || out.giveRole || out.takeRole ? out : null;
}
function actionsOf(raw, kind) {
  const a = parse(raw);
  const delayMin = int(a.delayMin, 0, MAX_DELAY_MIN, 0);
  return {
    reply: a.reply === undefined ? true : a.reply === true,
    channelId: SNOW.test(String(a.channelId || '')) ? String(a.channelId) : null, // join / role: where the answer goes (none — a DM)
    giveRole: SNOW.test(String(a.giveRole || '')) ? String(a.giveRole) : null,
    takeRole: SNOW.test(String(a.takeRole || '')) ? String(a.takeRole) : null,
    xp: int(a.xp, 0, 100000, 0),
    coins: int(a.coins, 0, 10000000, 0),
    thread: kind !== 'join' && kind !== 'role' && kind !== 'event' && a.thread === true && !delayMin, // a thread needs the message: not after a delay
    threadName: String(a.threadName || '').slice(0, 80),
    delayMin,
    else: elseOf(a.else)
  };
}

/** The key shown to people: the word, the phrase or the role (the stored trigger of join/role rules carries a suffix). */
function keyOf(row) {
  const t = String(row.trigger || '');
  if (row.kind === 'keyword') return t.replace(/^kw:/, '');
  if (row.kind === 'role' || row.kind === 'event') return t.split(':')[1] || '';
  if (row.kind === 'join') return '';
  return t;
}
/** The stored trigger of a rule: unique per server. */
function storedTrigger(kind, key, suffix = Date.now().toString(36)) {
  if (kind === 'keyword') return 'kw:' + String(key).toLowerCase().slice(0, 60);
  if (kind === 'role') return `role:${key}:${suffix}`;
  if (kind === 'join') return 'join:' + suffix;
  if (kind === 'event') return `ev:${key}:${suffix}`;
  return String(key).toLowerCase().slice(0, 32);
}

function roleActions(actions) {
  return [actions.giveRole, actions.takeRole, actions.else?.giveRole, actions.else?.takeRole].filter(Boolean);
}

function normalize(row) {
  const kind = KINDS.includes(row.kind) ? row.kind : 'command';
  return {
    id: row.id, updatedBy: row.updatedBy, kind, trigger: row.trigger, key: keyOf({ ...row, kind }),
    response: row.response || '', embed: row.embed || null,
    conditions: conditionsOf(row.conditionsJson, kind), actions: actionsOf(row.actionsJson, kind),
    cooldownSec: int(row.cooldownSec, 0, 86400, 3), enabled: row.enabled === undefined || row.enabled === null ? true : Boolean(Number(row.enabled) || row.enabled === true)
  };
}

async function rulesFor(guildId) {
  const hit = cache.get(guildId);
  if (hit && hit.expires > Date.now()) return hit.rules;
  const rows = await CustomCommand.findAll({ where: { guildId }, raw: true });
  const rules = rows.map(normalize);
  if (cache.size > 2000) cache.clear();
  cache.set(guildId, { rules, expires: Date.now() + TTL_MS });
  return rules;
}

/** The answer of the custom command `trigger` on this server, or null. */
async function findCustomResponse(guildId, trigger) {
  return (await findCustomCommand(guildId, trigger))?.response ?? null;
}
/** The whole command (text and embed) or null. */
async function findCustomCommand(guildId, trigger) {
  return (await rulesFor(guildId)).find((r) => r.kind === 'command' && r.enabled && r.key === String(trigger).toLowerCase()) || null;
}

/** Why the rule does not run for this member here (a short text), or null when it does. */
async function conditionFails(rule, { member, channelId, parentId, guildId, userId }) {
  const c = rule.conditions;
  const has = (id) => Boolean(member?.roles?.cache?.has?.(id));
  if (c.roles.length && !c.roles.some(has)) return 'roles';
  if (c.notRoles.length && c.notRoles.some(has)) return 'notRoles';
  if (c.channels.length && channelId && !c.channels.includes(channelId) && !(parentId && c.channels.includes(parentId))) return 'channel';
  if (c.minBalance > 0) {
    const { MemberProfile } = require('../../db');
    const p = await MemberProfile.findOne({ where: { guildId, userId }, attributes: ['balance'], raw: true });
    if (Number(p?.balance || 0) < c.minBalance) return 'balance';
  }
  return null;
}

function onCooldown(rule, userId, now = Date.now()) {
  const key = `${rule.id}:${userId}`;
  if (lastRun.get(key) > now) return true;
  if (lastRun.size > 20000) lastRun.clear();
  lastRun.set(key, now + Math.max(1, rule.cooldownSec) * 1000);
  return false;
}

/** Runs the actions of one rule. ctx: { guild, member, user, message?, channel?, settings }. Returns what was done. */
async function runActions(rule, ctx) {
  return (await runActionsDetailed(rule, ctx)).done;
}

/** The same, with what failed and why: { done: [action], errors: [{ action, code, detail }] } (for the run history). */
async function runActionsDetailed(rule, ctx) {
  const { guild, member, message, settings } = ctx;
  const user = ctx.user || member?.user || message?.author;
  const a = rule.actions;
  const done = [];
  const errors = [];
  const fail = (action, code, err) => errors.push({ action, code, detail: err ? String(err.message || err) : null });
  // the answer: templates ({ member.* }, { guild.* }, { message.args.0 }, functions) — only worked out when the text has them
  if (a.reply && (rule.response || rule.embed)) {
    const { buildMessage, usesTemplates } = require('../utils/messageBuilder');
    const uses = usesTemplates(rule.response, rule.embed);
    // {event.number} and the like: the fields of the event that started the rule (empty after a delay: they are not kept)
    const ev = ctx.eventVars || {};
    const evFill = (t) => String(t ?? '').replace(/\{event\.(\w+)\}/g, (m, k) => (k in ev ? String(ev[k]) : ''));
    let fill = evFill;
    if (uses.full) {
      const { render, buildContext } = require('../utils/replacers');
      const level = uses.level ? await require('./leveling').levelContext(guild.id, user.id).catch(() => null) : null;
      const c = buildContext({ member: member || { id: user.id, user }, guild, message, level });
      fill = (t) => render(evFill(t), c);
    }
    const images = { avatar: user?.displayAvatarURL?.({ extension: 'png', size: 256 }), icon: guild.iconURL?.({ extension: 'png', size: 256 }) };
    const built = buildMessage({ text: rule.response, embed: rule.embed, fill, images });
    if (built.content || built.embeds.length) {
      // users may be mentioned, roles and @everyone never: anyone can start a rule, and a rule with a role in it would let them ping it
      const payload = { ...built, allowedMentions: { parse: ['users'] } };
      let target = a.channelId ? guild.channels.cache.get(a.channelId) : message?.channel || ctx.channel;
      if (!target && (rule.kind === 'join' || rule.kind === 'role' || (rule.kind === 'event' && member))) target = user;
      if (target?.send) await target.send(payload).then(() => done.push('reply')).catch((err) => fail('reply', 'send', err));
      else fail('reply', 'nochannel');
    }
  }
  if (member && (a.giveRole || a.takeRole)) {
    const { canSelfGive, liveRoleGuard } = require('../utils/safeRole');
    const guard = await liveRoleGuard(guild, rule.updatedBy);
    if (a.giveRole && !member.roles.cache.has(a.giveRole)) {
      const role = guild.roles.cache.get(a.giveRole);
      if (!role) fail('giveRole', 'norole');
      else if (!canSelfGive(role, guild) || guard.check(a.giveRole)) fail('giveRole', 'unsafe');
      else {
        givenByRule.set(`${guild.id}:${member.id}:${role.id}`, Date.now() + 10_000);
        await member.roles.add(role, `Своя команда: ${rule.key || rule.kind}`).then(() => done.push('giveRole')).catch((err) => { logger.warn(`Custom command role failed: ${err.message}`); fail('giveRole', 'discord', err); });
      }
    }
    if (a.takeRole && member.roles.cache.has(a.takeRole)) {
      if (guard.check(a.takeRole)) fail('takeRole', 'unsafe');
      else await member.roles.remove(a.takeRole, `Своя команда: ${rule.key || rule.kind}`).then(() => done.push('takeRole')).catch((err) => fail('takeRole', 'discord', err));
    }
  }
  if (a.xp > 0 || a.coins > 0) {
    if (!user || user.bot || (rule.kind === 'event' && !EVENT_TRIGGERS[rule.key]?.member)) {
      fail('reward', 'no_recipient');
    } else {
      try {
        if (a.xp > 0) await require('./leveling').grantBonusXp(guild.id, user.id, a.xp, settings);
        if (a.coins > 0) await require('./econ/ledger').give(guild.id, user.id, 'balance', a.coins, 'command', { note: rule.key || rule.kind });
        done.push('reward');
      } catch (err) { logger.warn(`Custom command reward failed: ${err.message}`); fail('reward', 'error', err); }
    }
  }
  if (a.thread && message?.channel?.threads?.create) {
    const { ChannelType } = require('discord.js');
    const name = (a.threadName || `${rule.key || 'тема'} · ${member?.displayName || user?.username || ''}`).slice(0, 90);
    try {
      const th = await message.channel.threads.create({ name, type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 1440, reason: `Своя команда: ${rule.key}` });
      await th.members.add(user.id).catch(() => {});
      done.push('thread');
    } catch (err) { logger.warn(`Custom command thread failed: ${err.message}`); fail('thread', 'discord', err); }
  }
  return { done, errors };
}

/** True when the server already ran RATE_PER_MIN rules this minute. */
function overRate(guildId, now = Date.now()) {
  let w = rate.get(guildId);
  if (!w || w.reset <= now) {
    if (rate.size > 5000) for (const [k, v] of rate) if (v.reset <= now) rate.delete(k);
    w = { n: 0, reset: now + 60_000 }; rate.set(guildId, w);
  }
  return ++w.n > RATE_PER_MIN;
}

/** The «otherwise» branch as a rule of its own: a plain answer and roles, no rewards. */
function elseRule(rule) {
  const e = rule.actions.else;
  return { ...rule, response: e.response, embed: null, actions: { reply: e.reply, channelId: rule.actions.channelId, giveRole: e.giveRole, takeRole: e.takeRole, xp: 0, coins: 0, thread: false, threadName: '', delayMin: 0, else: null } };
}

const outcomeOf = ({ done, errors }) => (!errors.length ? 'ok' : done.length ? 'partial' : 'failed');

async function tryRule(rule, ctx) {
  if (!rule.enabled) return null;
  const user = ctx.user || ctx.member?.user || ctx.message?.author;
  const channelId = ctx.message?.channelId || ctx.channel?.id || null;
  const history = require('./automationRuns');
  const base = { guildId: ctx.guild.id, rule, userId: user.id, channelId };
  const why = await conditionFails(rule, { member: ctx.member, channelId, parentId: ctx.message?.channel?.parentId, guildId: ctx.guild.id, userId: user.id });
  if (why && !rule.actions.else) { history.record({ ...base, outcome: 'skipped', reason: why }); return null; }
  if (onCooldown(rule, user.id)) return null;
  if (overRate(ctx.guild.id)) { history.record({ ...base, outcome: 'skipped', reason: 'ratelimit' }); return null; }
  if (why) { // the conditions did not hold: the «otherwise» branch
    const res = await runActionsDetailed(elseRule(rule), ctx);
    history.record({ ...base, outcome: outcomeOf(res), reason: `else:${why}`, ...res });
    return res.done;
  }
  if (rule.actions.delayMin > 0) { // later: the wait is kept in the database
    const { AutomationJob } = require('../../db');
    const guildId = ctx.guild.id;
    const job = await require('../utils/lock').withLock(`automation-jobs:${guildId}`, async () => {
      if ((await AutomationJob.count({ where: { guildId } })) >= MAX_JOBS) return null;
      return AutomationJob.create({ guildId, ruleId: rule.id, userId: user.id, channelId, runAt: new Date(Date.now() + rule.actions.delayMin * 60_000) });
    });
    if (!job) { history.record({ ...base, outcome: 'skipped', reason: 'queuefull' }); return null; }
    require('../utils/scheduler').poke('automationJobs');
    history.record({ ...base, outcome: 'delayed', reason: `delay:${rule.actions.delayMin}` });
    return [];
  }
  const res = await runActionsDetailed(rule, ctx);
  history.record({ ...base, outcome: outcomeOf(res), ...res });
  return res.done;
}

/** A delayed run whose time has come: the rule as it is now, for the member if he is still on the server. */
async function runJob(client, job) {
  const history = require('./automationRuns');
  const guild = client?.guilds?.cache?.get(job.guildId);
  if (!guild) return null;
  const rule = (await rulesFor(job.guildId)).find((r) => r.id === job.ruleId);
  const base = { guildId: job.guildId, rule: rule || { id: job.ruleId }, userId: job.userId, channelId: job.channelId };
  const settings = await require('./leveling').getOrCreateSettings(job.guildId);
  if (!rule || !rule.enabled || !settings?.customCommandsEnabled) { history.record({ ...base, outcome: 'skipped', reason: 'ruleoff' }); return null; }
  const member = await guild.members.fetch(job.userId).catch(() => null);
  if (!member) { history.record({ ...base, outcome: 'failed', reason: 'delay', errors: [{ action: 'all', code: 'nomember' }] }); return null; }
  const channel = job.channelId ? guild.channels.cache.get(job.channelId) || null : null;
  const res = await runActionsDetailed(rule, { guild, member, user: member.user, channel, settings, delayed: true });
  history.record({ ...base, outcome: outcomeOf(res), reason: 'delay', ...res });
  return res.done;
}

/** Runs the delayed jobs that are due. Each is removed before it runs: a restart in between loses it, never pays it twice. */
async function runDueJobs(client, now = new Date()) {
  const { AutomationJob } = require('../../db');
  const due = await AutomationJob.findAll({ where: { runAt: { [Op.lte]: now } }, order: [['runAt', 'ASC']], limit: 50, raw: true });
  let n = 0;
  for (const job of due) {
    if (!(await AutomationJob.destroy({ where: { id: job.id } }))) continue;
    try { await runJob(client, job); n++; } catch (err) { logger.warn(`Delayed custom command failed: ${err.message}`); }
  }
  return n;
}
let jobScheduler = null;
function startJobs(client) {
  if (jobScheduler) jobScheduler.stop();
  const { AutomationJob } = require('../../db');
  subscribe(client); // rules on events of the bus
  jobScheduler = require('../utils/scheduler').createScheduler({ name: 'automationJobs', nextDue: () => AutomationJob.min('runAt'), run: () => runDueJobs(client) }).start();
}

/** A message: the command after the prefix, then the keywords. Returns true when a rule ran. */
async function onMessage(message, settings) {
  if (!settings?.customCommandsEnabled || !message.guild) return false;
  const rules = await rulesFor(message.guild.id);
  if (!rules.length) return false;
  const ctx = { guild: message.guild, member: message.member, message, settings };
  const prefix = settings.prefix || '!';
  const text = String(message.content || '');
  if (text.startsWith(prefix)) {
    const word = text.slice(prefix.length).trim().split(/\s+/)[0]?.toLowerCase();
    const rule = word && rules.find((r) => r.kind === 'command' && r.key === word && r.enabled);
    if (rule) return Boolean(await tryRule(rule, ctx));
  }
  const low = text.toLowerCase();
  let ran = false;
  for (const rule of rules) {
    if (rule.kind !== 'keyword' || !rule.key || rule.key.length < 2 || !low.includes(rule.key)) continue;
    if (await tryRule(rule, ctx)) ran = true;
  }
  return ran;
}

/** A member joined. */
async function onJoin(member, settings) {
  if (!settings?.customCommandsEnabled || member.user?.bot) return 0;
  const rules = (await rulesFor(member.guild.id)).filter((r) => r.kind === 'join');
  let n = 0;
  for (const rule of rules) if (await tryRule(rule, { guild: member.guild, member, user: member.user, settings })) n += 1;
  return n;
}

/** A member got roles (ids). A role given by a rule a moment ago does not start rules again. */
async function onRolesAdded(member, roleIds, settings) {
  if (!settings?.customCommandsEnabled || member.user?.bot || !roleIds.length) return 0;
  const now = Date.now();
  const fresh = roleIds.filter((id) => !(givenByRule.get(`${member.guild.id}:${member.id}:${id}`) > now));
  if (givenByRule.size > 5000) for (const [k, t] of givenByRule) if (t <= now) givenByRule.delete(k);
  if (!fresh.length) return 0;
  const rules = (await rulesFor(member.guild.id)).filter((r) => r.kind === 'role' && fresh.includes(r.key));
  let n = 0;
  for (const rule of rules) if (await tryRule(rule, { guild: member.guild, member, user: member.user, settings })) n += 1;
  return n;
}

/** An event of the bus: the rules on it, at most MAX_DEPTH steps of a chain deep (a rule's actions that cause an event pass the depth on). */
let busClient = null;
async function onEvent(event, client = busClient) {
  const bus = require('../utils/domainEvents');
  const spec = EVENT_TRIGGERS[event?.name];
  const depth = Number(event?.depth) || 0;
  if (!spec || depth >= bus.MAX_DEPTH) return 0;
  const guild = client?.guilds?.cache?.get(event.guildId);
  if (!guild) return 0;
  const rules = (await rulesFor(guild.id)).filter((r) => r.kind === 'event' && r.key === event.name && r.enabled);
  if (!rules.length) return 0;
  const settings = await require('./leveling').getOrCreateSettings(guild.id);
  if (!settings?.customCommandsEnabled) return 0;
  let member = null;
  if (spec.member) {
    member = event.userId ? await guild.members.fetch(event.userId).catch(() => null) : null;
    if (!member || member.user?.bot) return 0; // gone from the server, or a bot
  }
  const user = member?.user || guild.members?.me?.user || client.user;
  if (!user) return 0;
  const channel = spec.channel && event[spec.channel] ? guild.channels.cache.get(event[spec.channel]) || null : null;
  const ctx = { guild, member, user, channel, settings, eventVars: spec.vars(event) };
  let n = 0;
  for (const rule of rules) if (await bus.withDepth(depth + 1, () => tryRule(rule, ctx))) n += 1;
  return n;
}
let subscribed = [];
function subscribe(client) {
  busClient = client;
  if (subscribed.length) return;
  const bus = require('../utils/domainEvents');
  subscribed = Object.keys(EVENT_TRIGGERS).map((name) => bus.on(name, (e) => onEvent(e)));
}

const _reset = () => { subscribed.forEach((off) => off()); subscribed = []; cache.clear(); lastRun.clear(); givenByRule.clear(); rate.clear(); };

module.exports = { roleActions, KINDS, EVENT_TRIGGERS, onEvent, subscribe, MAX_DELAY_MIN, MAX_JOBS, RATE_PER_MIN, elseOf, runJob, runDueJobs, startJobs, findCustomResponse, findCustomCommand, rulesFor, normalize, conditionsOf, actionsOf, storedTrigger, keyOf, conditionFails, runActions, runActionsDetailed, onMessage, onJoin, onRolesAdded, _reset };
