// Deeper statistics of a server («Статистика сервера» → «Удержание и каналы», «Работа команды»):
//   - newcomers by week (cohorts): how many came, wrote within a week, are still here after 7 and 30 days;
//   - channels: messages, different people a day and the share of replies — a conversation or a few people alone;
//   - the staff: cases in the punishment journal, first answers in tickets and closed tickets, by person.
// Counting rides on bot/modules/serverStats.js: it calls note*() only while the module counts on the server, and
// flush() with its own write. Nothing is made up for the time before counting started — every view says since when.
const { Op } = require('sequelize');
const db = () => require('../../db');
const ss = () => require('./serverStats');

const DAY = 86400000;
const JOIN_KEEP_DAYS = 180;
const CHANNEL_KEEP_DAYS = 90;
const MAX_KEYS = 20000; // channel-days in memory at once; past it new channels of the day are not split any more
const MAX_AUTHORS = 5000; // different people counted for one channel-day
const AWAIT_DAYS = 30; // a newcomer's first message is watched this long

// ---- counting ----
const channels = new Map(); // `${guildId}|${day}|${channelId}` -> { messages, replies, authors: Set, written: number }
const events = []; // [type, guildId, userId, at] in the order they happened: join | first | leave
const awaiting = new Map(); // guildId -> Map of newcomers who have not written yet: userId -> when they came (ms)
let loaded = false;
let sweptAt = 0;
/** Watches a newcomer's first message for AWAIT_DAYS from when they came. */
function watch(guildId, userId, at = Date.now()) {
  if (!awaiting.has(guildId)) awaiting.set(guildId, new Map());
  awaiting.get(guildId).set(userId, Number(new Date(at)) || Date.now());
}
/** Forgets newcomers watched longer than AWAIT_DAYS (silent ones would stay in memory for ever otherwise). */
function sweep(now = Date.now()) {
  for (const [g, w] of awaiting) {
    for (const [uid, at] of w) if (now - at > AWAIT_DAYS * DAY) w.delete(uid);
    if (!w.size) awaiting.delete(g);
  }
}

function channelOf(message) {
  return (message.channel?.isThread?.() ? message.channel.parentId : message.channelId) || message.channelId || null;
}

/** A message of a person (serverStats checked that the server counts and that the author is not a bot). */
function noteMessage(message, day) {
  const g = message.guild.id; const uid = message.author.id;
  const ch = channelOf(message);
  if (ch) {
    const key = `${g}|${day}|${channels.size >= MAX_KEYS && !channels.has(`${g}|${day}|${ch}`) ? 'other' : ch}`;
    let e = channels.get(key);
    if (!e) { e = { messages: 0, replies: 0, authors: new Set(), written: 0 }; channels.set(key, e); }
    e.messages += 1;
    if (message.reference?.messageId) e.replies += 1;
    if (uid && e.authors.size < MAX_AUTHORS) e.authors.add(uid);
  }
  if (!uid) return;
  const w = awaiting.get(g);
  if (w && w.has(uid)) {
    const fresh = Date.now() - w.get(uid) <= AWAIT_DAYS * DAY; // the same window as after a restart
    w.delete(uid);
    if (fresh) events.push(['first', g, uid, new Date()]);
  }
}
function noteJoin(member) {
  const g = member.guild.id;
  if (!member.id) return;
  events.push(['join', g, member.id, new Date()]);
  watch(g, member.id);
}
function noteLeave(member) {
  if (!member.id) return;
  events.push(['leave', member.guild.id, member.id, new Date()]);
  awaiting.get(member.guild.id)?.delete(member.id);
}

/** After a restart: the newcomers of the last 30 days who have not written yet are watched again. */
async function load() {
  if (loaded) return;
  loaded = true;
  const rows = await db().MemberJoin.findAll({ where: { firstMessageAt: null, leftAt: null, joinedAt: { [Op.gte]: new Date(Date.now() - AWAIT_DAYS * DAY) } }, attributes: ['guildId', 'userId', 'joinedAt'], raw: true }).catch(() => []);
  for (const r of rows) watch(r.guildId, r.userId, r.joinedAt);
}

const hasPending = () => events.length > 0 || [...channels.values()].some((e) => e.messages || e.authors.size !== e.written);

/**
 * Writes what was counted, inside serverStats' transaction. Returns done() to call once the transaction is committed
 * (the counts written leave memory) and undo() for a failed commit (the events wait for the next time). A failure of
 * the write itself puts the events back at once.
 */
async function flush(t = null) {
  if (Date.now() - sweptAt > 3600000) { sweptAt = Date.now(); sweep(); }
  const evs = events.splice(0, events.length);
  const rows = [];
  for (const [key, e] of channels) {
    if (!e.messages && e.authors.size === e.written) continue;
    const [g, day, ch] = key.split('|');
    rows.push([key, g, day, ch, e.messages, e.replies, e.authors.size]);
  }
  try {
    const { MemberJoin, sequelize } = db();
    for (const [type, g, uid, at] of evs) {
      if (type === 'join') await MemberJoin.create({ guildId: g, userId: uid, joinedAt: at }, { transaction: t });
      else if (type === 'first') await MemberJoin.update({ firstMessageAt: at }, { where: { guildId: g, userId: uid, firstMessageAt: null, leftAt: null }, transaction: t });
      else await MemberJoin.update({ leftAt: at }, { where: { guildId: g, userId: uid, leftAt: null }, transaction: t });
    }
    for (let i = 0; i < rows.length; i += 200) {
      const part = rows.slice(i, i + 200);
      await sequelize.query(
        `INSERT INTO guild_channel_days (guildId, day, channelId, messages, replies, authors) VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}
         ON CONFLICT(guildId, day, channelId) DO UPDATE SET messages = messages + excluded.messages, replies = replies + excluded.replies,
         authors = MAX(authors, excluded.authors)`,
        { replacements: part.flatMap((r) => r.slice(1)), transaction: t }
      );
    }
  } catch (err) {
    events.unshift(...evs);
    throw err;
  }
  return {
    done() {
      for (const [key, , , , m, r, a] of rows) { const e = channels.get(key); if (e) { e.messages -= m; e.replies -= r; e.written = a; } }
      // days that are over leave memory once written
      for (const [key, e] of channels) {
        const [g, day] = key.split('|');
        if (!e.messages && day !== ss().dayKey(new Date(), g)) channels.delete(key);
      }
    },
    undo() { events.unshift(...evs); }
  };
}

/** Old rows go: arrivals after 180 days, channel days after 90. */
async function prune(now = Date.now()) {
  const { MemberJoin, GuildChannelDay } = db();
  await MemberJoin.destroy({ where: { joinedAt: { [Op.lt]: new Date(now - JOIN_KEEP_DAYS * DAY) } } });
  await GuildChannelDay.destroy({ where: { day: { [Op.lt]: new Date(now - (CHANNEL_KEEP_DAYS + 1) * DAY).toISOString().slice(0, 10) } } });
}

// ---- reading ----
/** The Monday of the week a day key (YYYY-MM-DD) is in. */
function weekOf(day) {
  const d = new Date(`${day}T00:00:00Z`);
  const wd = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - wd * DAY).toISOString().slice(0, 10);
}

/**
 * Newcomers by the week they came (the server's zone). A share is given only when every member of the week has been on
 * the server long enough to tell (null otherwise) — a week that started 3 days ago has no «after 7 days» yet.
 */
async function cohorts(guildId, weeks = 8, now = Date.now()) {
  await ss().counting(guildId);
  const since = new Date(now - (weeks * 7 + 6) * DAY);
  const rows = await db().MemberJoin.findAll({ where: { guildId, joinedAt: { [Op.gte]: since } }, raw: true });
  const first = await db().MemberJoin.min('joinedAt', { where: { guildId } });
  const by = new Map();
  for (const r of rows) {
    const w = weekOf(ss().dayKey(new Date(r.joinedAt), guildId));
    if (!by.has(w)) by.set(w, []);
    by.get(w).push(r);
  }
  const share = (list, ok) => (list.length ? Math.round((list.filter(ok).length / list.length) * 100) : null);
  const out = [...by.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, weeks).map(([week, list]) => {
    const at = (r) => new Date(r.joinedAt).getTime();
    const oldest = Math.max(...list.map(at)); // the youngest member decides whether the week can be told
    const stayed = (days) => (now - oldest >= days * DAY ? share(list, (r) => !r.leftAt || new Date(r.leftAt).getTime() - at(r) >= days * DAY) : null);
    return {
      week, joined: list.length,
      wrote: now - oldest >= 7 * DAY ? share(list, (r) => r.firstMessageAt && new Date(r.firstMessageAt).getTime() - at(r) <= 7 * DAY) : null,
      wroteSoFar: share(list, (r) => r.firstMessageAt),
      stayed7: stayed(7), stayed30: stayed(30)
    };
  });
  return { since: first ? new Date(first) : null, weeks: out };
}

/**
 * Channels over the last `days` days: messages, people a day on average (over the days the channel had messages),
 * the share of replies and what kind of channel it looks like.
 */
async function channelVitality(guildId, days = 30) {
  await ss().counting(guildId);
  const from = ss().dayKey(new Date(Date.now() - (days - 1) * DAY), guildId);
  const { GuildChannelDay, sequelize } = db();
  const rows = await GuildChannelDay.findAll({
    where: { guildId, day: { [Op.gte]: from } },
    attributes: ['channelId', [sequelize.fn('SUM', sequelize.col('messages')), 'messages'], [sequelize.fn('SUM', sequelize.col('replies')), 'replies'],
      [sequelize.fn('SUM', sequelize.col('authors')), 'authorDays'], [sequelize.fn('COUNT', sequelize.col('day')), 'activeDays']],
    group: ['channelId'], order: [[sequelize.literal('messages'), 'DESC']], limit: 50, raw: true
  });
  const first = await GuildChannelDay.min('day', { where: { guildId } });
  const list = rows.map((r) => {
    const messages = Number(r.messages); const activeDays = Number(r.activeDays);
    const people = activeDays ? Math.round((Number(r.authorDays) / activeDays) * 10) / 10 : 0;
    const replyShare = messages ? Math.round((Number(r.replies) / messages) * 100) : 0;
    return { channelId: r.channelId, messages, activeDays, people, replyShare, kind: kindOf(people, replyShare, messages) };
  });
  return { since: first || null, days, channels: list };
}
/** «talk» — several people answer each other; «solo» — mostly one person a day; «quiet» — too few messages to tell. */
function kindOf(people, replyShare, messages) {
  if (messages < 20) return 'quiet';
  if (people < 1.5) return 'solo';
  if (people >= 3 && replyShare >= 15) return 'talk';
  return 'mixed';
}

/** The staff's work over the last `days` days, by person. botId — the bot's own cases (automoderation) are left out. */
async function staff(guildId, days = 30, botId = null) {
  const { ModLog, Ticket, sequelize } = db();
  const since = new Date(Date.now() - days * DAY);
  const [cases, firsts, closed] = await Promise.all([
    ModLog.findAll({ where: { guildId, createdAt: { [Op.gte]: since }, action: { [Op.ne]: 'automod' }, ...(botId ? { moderatorId: { [Op.ne]: botId } } : {}) },
      attributes: ['moderatorId', 'action', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['moderatorId', 'action'], raw: true }),
    Ticket.findAll({ where: { guildId, firstReplyBy: { [Op.ne]: null }, firstReplyAt: { [Op.gte]: since } }, attributes: ['firstReplyBy', 'firstReplyAt', 'createdAt'], raw: true }),
    Ticket.findAll({ where: { guildId, status: 'closed', closedAt: { [Op.gte]: since }, closedBy: { [Op.ne]: null } }, attributes: ['closedBy', 'rating'], raw: true })
  ]);
  const firstSince = await Ticket.min('firstReplyAt', { where: { guildId, firstReplyBy: { [Op.ne]: null } } });
  const people = new Map();
  const p = (id) => { if (!people.has(id)) people.set(id, { userId: id, cases: 0, byAction: {}, firstReplies: 0, replyMinutes: [], closed: 0, ratings: [] }); return people.get(id); };
  for (const r of cases) { const x = p(r.moderatorId); const n = Number(r.n); x.cases += n; x.byAction[r.action] = (x.byAction[r.action] || 0) + n; }
  for (const t of firsts) { const x = p(t.firstReplyBy); x.firstReplies += 1; x.replyMinutes.push((new Date(t.firstReplyAt) - new Date(t.createdAt)) / 60000); }
  for (const t of closed) { const x = p(t.closedBy); x.closed += 1; if (t.rating) x.ratings.push(t.rating); }
  const median = require('./statInsights').median;
  const list = [...people.values()].map((x) => ({
    userId: x.userId, cases: x.cases, byAction: x.byAction, firstReplies: x.firstReplies, closed: x.closed,
    medianReply: x.replyMinutes.length ? Math.round(median(x.replyMinutes)) : null,
    rating: x.ratings.length ? Math.round((x.ratings.reduce((s, n) => s + n, 0) / x.ratings.length) * 10) / 10 : null, ratings: x.ratings.length
  })).sort((a, b) => (b.cases + b.firstReplies + b.closed) - (a.cases + a.firstReplies + a.closed));
  return { days, firstRepliesSince: firstSince ? new Date(firstSince) : null, people: list };
}

// ---- export ----
function csv(header, rows) {
  const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'; // the mark lets Excel read UTF-8
}

/** The rows of one export: days | channels | cohorts | staff. Only sums and per-staff numbers, never single members. */
async function exportRows(guildId, kind, days = 30, botId = null) {
  if (kind === 'days') {
    const hist = await ss().history(guildId, days);
    const cols = ['day', 'members', 'joins', 'leaves', 'messages', 'voiceMinutes', 'voicePeak', 'ticketsOpened', 'ticketsClosed', 'modCases', 'raidAlarms'];
    return { cols, rows: hist.map((d) => cols.map((c) => d[c] ?? null)) };
  }
  if (kind === 'channels') {
    const v = await channelVitality(guildId, days);
    const cols = ['channelId', 'messages', 'activeDays', 'peoplePerDay', 'replySharePercent', 'kind'];
    return { cols, rows: v.channels.map((c) => [c.channelId, c.messages, c.activeDays, c.people, c.replyShare, c.kind]), since: v.since };
  }
  if (kind === 'cohorts') {
    const c = await cohorts(guildId, Math.max(1, Math.min(26, Math.round(days / 7))));
    const cols = ['week', 'joined', 'wroteWithin7DaysPercent', 'wroteSoFarPercent', 'stayed7DaysPercent', 'stayed30DaysPercent'];
    return { cols, rows: c.weeks.map((w) => [w.week, w.joined, w.wrote, w.wroteSoFar, w.stayed7, w.stayed30]), since: c.since };
  }
  if (kind === 'staff') {
    const s = await staff(guildId, days, botId);
    const cols = ['userId', 'cases', 'firstReplies', 'medianFirstReplyMinutes', 'ticketsClosed', 'averageRating', 'ratings'];
    return { cols, rows: s.people.map((x) => [x.userId, x.cases, x.firstReplies, x.medianReply, x.closed, x.rating, x.ratings]), since: s.firstRepliesSince };
  }
  return null;
}

module.exports = {
  noteMessage, noteJoin, noteLeave, load, flush, hasPending, prune, cohorts, channelVitality, staff, kindOf, weekOf, csv, exportRows,
  JOIN_KEEP_DAYS, CHANNEL_KEEP_DAYS, _state: { channels, events, awaiting }, _watch: watch, _sweep: sweep
};
