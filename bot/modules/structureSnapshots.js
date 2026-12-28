// Снимки структуры сервера: роли, категории, каналы и их права — в SQLite (db/models/GuildStructureSnapshot.js).
// Сообщения, участники и их роли в снимок не входят. Снимок делается из панели («Наказания» → «Настройки») и сам раз в
// сутки, если включено (или включена защита от сноса сервера); одинаковая структура второй раз не хранится.
// Восстановление идёт по шагам, каждый запускается отдельно и показывает, что сделает:
//   1) роли, которых нет; 2) категории; 3) каналы (в свои категории); 4) права ролей и каналов как в снимке.
// Что сделано заново, запоминается (старый ID → новый), поэтому шаги можно повторять и права каналов ссылаются на новые роли.
// Глубина хранения: бесплатно — последние FREE_DEPTH снимков, у владельца с Support Pack — SP_DEPTH.
const crypto = require('crypto');
const { PermissionFlagsBits: P } = require('discord.js');
const logger = require('../utils/logger');
const { put } = require('../utils/bounded');

const FREE_DEPTH = 3;
const SP_DEPTH = 20;
const STEP_LIMIT = 250; // items in one step (Discord allows 250 roles and 500 channels)
const MANUAL_GAP_MS = 60_000; // one snapshot from the panel a minute
const AUTO_EVERY_MS = 24 * 3600_000;
const STEPS = ['roles', 'categories', 'channels', 'perms'];
const KINDS = new Set([0, 2, 4, 5, 13, 15, 16]); // text, voice, category, announcement, stage, forum, media
const TEXTY = new Set([0, 5, 15, 16]);
const VOICY = new Set([2, 13]);

const db = () => require('../../db');
const running = new Map(); // guildId -> { snapId, step, total, done, failed, errors, startedAt, finishedAt }
const pendingMaps = new Map(); // unsaved confirmations after a storage error, retried before creating anything else
const lastManual = new Map(); // guildId -> time

const big = (v) => { try { return BigInt(v || 0); } catch { return 0n; } };
const bits = (p) => String(p?.bitfield ?? p ?? 0);

/** The structure of a server as plain data. */
function capture(guild) {
  const roles = [...guild.roles.cache.values()].map((r) => ({
    id: r.id, name: r.name, color: r.color || 0, hoist: Boolean(r.hoist), mentionable: Boolean(r.mentionable),
    permissions: bits(r.permissions), position: r.position || 0, managed: Boolean(r.managed), everyone: r.id === guild.id
  })).sort((a, b) => b.position - a.position);
  const channels = [...guild.channels.cache.values()].filter((c) => KINDS.has(c.type) && !c.isThread?.()).map((c) => ({
    id: c.id, name: c.name, type: c.type, parentId: c.parentId || null, position: c.rawPosition ?? c.position ?? 0,
    topic: c.topic || null, nsfw: Boolean(c.nsfw), rateLimitPerUser: c.rateLimitPerUser || 0, bitrate: c.bitrate || null, userLimit: c.userLimit || 0,
    overwrites: [...(c.permissionOverwrites?.cache?.values() || [])].map((o) => ({ id: o.id, type: o.type, allow: bits(o.allow), deny: bits(o.deny) })).sort((a, b) => (a.id < b.id ? -1 : 1))
  })).sort((a, b) => (a.type === 4 ? 0 : 1) - (b.type === 4 ? 0 : 1) || a.position - b.position);
  return { roles, channels };
}

const hashOf = (data) => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');

/** How many snapshots this server keeps. */
async function depthOf(guild) {
  const sp = await require('./supportPack').ownerHasSp(guild?.ownerId).catch(() => false);
  return sp ? SP_DEPTH : FREE_DEPTH;
}

async function list(guildId) {
  return db().GuildStructureSnapshot.findAll({ where: { guildId }, order: [['createdAt', 'DESC'], ['id', 'DESC']], attributes: { exclude: ['data'] } });
}

/**
 * Takes a snapshot. The same structure as the latest one is not stored again (the latest gets checkedAt).
 * Returns { snap, same } or { error: 'often' } for the panel's second press within a minute.
 */
async function take(guild, { reason = 'manual', by = null, now = new Date() } = {}) {
  if (reason === 'manual') {
    if (now - (lastManual.get(guild.id) || 0) < MANUAL_GAP_MS) return { error: 'often' };
    lastManual.set(guild.id, +now);
  }
  const { GuildStructureSnapshot } = db();
  const data = capture(guild);
  const hash = hashOf(data);
  const latest = await GuildStructureSnapshot.findOne({ where: { guildId: guild.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']] });
  if (latest && latest.hash === hash) { await latest.update({ checkedAt: now }); return { snap: latest, same: true }; }
  const snap = await GuildStructureSnapshot.create({ guildId: guild.id, reason, by, hash, data: JSON.stringify(data), roleCount: data.roles.length, channelCount: data.channels.length, checkedAt: now, createdAt: now });
  await prune(guild);
  return { snap, same: false };
}

/** Keeps only the newest snapshots the server may have. */
async function prune(guild) {
  const keep = await depthOf(guild);
  const rows = await db().GuildStructureSnapshot.findAll({ where: { guildId: guild.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], attributes: ['id'] });
  const old = rows.slice(keep).map((r) => r.id);
  if (old.length) await db().GuildStructureSnapshot.destroy({ where: { id: old } });
  return old.length;
}

async function get(guildId, id) {
  return db().GuildStructureSnapshot.findOne({ where: { guildId, id: Number(id) || 0 } });
}

const parse = (s, d) => { try { return JSON.parse(s) || d; } catch { return d; } };

/** The id an object of the snapshot has now: the one made by a restore, or its own. Null when it is not on the server. */
function nowId(cache, map, id) {
  if (map[id] && cache.has(map[id])) return map[id];
  return cache.has(id) ? id : null;
}

/** The overwrites of a snapshot channel with today's ids; overwrites of roles that are not on the server are left out. */
function mapOverwrites(guild, map, list) {
  const out = [];
  for (const o of list || []) {
    if (o.type === 0 || o.type === 'role') {
      const id = o.id === guild.id ? guild.id : nowId(guild.roles.cache, map, o.id);
      if (id) out.push({ id, type: 0, allow: o.allow, deny: o.deny });
    } else out.push({ id: o.id, type: 1, allow: o.allow, deny: o.deny });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}

const owKey = (list) => JSON.stringify((list || []).map((o) => [o.id, String(o.allow), String(o.deny)]).sort());

/** What each step would do now. */
function plan(guild, snap, map = parse(snap.restoreMap, {})) {
  const data = parse(snap.data, { roles: [], channels: [] });
  const roles = data.roles.filter((r) => !r.everyone && !r.managed && !nowId(guild.roles.cache, map, r.id));
  const categories = data.channels.filter((c) => c.type === 4 && !nowId(guild.channels.cache, map, c.id));
  const channels = data.channels.filter((c) => c.type !== 4 && !nowId(guild.channels.cache, map, c.id));
  const rolePerms = data.roles.filter((r) => !r.managed).filter((r) => {
    const id = r.everyone ? guild.id : nowId(guild.roles.cache, map, r.id);
    const role = id && guild.roles.cache.get(id);
    return role && bits(role.permissions) !== r.permissions;
  });
  const chanPerms = data.channels.filter((c) => {
    const id = nowId(guild.channels.cache, map, c.id);
    const ch = id && guild.channels.cache.get(id);
    if (!ch) return false;
    const cur = [...(ch.permissionOverwrites?.cache?.values() || [])].map((o) => ({ id: o.id, allow: bits(o.allow), deny: bits(o.deny) }));
    return owKey(cur) !== owKey(mapOverwrites(guild, map, c.overwrites));
  });
  return { roles, categories, channels, perms: { roles: rolePerms, channels: chanPerms }, total: roles.length + categories.length + channels.length + rolePerms.length + chanPerms.length };
}

/** Permission bits the bot may give: all with Administrator, else only its own (Discord refuses the rest). */
function maskFor(guild) {
  const me = guild.members?.me;
  const mine = big(bits(me?.permissions));
  if ((mine & P.Administrator) === P.Administrator) return null;
  return mine;
}
const masked = (mask, v) => (mask === null ? big(v) : big(v) & mask);

function overwritesFor(guild, map, list, mask) {
  return mapOverwrites(guild, map, list).map((o) => ({ id: o.id, type: o.type, allow: masked(mask, o.allow), deny: masked(mask, o.deny) }));
}

async function createChannel(guild, c, map, mask, reason) {
  const opts = { name: c.name, type: c.type, permissionOverwrites: overwritesFor(guild, map, c.overwrites, mask), reason };
  if (c.type !== 4) {
    const parent = c.parentId ? nowId(guild.channels.cache, map, c.parentId) : null;
    if (parent) opts.parent = parent;
  }
  if (TEXTY.has(c.type)) { if (c.topic) opts.topic = c.topic; opts.nsfw = c.nsfw; if (c.rateLimitPerUser) opts.rateLimitPerUser = c.rateLimitPerUser; }
  if (VOICY.has(c.type)) { if (c.bitrate && c.bitrate <= 96000) opts.bitrate = c.bitrate; if (c.userLimit) opts.userLimit = c.userLimit; }
  try { return await guild.channels.create(opts); } catch (err) {
    if (c.type === 5) return guild.channels.create({ ...opts, type: 0 }); // announcements need a community server
    throw err;
  }
}

/** One item of a step. Returns nothing; throws on a Discord error. */
async function doItem(guild, step, item, map, mask, reason) {
  if (step === 'roles') {
    const r = await guild.roles.create({ name: item.name, color: item.color, hoist: item.hoist, mentionable: item.mentionable, permissions: masked(mask, item.permissions), reason });
    map[item.id] = r.id;
  } else if (step === 'categories' || step === 'channels') {
    const ch = await createChannel(guild, item, map, mask, reason);
    map[item.id] = ch.id;
  } else if (item.kind === 'role') {
    const id = item.everyone ? guild.id : nowId(guild.roles.cache, map, item.id);
    const role = guild.roles.cache.get(id);
    if (role.editable === false) throw new Error('role above the bot');
    await role.setPermissions(masked(mask, item.permissions), reason);
  } else {
    const ch = guild.channels.cache.get(nowId(guild.channels.cache, map, item.id));
    await ch.permissionOverwrites.set(overwritesFor(guild, map, item.overwrites, mask), reason);
  }
}

/** The state of the restore on this server: running or the last one (null when none). */
const status = (guildId) => running.get(guildId) || null;

/**
 * Starts one step of a restore in the background. Returns { started, total } or { error: 'busy' | 'empty' | 'step' }.
 * `wait` (tests) returns the promise of the work in `done`.
 */
async function runStep(guild, snap, step, { by = null } = {}) {
  if (!STEPS.includes(step)) return { error: 'step' };
  const cur = running.get(guild.id);
  if (cur && !cur.finishedAt) return { error: 'busy' };
  const key = `${guild.id}:${snap.id}`;
  const map = { ...parse(snap.restoreMap, {}), ...pendingMaps.get(key) };
  const p = plan(guild, snap, map);
  const items = step === 'perms' ? [...p.perms.roles.map((r) => ({ ...r, kind: 'role' })), ...p.perms.channels.map((c) => ({ ...c, kind: 'channel' }))] : p[step];
  if (!items.length && !pendingMaps.has(key)) return { error: 'empty' };
  const todo = items.slice(0, STEP_LIMIT);
  const state = { snapId: snap.id, step, total: todo.length, done: 0, failed: 0, errors: [], startedAt: Date.now(), finishedAt: null };
  running.set(guild.id, state);
  const mask = maskFor(guild);
  const reason = `Восстановление из снимка #${snap.id}${by ? ` (${by})` : ''}`.slice(0, 200);
  async function checkpoint() {
    try {
      await snap.update({ restoreMap: JSON.stringify(map) });
      pendingMaps.delete(key);
      return true;
    } catch (err) {
      put(pendingMaps, key, { ...map }, 500);
      state.failed++;
      state.errors.unshift('Не удалось сохранить карту восстановления. Повторите шаг.');
      logger.warn(`Snapshot ${snap.id}: map not saved: ${err.message}`);
      return false;
    }
  }
  const done = (async () => {
    if (pendingMaps.has(key) && !(await checkpoint())) return;
    for (const item of todo) {
      try { await doItem(guild, step, item, map, mask, reason); } catch (err) {
        state.failed++;
        if (state.errors.length < 10) state.errors.push(`${item.name || item.id}: ${String(err.message || err).slice(0, 120)}`);
        continue;
      }
      if (step !== 'perms' && !(await checkpoint())) break;
      state.done++;
    }
  })().finally(() => {
    state.finishedAt = Date.now();
    logger.info(`Server ${guild.id}: restore step ${step} from snapshot ${snap.id}: ${state.done} done, ${state.failed} failed.`);
  });
  return { started: true, total: todo.length, done };
}

/** The daily snapshot of the servers that want it (the switch, or the server wipe protection on). */
async function autoAll(client, now = new Date()) {
  const { GuildSettings, GuildStructureSnapshot } = db();
  const mc = require('../utils/moduleConfig');
  const ids = [...client.guilds.cache.keys()];
  let taken = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const rows = await GuildSettings.findAll({ where: { guildId: ids.slice(i, i + 200) } });
    for (const s of rows) {
      const cfg = mc.read(s, 'mod');
      if (!cfg.snapAuto && !cfg.antiNuke) continue;
      const guild = client.guilds.cache.get(s.guildId);
      if (!guild) continue;
      const latest = await GuildStructureSnapshot.findOne({ where: { guildId: guild.id }, order: [['createdAt', 'DESC']], attributes: ['createdAt', 'checkedAt'] });
      const seen = latest ? Math.max(+latest.createdAt, +(latest.checkedAt || 0)) : 0;
      if (now - seen < AUTO_EVERY_MS - 3600_000) continue;
      try { const r = await take(guild, { reason: 'auto', now }); if (!r.same) taken++; } catch (err) { logger.warn(`Server ${guild.id}: snapshot not taken: ${err.message}`); }
      await new Promise((r) => setImmediate(r));
    }
  }
  return taken;
}

function startStructureSnapshots(client) {
  const run = () => autoAll(client).catch((err) => logger.error('Structure snapshots error:', err));
  const first = setTimeout(run, 10 * 60_000);
  const every = setInterval(run, 3600_000); // hourly look; each server gets one a day
  first.unref?.(); every.unref?.();
  require('../utils/scheduler').registerStopHook('structureSnapshots', () => { clearTimeout(first); clearInterval(every); });
}

const _reset = () => { running.clear(); pendingMaps.clear(); lastManual.clear(); };

module.exports = { FREE_DEPTH, SP_DEPTH, STEPS, STEP_LIMIT, capture, take, prune, list, get, plan, runStep, status, autoAll, depthOf, startStructureSnapshots, _reset };
