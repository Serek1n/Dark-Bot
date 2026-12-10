// Custom commands v2: «Триггер → Условия → Действия».
//   Triggers:   command (!word after the server's prefix), keyword (a phrase anywhere in a message), join (a member came),
//               role (a member got a role).
//   Conditions: has any of the roles, has none of the roles, in one of the channels, has at least N coins.
//   Actions:    the answer (text and embed from the message editor), give / take a role, XP and coins, a private thread.
// Each rule has its own cooldown per member. The list of a server is kept in memory and reloaded when it changes (the panel
// runs in this same process, so its saves clear the cache at once).
const { CustomCommand } = require('../../db');
const logger = require('../utils/logger');

const TTL_MS = 60_000; // a safety net, in case the panel is run as a separate process
const KINDS = ['command', 'keyword', 'join', 'role'];
const cache = new Map(); // guildId -> { rules, expires }
const lastRun = new Map(); // `${rule}:${user}` -> time
const givenByRule = new Map(); // `${guild}:${user}:${role}` -> time: a role a rule gave does not start role rules again

['afterSave', 'afterUpsert', 'afterDestroy', 'afterBulkCreate', 'afterBulkUpdate', 'afterBulkDestroy'].forEach((hook) => CustomCommand.addHook(hook, () => cache.clear()));

const SNOW = /^\d{15,25}$/;
const parse = (s) => { try { const o = typeof s === 'string' ? JSON.parse(s || '{}') : s; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const ids = (v, max = 25) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map(String).filter((x) => SNOW.test(x)))].slice(0, max);
const int = (v, min, max, def) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : def; };

function conditionsOf(raw) {
  const c = parse(raw);
  return { roles: ids(c.roles), notRoles: ids(c.notRoles), channels: ids(c.channels, 50), minBalance: int(c.minBalance, 0, 1e12, 0) };
}
function actionsOf(raw, kind) {
  const a = parse(raw);
  return {
    reply: a.reply === undefined ? true : a.reply === true,
    channelId: SNOW.test(String(a.channelId || '')) ? String(a.channelId) : null, // join / role: where the answer goes (none — a DM)
    giveRole: SNOW.test(String(a.giveRole || '')) ? String(a.giveRole) : null,
    takeRole: SNOW.test(String(a.takeRole || '')) ? String(a.takeRole) : null,
    xp: int(a.xp, 0, 100000, 0),
    coins: int(a.coins, 0, 10000000, 0),
    thread: kind !== 'join' && kind !== 'role' && a.thread === true,
    threadName: String(a.threadName || '').slice(0, 80)
  };
}

/** The key shown to people: the word, the phrase or the role (the stored trigger of join/role rules carries a suffix). */
function keyOf(row) {
  const t = String(row.trigger || '');
  if (row.kind === 'keyword') return t.replace(/^kw:/, '');
  if (row.kind === 'role') return t.split(':')[1] || '';
  if (row.kind === 'join') return '';
  return t;
}
/** The stored trigger of a rule: unique per server. */
function storedTrigger(kind, key, suffix = Date.now().toString(36)) {
  if (kind === 'keyword') return 'kw:' + String(key).toLowerCase().slice(0, 60);
  if (kind === 'role') return `role:${key}:${suffix}`;
  if (kind === 'join') return 'join:' + suffix;
  return String(key).toLowerCase().slice(0, 32);
}

function normalize(row) {
  const kind = KINDS.includes(row.kind) ? row.kind : 'command';
  return {
    id: row.id, kind, trigger: row.trigger, key: keyOf({ ...row, kind }),
    response: row.response || '', embed: row.embed || null,
    conditions: conditionsOf(row.conditionsJson), actions: actionsOf(row.actionsJson, kind),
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
    let fill = (t) => t;
    if (uses.full) {
      const { render, buildContext } = require('../utils/replacers');
      const level = uses.level ? await require('./leveling').levelContext(guild.id, user.id).catch(() => null) : null;
      const c = buildContext({ member: member || { id: user.id, user }, guild, message, level });
      fill = (t) => render(t, c);
    }
    const images = { avatar: user?.displayAvatarURL?.({ extension: 'png', size: 256 }), icon: guild.iconURL?.({ extension: 'png', size: 256 }) };
    const built = buildMessage({ text: rule.response, embed: rule.embed, fill, images });
    if (built.content || built.embeds.length) {
      // users may be mentioned, roles and @everyone never: anyone can start a rule, and a rule with a role in it would let them ping it
      const payload = { ...built, allowedMentions: { parse: ['users'] } };
      let target = a.channelId ? guild.channels.cache.get(a.channelId) : message?.channel || ctx.channel;
      if (!target && (rule.kind === 'join' || rule.kind === 'role')) target = user;
      if (target?.send) await target.send(payload).then(() => done.push('reply')).catch((err) => fail('reply', 'send', err));
      else fail('reply', 'nochannel');
    }
  }
  if (member && (a.giveRole || a.takeRole)) {
    const { canSelfGive } = require('../utils/safeRole');
    if (a.giveRole && !member.roles.cache.has(a.giveRole)) {
      const role = guild.roles.cache.get(a.giveRole);
      if (!role) fail('giveRole', 'norole');
      else if (!canSelfGive(role, guild)) fail('giveRole', 'unsafe');
      else {
        givenByRule.set(`${guild.id}:${member.id}:${role.id}`, Date.now() + 10_000);
        await member.roles.add(role, `Своя команда: ${rule.key || rule.kind}`).then(() => done.push('giveRole')).catch((err) => { logger.warn(`Custom command role failed: ${err.message}`); fail('giveRole', 'discord', err); });
      }
    }
    if (a.takeRole && member.roles.cache.has(a.takeRole)) {
      await member.roles.remove(a.takeRole, `Своя команда: ${rule.key || rule.kind}`).then(() => done.push('takeRole')).catch((err) => fail('takeRole', 'discord', err));
    }
  }
  if (user && (a.xp > 0 || a.coins > 0)) {
    try {
      if (a.xp > 0) await require('./leveling').grantBonusXp(guild.id, user.id, a.xp, settings);
      if (a.coins > 0) await require('./econ/ledger').give(guild.id, user.id, 'balance', a.coins, 'command', { note: rule.key || rule.kind });
      done.push('reward');
    } catch (err) { logger.warn(`Custom command reward failed: ${err.message}`); fail('reward', 'error', err); }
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

async function tryRule(rule, ctx) {
  if (!rule.enabled) return null;
  const user = ctx.user || ctx.member?.user || ctx.message?.author;
  const channelId = ctx.message?.channelId || null;
  const history = require('./automationRuns');
  const why = await conditionFails(rule, { member: ctx.member, channelId, parentId: ctx.message?.channel?.parentId, guildId: ctx.guild.id, userId: user.id });
  if (why) { history.record({ guildId: ctx.guild.id, rule, userId: user.id, channelId, outcome: 'skipped', reason: why }); return null; }
  if (onCooldown(rule, user.id)) return null;
  const { done, errors } = await runActionsDetailed(rule, ctx);
  const outcome = !errors.length ? 'ok' : done.length ? 'partial' : 'failed';
  history.record({ guildId: ctx.guild.id, rule, userId: user.id, channelId, outcome, done, errors });
  return done;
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

const _reset = () => { cache.clear(); lastRun.clear(); givenByRule.clear(); };

module.exports = { KINDS, findCustomResponse, findCustomCommand, rulesFor, normalize, conditionsOf, actionsOf, storedTrigger, keyOf, conditionFails, runActions, runActionsDetailed, onMessage, onJoin, onRolesAdded, _reset };
