// «Статистика сервера», the analysis on top of what serverStats.js counts:
//  - a period compared with the one before it (only when the earlier period was counted — no made-up zeros);
//  - unusual days: yesterday's joins, leaves, messages and voice time against the median of the 28 days before (robust
//    to one-off spikes: the median and the median absolute deviation). Needs at least MIN_BASE counted days, so a new
//    server gets no alerts on noise. An unusual day is stored once (GuildStatAlert) and posted to the server log
//    («Сервер» post), if the server uses the log;
//  - messages by hour of the day and by channel (GuildStatHour, kept HOUR_KEEP_DAYS days, collected since bot 3.58.0).
const { Op } = require('sequelize');
const db = () => require('../../db');
const ss = () => require('./serverStats');
const logger = () => require('../utils/logger');

const METRICS = ['joins', 'leaves', 'messages', 'voiceMinutes'];
const BASE_DAYS = 28;
const MIN_BASE = 14; // counted days needed before a day can be called unusual
const K = 3.5; // how many (scaled) deviations from the median make a day unusual
// and at least this far from the median in absolute numbers: 3 joins instead of 1 is «4 deviations», but not news
const MIN_DIFF = { joins: 10, leaves: 10, messages: 100, voiceMinutes: 120 };
const HOUR_KEEP_DAYS = 30;

const counted = (d) => Boolean(d && (d.members || d.messages || d.joins || d.leaves || d.voiceMinutes));
const median = (xs) => { const a = xs.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/** This period against the one before it: { metric: { now, before, change } }; before/change are null when the earlier
 *  period has fewer than half of its days counted (the statistics were not on yet). */
function compare(hist2, days) {
  const before = hist2.slice(0, hist2.length - days); const now = hist2.slice(-days);
  const enough = before.filter(counted).length >= Math.ceil(days / 2);
  const out = {};
  for (const m of METRICS) {
    const a = now.reduce((s, d) => s + (d[m] || 0), 0);
    const b = enough ? before.reduce((s, d) => s + (d[m] || 0), 0) : null;
    out[m] = { now: a, before: b, change: b ? Math.round(((a - b) / b) * 100) : null };
  }
  return out;
}

/** Is the day `day` (an entry of the history) unusual against `base` (the days before it)? A list of { metric, value, median, direction }. */
function unusual(day, base) {
  const days = base.filter(counted);
  if (!counted(day) || days.length < MIN_BASE) return [];
  const out = [];
  for (const m of METRICS) {
    const xs = days.map((d) => d[m] || 0);
    const med = median(xs);
    const mad = median(xs.map((x) => Math.abs(x - med))) * 1.4826; // scaled to a standard deviation for normal data
    const v = day[m] || 0; const diff = v - med;
    if (Math.abs(diff) < MIN_DIFF[m]) continue;
    if (Math.abs(diff) > K * Math.max(mad, 1)) out.push({ metric: m, value: v, median: med, direction: diff > 0 ? 'up' : 'down' });
  }
  return out;
}

/** Yesterday of a server checked against the 28 days before it. */
async function checkYesterday(guildId) {
  const hist = await ss().history(guildId, BASE_DAYS + 2); // … the base, yesterday, today
  const base = hist.slice(0, hist.length - 2);
  return { day: hist[hist.length - 2].day, base: base.filter(counted).length, found: unusual(hist[hist.length - 2], base) };
}

const NAMES = { joins: 'Пришли', leaves: 'Ушли', messages: 'Сообщения', voiceMinutes: 'Минут в голосе' };

/** Checks yesterday; a new unusual number is stored and posted to the server log. Returns the new alerts. */
async function checkAndAlert(guild) {
  const { GuildStatAlert } = db();
  const { day, found } = await checkYesterday(guild.id);
  const fresh = [];
  for (const a of found) {
    const [, created] = await GuildStatAlert.findOrCreate({ where: { guildId: guild.id, day, metric: a.metric }, defaults: { guildId: guild.id, day, metric: a.metric, value: Math.round(a.value), median: a.median, direction: a.direction } });
    if (created) fresh.push(a);
  }
  if (fresh.length) {
    const { EmbedBuilder } = require('discord.js');
    const lines = fresh.map((a) => `${a.direction === 'up' ? '📈' : '📉'} **${NAMES[a.metric]}**: ${ss().fmtNum(a.value)} — обычно около ${ss().fmtNum(Math.round(a.median))}`);
    const embed = new EmbedBuilder().setColor(0xe3a857).setTitle(`Необычный день: ${day}`)
      .setDescription(lines.join('\n') + '\n\nСравнение с медианой 28 дней до этого. Подробности — в панели, «Статистика сервера».');
    await require('./serverLog').sendLog(guild.id, 'server', embed).catch(() => {});
  }
  return fresh;
}

/** The alerts of the last `days` days, newest first. */
async function alerts(guildId, days = 30) {
  const since = ss().dayKey(new Date(Date.now() - days * 86400000), guildId);
  return db().GuildStatAlert.findAll({ where: { guildId, day: { [Op.gte]: since } }, order: [['day', 'DESC'], ['metric', 'ASC']], limit: 100, raw: true });
}

/** Messages by hour of the day (24 numbers) and by channel, for the last `days` days (at most HOUR_KEEP_DAYS); `since` —
 *  the first day with any data (null: nothing collected yet). */
async function byHourAndChannel(guildId, days = 30) {
  const { GuildStatHour, sequelize } = db();
  const from = ss().dayKey(new Date(Date.now() - (Math.min(days, HOUR_KEEP_DAYS) - 1) * 86400000), guildId);
  const where = { guildId, day: { [Op.gte]: from } };
  const [hours, channels, first] = await Promise.all([
    GuildStatHour.findAll({ where, attributes: ['hour', [sequelize.fn('SUM', sequelize.col('messages')), 'n']], group: ['hour'], raw: true }),
    GuildStatHour.findAll({ where, attributes: ['channelId', [sequelize.fn('SUM', sequelize.col('messages')), 'n']], group: ['channelId'], order: [[sequelize.literal('n'), 'DESC']], limit: 10, raw: true }),
    GuildStatHour.min('day', { where: { guildId } })
  ]);
  const byHour = Array.from({ length: 24 }, (_, h) => Number(hours.find((r) => Number(r.hour) === h)?.n || 0));
  const total = byHour.reduce((s, n) => s + n, 0);
  return { byHour, total, channels: channels.map((r) => ({ channelId: r.channelId, messages: Number(r.n) })), since: first || null, days: Math.min(days, HOUR_KEEP_DAYS) };
}

/** Hours older than HOUR_KEEP_DAYS go. */
async function prune(now = Date.now()) {
  const cut = new Date(now - (HOUR_KEEP_DAYS + 1) * 86400000).toISOString().slice(0, 10);
  const n = await db().GuildStatHour.destroy({ where: { day: { [Op.lt]: cut } } });
  await db().GuildStatAlert.destroy({ where: { createdAt: { [Op.lt]: new Date(now - 180 * 86400000) } } });
  await require('./statDepth').prune(now); // arrivals after 180 days, channel days after 90
  return n;
}

let timer = null;
const checkedDay = new Map(); // guildId -> the day checked (the database row keeps a restart from posting twice)
function start(client) {
  if (timer) return;
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  const run = oneAtATime(async () => {
    for (const guild of client.guilds.cache.values()) {
      const today = ss().dayKey(new Date(), guild.id);
      if (checkedDay.get(guild.id) === today) continue;
      if (!(await ss().counting(guild.id))) continue;
      checkedDay.set(guild.id, today);
      await checkAndAlert(guild).catch((err) => logger().warn(`Stat insights ${guild.id}: ${err.message}`));
    }
    await prune();
  }, (err) => logger().warn(`Stat insights: ${err.message}`));
  timer = setInterval(run, 60 * 60 * 1000); timer.unref?.();
  setTimeout(run, 5 * 60 * 1000).unref?.();
  registerStopHook('statInsights', () => { clearInterval(timer); timer = null; });
}

module.exports = { METRICS, MIN_BASE, HOUR_KEEP_DAYS, compare, unusual, checkYesterday, checkAndAlert, alerts, byHourAndChannel, prune, start, median };
