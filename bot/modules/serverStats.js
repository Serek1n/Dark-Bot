// «Статистика сервера»: the numbers of a server by day (members, who came and left, messages, minutes in voice, the most
// people online and in voice at once) and counters in the names of channels («👥 Участники: 1 234»).
//
// Counting: messages, joins and leaves are added up in memory and written to guild_stat_days every 30 s (one
// transaction for all servers); every minute the people sitting in voice are counted from the cache.
// Events of the bot (tickets, punishment cases, raid alarms) come from the event bus (bot/utils/domainEvents.js) and are
// counted the same way (stage 1, step S2, DEC-11). A day counted before that keeps NULL there: «no data», not zero.
// Counters: Discord lets a channel be renamed twice in ten minutes, so a channel is renamed at most once in ten minutes
// and only when its name really changes. A channel that was deleted leaves the list; a channel the bot may not rename
// keeps its place and the panel shows why.
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');

const TZ = process.env.STATS_TZ || 'Europe/Moscow'; // when a server has chosen no zone of its own
const MAX_COUNTERS = 25;
const RENAME_EVERY_MS = 10 * 60 * 1000;
const FLUSH_MS = 30_000; // what was counted in memory goes to the database this often (DEC-11: 10–30 s)
const NAME_MAX = 100;

const db = () => require('../../db');
const depth = () => require('./statDepth'); // cohorts, channels and the staff: counted here, kept there
const isOn = (settings) => require('../utils/features').isEnabled(settings, 'serverStats');
const { fmtNum: numText, fmtDate: dateText, validZone } = require('../../shared/time');

/** The day formatter of a zone, made once per zone: it is asked on every message. */
const DAY_FMTS = new Map();
function dayFmt(zone) {
  let f = DAY_FMTS.get(zone);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }); DAY_FMTS.set(zone, f); }
  return f;
}
/** A day as YYYY-MM-DD in the zone of a server (its id, or a zone name); the default zone when unknown. */
const dayKey = (d = new Date(), guildOrZone = null) => dayFmt(zoneOf(guildOrZone)).format(d);
const HOUR_FMTS = new Map();
/** The hour (0–23) of a moment in the server's zone. */
function hourOf(d = new Date(), guildOrZone = null) {
  const zone = zoneOf(guildOrZone);
  let f = HOUR_FMTS.get(zone);
  if (!f) { f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }); HOUR_FMTS.set(zone, f); }
  return Number(f.format(d)) % 24;
}

// ---- the values a counter can show ----
const VARS = [
  ['members', 'все участники', '👥 Участники: {members}'],
  ['humans', 'люди (без ботов)', '🙂 Люди: {humans}'],
  ['bots', 'боты', '🤖 Боты: {bots}'],
  ['online', 'в сети сейчас', '🟢 В сети: {online}'],
  ['voice', 'в голосовых сейчас', '🎙️ В голосе: {voice}'],
  ['boosts', 'бусты', '🚀 Бусты: {boosts}'],
  ['tier', 'уровень бустов', null],
  ['joins_today', 'пришли сегодня', '📥 Новых сегодня: {joins_today}'],
  ['leaves_today', 'ушли сегодня', '📤 Ушли сегодня: {leaves_today}'],
  ['messages_today', 'сообщений сегодня', '💬 Сообщений сегодня: {messages_today}'],
  ['channels', 'каналов', '#️⃣ Каналы: {channels}'],
  ['roles', 'ролей', '🏷️ Роли: {roles}'],
  ['emojis', 'эмодзи', null],
  ['date', 'сегодняшняя дата', '📅 {date}']
];
const VAR_NAMES = VARS.map((v) => v[0]);

// ---- counting by day (in memory, then written once a minute) ----
const pending = new Map(); // guildId -> { day, joins, leaves, messages, voiceMinutes, voicePeak, onlinePeak, members }
const reading = new Map(); // one pending lookup per server, even on a burst of events
const enabledCache = new Map(); // guildId -> { at, on, zone }
const pendingHours = new Map(); // `${guildId}|${day}|${hour}|${channelId}` -> messages (written with the days, once a minute)
const MAX_PENDING_HOURS = 50000; // a cap for a flood of channels: past it the hour is not split by channel any more

/** The statistics zone of a server: its own from the settings (read by counting()), else the default. */
function zoneOf(guildOrZone) {
  if (!guildOrZone) return TZ;
  const hit = enabledCache.get(guildOrZone);
  if (hit) return hit.zone;
  return validZone(guildOrZone) || TZ;
}

function bucket(guildId) {
  const day = dayKey(new Date(), guildId);
  let b = pending.get(guildId);
  if (!b || b.day !== day) {
    if (b && b.day !== day) { const old = b; db().inTransaction((t) => flushOne(guildId, old, t)).catch(() => {}); } // yesterday's rest goes to its own day
    b = { day, joins: 0, leaves: 0, messages: 0, voiceMinutes: 0, voicePeak: 0, onlinePeak: 0, members: null, ...zeroEvents() };
    pending.set(guildId, b);
  }
  return b;
}

/** Is the module on for this server? The flag and the zone are read at most once a minute. */
async function counting(guildId) {
  const hit = enabledCache.get(guildId);
  if (hit && Date.now() - hit.at < 60_000) return hit.on;
  if (reading.has(guildId)) return reading.get(guildId).promise;
  const request = {};
  reading.set(guildId, request);
  request.promise = readSettings(guildId, hit, request);
  try { return await request.promise; } finally {
    if (reading.get(guildId) === request) reading.delete(guildId);
  }
}
async function readSettings(guildId, hit, request) {
  const s = await db().GuildSettings.findOne({ where: { guildId }, attributes: ['guildId', 'serverStatsEnabled', 'timezone'] }).catch(() => null);
  if (reading.get(guildId) !== request) return counting(guildId);
  const on = s ? s.serverStatsEnabled !== false : true;
  const zone = validZone(s?.timezone) || TZ;
  const was = hit?.zone;
  enabledCache.set(guildId, { at: Date.now(), on, zone });
  if (was && was !== zone) { // the zone was changed: what was counted goes to the day it was counted in
    const b = pending.get(guildId);
    if (b) { pending.delete(guildId); db().inTransaction((t) => flushOne(guildId, b, t)).catch(() => {}); }
  }
  return on;
}
/** Forgets the cached flag and zone of a server (after its settings are saved). */
function forget(guildId) {
  reading.delete(guildId);
  const hit = enabledCache.get(guildId);
  if (hit) hit.at = 0; // read again on the next event; the old zone is kept to notice the change
}

/** Runs fn only when the module counts on this server; no bucket is made for a server that has it off. */
function whenCounting(guildId, fn) {
  const hit = enabledCache.get(guildId);
  if (hit && Date.now() - hit.at < 60_000) { if (hit.on) fn(); return; }
  const p = counting(guildId).then((on) => { if (on) fn(); }).catch(() => {}).finally(() => waiting.delete(p));
  waiting.add(p);
}
const waiting = new Set(); // events whose server's flag is being read: flushAll() waits for them

function onMessage(message) {
  if (!message.guild || message.author?.bot) return;
  whenCounting(message.guild.id, () => {
    const b = bucket(message.guild.id);
    b.messages += 1;
    depth().noteMessage(message, b.day); // channels: people and replies; newcomers' first message
    // by hour and channel (a thread counts for its parent)
    const channelId = (message.channel?.isThread?.() ? message.channel.parentId : message.channelId) || message.channelId;
    if (!channelId) return;
    const key = `${message.guild.id}|${b.day}|${hourOf(new Date(), message.guild.id)}|${pendingHours.size >= MAX_PENDING_HOURS ? 'other' : channelId}`;
    pendingHours.set(key, (pendingHours.get(key) || 0) + 1);
  });
}
function onJoin(member) {
  if (member.user?.bot) return;
  whenCounting(member.guild.id, () => { depth().noteJoin(member); const b = bucket(member.guild.id); b.joins += 1; b.members = member.guild.memberCount; wake(member.guild); });
}
function onLeave(member) {
  if (member.user?.bot) return;
  whenCounting(member.guild.id, () => { depth().noteLeave(member); const b = bucket(member.guild.id); b.leaves += 1; b.members = member.guild.memberCount; wake(member.guild); });
}

// ---- events of the bot, from the event bus ----
const EVENT_COLS = { 'ticket.opened': 'ticketsOpened', 'ticket.closed': 'ticketsClosed', 'modcase.created': 'modCases', 'raid.triggered': 'raidAlarms' };
const COLS = Object.values(EVENT_COLS);
const zeroEvents = () => Object.fromEntries(COLS.map((c) => [c, 0]));
const anyEvents = (b) => COLS.some((c) => b[c] > 0);
function onEvent(e) {
  const col = EVENT_COLS[e.name];
  if (col) whenCounting(e.guildId, () => { bucket(e.guildId)[col] += 1; });
}
let unsubscribe = [];
function subscribe() {
  unsubscribe.forEach((off) => off());
  const bus = require('../utils/domainEvents');
  unsubscribe = Object.keys(EVENT_COLS).map((name) => bus.on(name, onEvent));
}

/** People in voice right now: not bots, not in the AFK channel. */
function inVoice(guild) {
  let n = 0;
  for (const ch of guild.channels?.cache?.values?.() || []) {
    if (!ch.isVoiceBased?.() || ch.id === guild.afkChannelId) continue;
    for (const m of ch.members?.values?.() || []) if (!m.user?.bot) n += 1;
  }
  return n;
}

/** Every minute: the minutes in voice and the peak; the members count. */
function sampleVoice(client) {
  for (const guild of client.guilds.cache.values()) {
    whenCounting(guild.id, () => {
      const n = inVoice(guild);
      const b = bucket(guild.id);
      b.voiceMinutes += n;
      if (n > b.voicePeak) b.voicePeak = n;
      b.members = guild.memberCount;
    });
  }
}

async function flushOne(guildId, b, t = null) {
  const { GuildStatDay } = db();
  const [row] = await GuildStatDay.findOrCreate({ where: { guildId, day: b.day }, defaults: { guildId, day: b.day }, transaction: t });
  const add = { joins: b.joins, leaves: b.leaves, messages: b.messages, voiceMinutes: b.voiceMinutes };
  const set = {};
  // NULL + n is NULL in SQL, so the event counters are set, not incremented (one process writes them, in a transaction);
  // a written day gets 0 instead of NULL — it is counted from now on
  for (const c of COLS) if (row[c] === null || row[c] === undefined || b[c] > 0) set[c] = (row[c] || 0) + (b[c] || 0);
  if (b.members !== null && b.members !== undefined) set.members = b.members;
  if (b.voicePeak > (row.voicePeak || 0)) set.voicePeak = b.voicePeak;
  if (b.onlinePeak > (row.onlinePeak || 0)) set.onlinePeak = b.onlinePeak;
  if (Object.values(add).some((v) => v > 0)) await row.increment(add, { transaction: t });
  if (Object.keys(set).length) await row.update(set, { transaction: t });
}

/** Writes what was counted. The counts are taken out first, so what comes in meanwhile waits for the next minute. */
async function flushAll() {
  if (waiting.size) await Promise.all([...waiting]);
  const items = [];
  for (const [guildId, b] of pending) {
    if (!b.joins && !b.leaves && !b.messages && !b.voiceMinutes && !b.voicePeak && !b.onlinePeak && b.members === null && !anyEvents(b)) continue;
    if (!(await counting(guildId))) { pending.delete(guildId); continue; }
    items.push([guildId, { ...b }]);
    b.joins = 0; b.leaves = 0; b.messages = 0; b.voiceMinutes = 0; for (const c of COLS) b[c] = 0; // peaks stay: they are compared with the saved ones
  }
  const hours = [...pendingHours]; pendingHours.clear();
  if (!items.length && !hours.length && !depth().hasPending()) return;
  let deep = null;
  try {
    await db().inTransaction(async (t) => {
      deep = await depth().flush(t);
      for (const [g, b] of items) await flushOne(g, b, t);
      for (let i = 0; i < hours.length; i += 200) { // one statement per 200 rows: added to what is there
        const part = hours.slice(i, i + 200);
        await db().sequelize.query(
          `INSERT INTO guild_stat_hours (guildId, day, hour, channelId, messages) VALUES ${part.map(() => '(?, ?, ?, ?, ?)').join(', ')}
           ON CONFLICT(guildId, day, hour, channelId) DO UPDATE SET messages = messages + excluded.messages`,
          { replacements: part.flatMap(([k, n]) => { const [g, day, hour, ch] = k.split('|'); return [g, day, Number(hour), ch, n]; }), transaction: t }
        );
      }
    });
    deep?.done();
  } catch (err) {
    deep?.undo();
    // put the counts back: nothing is lost because the database was busy once
    for (const [g, b] of items) { const cur = bucket(g); if (cur.day === b.day) { cur.joins += b.joins; cur.leaves += b.leaves; cur.messages += b.messages; cur.voiceMinutes += b.voiceMinutes; for (const c of COLS) cur[c] += b[c] || 0; } }
    for (const [k, n] of hours) pendingHours.set(k, (pendingHours.get(k) || 0) + n);
    logger.warn(`server stats: ${err.message}`);
  }
}

// ---- reading ----
/** The days of the last `days` days (today included), every day present (zeros where nothing was counted). */
async function history(guildId, days = 30) {
  const { GuildStatDay } = db();
  await counting(guildId); // the server's zone
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(dayKey(new Date(Date.now() - i * 86400000), guildId));
  const rows = await GuildStatDay.findAll({ where: { guildId, day: keys }, raw: true });
  const by = new Map(rows.map((r) => [r.day, r]));
  const live = pending.get(guildId);
  return keys.map((day) => {
    const r = by.get(day) || { day, members: 0, joins: 0, leaves: 0, messages: 0, voiceMinutes: 0, voicePeak: 0, onlinePeak: 0 };
    const out = { day, members: r.members || null, joins: r.joins || 0, leaves: r.leaves || 0, messages: r.messages || 0, voiceMinutes: r.voiceMinutes || 0, voicePeak: r.voicePeak || 0, onlinePeak: r.onlinePeak || 0 };
    for (const c of COLS) out[c] = r[c] ?? null; // null: this day was not counted
    if (live && live.day === day) { // what is still in memory
      out.joins += live.joins; out.leaves += live.leaves; out.messages += live.messages; out.voiceMinutes += live.voiceMinutes;
      out.voicePeak = Math.max(out.voicePeak, live.voicePeak); out.onlinePeak = Math.max(out.onlinePeak, live.onlinePeak);
      if (live.members !== null) out.members = live.members;
      for (const c of COLS) out[c] = (out[c] || 0) + (live[c] || 0); // a bucket in memory: this day is being counted
    }
    return out;
  });
}

// ---- the values right now ----
const bulkFetchAt = new Map(); // guildId -> last full member fetch (for humans / bots)
async function memberSplit(guild) {
  const cache = guild.members.cache;
  if (cache.size < guild.memberCount * 0.98 && guild.memberCount <= 25000) {
    const last = bulkFetchAt.get(guild.id) || 0;
    if (Date.now() - last > 6 * 60 * 60 * 1000) {
      bulkFetchAt.set(guild.id, Date.now());
      await guild.members.fetch({ time: 120000 }).catch((err) => logger.warn(`server stats members ${guild.id}: ${err.message}`));
    }
  }
  const bots = guild.members.cache.filter((m) => m.user?.bot).size;
  const complete = guild.members.cache.size >= guild.memberCount * 0.98;
  return { bots, humans: Math.max(0, guild.memberCount - bots), exact: complete };
}

async function onlineNow(guild) {
  const fresh = await guild.client.guilds.fetch({ guild: guild.id, withCounts: true, force: true }).catch(() => null);
  const n = fresh?.approximatePresenceCount ?? null;
  if (n !== null && (await counting(guild.id))) { const b = bucket(guild.id); if (n > b.onlinePeak) b.onlinePeak = n; }
  return n;
}

const fmtNum = (n) => (n === null || n === undefined ? '—' : numText(Math.trunc(Number(n))).replace(/\u00a0/g, ' '));
/** Today's date for a counter, in the server's zone. */
const fmtDate = (guildId, d = new Date()) => dateText(d, 'dayMonth', zoneOf(guildId));

/** The values the given templates need (only those: «online» asks Discord, «humans» may load the members). */
async function values(guild, templates = null) {
  const need = (k) => !templates || templates.some((t) => t.includes(`{${k}}`));
  const today = need('joins_today') || need('leaves_today') || need('messages_today') ? (await history(guild.id, 1))[0] : null;
  const split = need('humans') || need('bots') ? await memberSplit(guild) : null;
  return {
    members: guild.memberCount,
    humans: split?.humans ?? null,
    bots: split?.bots ?? null,
    online: need('online') ? await onlineNow(guild) : null,
    voice: inVoice(guild),
    boosts: guild.premiumSubscriptionCount || 0,
    tier: guild.premiumTier || 0,
    joins_today: today?.joins ?? 0,
    leaves_today: today?.leaves ?? 0,
    messages_today: today?.messages ?? 0,
    channels: guild.channels.cache.filter((c) => c.type !== ChannelType.GuildCategory).size, // channels hidden from the bot are still channels of the server
    roles: Math.max(0, guild.roles.cache.size - 1),
    emojis: guild.emojis?.cache?.size || 0,
    date: fmtDate(guild.id)
  };
}

/** A counter's name: the template with its {values}; at most 100 characters. */
function renderName(template, v) {
  let out = String(template || '');
  for (const k of VAR_NAMES) out = out.split(`{${k}}`).join(k === 'date' ? v.date : fmtNum(v[k]));
  return out.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) || '—';
}

// ---- the counters' settings ----
function read(settings) {
  let raw = {};
  try { raw = JSON.parse(settings?.serverStats || '{}') || {}; } catch { raw = {}; }
  const counters = (Array.isArray(raw.counters) ? raw.counters : [])
    .filter((c) => c && /^\d{15,25}$/.test(String(c.channelId || '')))
    .slice(0, MAX_COUNTERS)
    .map((c) => ({ channelId: String(c.channelId), template: String(c.template || '').replace(/[\r\n]+/g, ' ').slice(0, NAME_MAX) || '{members}' }));
  return { counters, categoryId: /^\d{15,25}$/.test(String(raw.categoryId || '')) ? String(raw.categoryId) : null };
}
const write = (settings, cfg) => { settings.serverStats = JSON.stringify({ counters: cfg.counters, categoryId: cfg.categoryId || null }); };

// ---- renaming ----
const lastRename = new Map(); // channelId -> time
const problems = new Map(); // channelId -> the reason it was not renamed (for the panel)
const busy = new Set();

/** Renames this server's counters whose names changed (each at most once in ten minutes). `force` ignores the pause once. */
async function refreshGuild(guild, { force = false } = {}) {
  if (!guild || busy.has(guild.id)) return { renamed: 0 };
  busy.add(guild.id);
  let renamed = 0;
  try {
    const settings = await db().GuildSettings.findOne({ where: { guildId: guild.id } });
    if (!settings || !isOn(settings)) return { renamed };
    const cfg = read(settings);
    if (!cfg.counters.length) return { renamed };
    const v = await values(guild, cfg.counters.map((c) => c.template));
    let changed = false;
    for (const c of [...cfg.counters]) {
      let ch = guild.channels.cache.get(c.channelId);
      if (!ch) ch = await guild.channels.fetch(c.channelId).catch((err) => (require('../utils/discordErrors').isGone(err) ? false : null));
      if (ch === false) { cfg.counters = cfg.counters.filter((x) => x !== c); changed = true; problems.delete(c.channelId); continue; } // deleted
      if (!ch) continue; // Discord did not answer: next time
      const name = renderName(c.template, v);
      if (ch.name === name) { problems.delete(c.channelId); continue; }
      const last = lastRename.get(ch.id) || 0;
      if (!force && Date.now() - last < RENAME_EVERY_MS) continue;
      if (force && Date.now() - last < 60_000) continue; // even a forced one: not twice a minute
      const me = guild.members.me;
      if (me && !ch.permissionsFor(me)?.has(PermissionFlagsBits.ManageChannels)) { problems.set(ch.id, 'Нет права «Управлять каналами» в этом канале'); continue; }
      lastRename.set(ch.id, Date.now());
      await ch.setName(name, 'Статистика сервера').then(() => { renamed += 1; problems.delete(ch.id); }).catch((err) => {
        problems.set(ch.id, err.status === 429 ? 'Discord просит подождать: название обновится позже' : `Discord не дал переименовать: ${err.message}`);
      });
    }
    if (changed) { write(settings, cfg); await settings.save().catch(() => {}); }
  } catch (err) {
    logger.warn(`server stats ${guild.id}: ${err.message}`);
  } finally {
    busy.delete(guild.id);
  }
  return { renamed };
}

// A join or a leave changes {members}: the counters are looked at again soon (still at most once in ten minutes).
const soon = new Map();
function wake(guild) {
  if (soon.has(guild.id)) return;
  soon.set(guild.id, setTimeout(() => { soon.delete(guild.id); refreshGuild(guild).catch(() => {}); }, 30_000).unref?.() || true);
}

/**
 * Makes a counter: a voice channel nobody can join (only see), in the chosen category or a new «📊 Статистика» at the top.
 * Returns { ok, channel } or { ok: false, error }.
 */
async function createCounter(guild, settings, template) {
  const cfg = read(settings);
  if (cfg.counters.length >= MAX_COUNTERS) return { ok: false, code: 'max', error: `Не больше ${MAX_COUNTERS} счётчиков на сервер.` };
  const me = guild.members.me;
  if (me && !me.permissions.has(PermissionFlagsBits.ManageChannels)) return { ok: false, code: 'perm', error: 'У бота нет права «Управлять каналами».' };
  let category = cfg.categoryId ? guild.channels.cache.get(cfg.categoryId) : null;
  try {
    if (!category) {
      category = await guild.channels.create({ name: '📊 Статистика', type: ChannelType.GuildCategory, position: 0, reason: 'Статистика сервера' });
      cfg.categoryId = category.id;
    }
    const v = await values(guild, [template]);
    const channel = await guild.channels.create({
      name: renderName(template, v), type: ChannelType.GuildVoice, parent: category.id, reason: 'Статистика сервера: счётчик',
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect], allow: [PermissionFlagsBits.ViewChannel] },
        ...(me ? [{ id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.Connect] }] : [])
      ]
    });
    lastRename.set(channel.id, Date.now());
    cfg.counters.push({ channelId: channel.id, template });
    write(settings, cfg);
    await settings.save();
    return { ok: true, channel };
  } catch (err) {
    if (category && cfg.categoryId === category.id && !read(settings).categoryId) { write(settings, { counters: read(settings).counters, categoryId: category.id }); await settings.save().catch(() => {}); } // the new category is kept for next time
    return { ok: false, code: 'discord', error: `Discord не дал создать канал: ${err.message}` };
  }
}

/** Removes a counter; `deleteChannel` also deletes the channel itself. */
async function removeCounter(guild, settings, channelId, deleteChannel = true) {
  const cfg = read(settings);
  cfg.counters = cfg.counters.filter((c) => c.channelId !== channelId);
  write(settings, cfg);
  await settings.save();
  problems.delete(channelId);
  if (deleteChannel && guild) {
    const ch = guild.channels.cache.get(channelId);
    if (ch) await ch.delete('Статистика сервера: счётчик убран').catch(() => {});
  }
}

/** Only the servers that have counters are looked at (one query, not one per server). */
async function refreshAll(client) {
  const { Op } = require('sequelize');
  const rows = await db().GuildSettings.findAll({ where: { serverStats: { [Op.ne]: null } }, attributes: ['guildId', 'serverStats'], raw: true });
  for (const r of rows) {
    if (!read(r).counters.length) continue;
    const guild = client.guilds.cache.get(r.guildId);
    if (guild) await refreshGuild(guild).catch(() => {});
  }
}

// ---- start ----
let timers = [];
function startServerStats(client) {
  timers.forEach(clearInterval);
  timers = [
    setInterval(() => sampleVoice(client), 60_000),
    setInterval(() => flushAll().catch(() => {}), FLUSH_MS),
    setInterval(() => refreshAll(client).catch(() => {}), RENAME_EVERY_MS + 5_000)
  ];
  timers.forEach((t) => t.unref?.());
  setTimeout(() => refreshAll(client).catch(() => {}), 20_000).unref?.();
  subscribe();
  depth().load().catch(() => {}); // newcomers who have not written yet are watched again
  require('../utils/scheduler').registerStopHook('serverStats', () => stopServerStats());
}
const stopServerStats = () => { timers.forEach(clearInterval); timers = []; unsubscribe.forEach((off) => off()); unsubscribe = []; return flushAll(); };

module.exports = {
  VARS, VAR_NAMES, MAX_COUNTERS, TZ, EVENT_COLS, FLUSH_MS, subscribe, onEvent, dayKey, hourOf, zoneOf, onMessage, onJoin, onLeave, sampleVoice, flushAll, history, values, renderName, inVoice,
  read, write, refreshGuild, refreshAll, createCounter, removeCounter, problems, startServerStats, stopServerStats, forget, counting, onlineNow, memberSplit, fmtNum
};
