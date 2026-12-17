// Quests: a few daily and weekly tasks for every member — write messages, sit in voice, play duels, give gifts — with rewards in
// coins, crystals and XP (paid at once, when the task is done). The tasks of a period are made the first time the member does
// something counted in it, the same for the same member and day (a seeded shuffle), so nothing runs on a timer.
// Periods are UTC days and weeks from Monday.
const { QueryTypes } = require('sequelize');
const { MemberQuest, sequelize } = require('../../db');
const mc = require('../utils/moduleConfig');
const logger = require('../utils/logger');
const features = require('../utils/features');

// kudos — thanks received (bot/modules/kudos.js), tasks — board cards closed as the assignee (bot/modules/forumBoard.js),
// helps — people called from a live queue as the host (bot/modules/helpQueues.js); off by default, the server turns them on
const TYPES = ['messages', 'voice', 'pvp', 'gifts', 'kudos', 'tasks', 'helps'];
const FLAG = { messages: 'tMessages', voice: 'tVoice', pvp: 'tPvp', gifts: 'tGifts', kudos: 'tKudos', tasks: 'tTasks', helps: 'tHelps' };
// targets by difficulty (easy, middle, hard); a week asks for more
const TARGETS = {
  daily: { messages: [30, 50, 80], voice: [20, 40, 60], pvp: [1, 2, 3], gifts: [1, 1, 2], kudos: [1, 1, 2], tasks: [1, 1, 1], helps: [1, 1, 2] },
  weekly: { messages: [200, 350, 500], voice: [120, 240, 360], pvp: [5, 8, 12], gifts: [3, 4, 5], kudos: [3, 5, 7], tasks: [1, 2, 3], helps: [2, 3, 5] }
};
const FACTOR = [1, 1.5, 2]; // the reward grows with the difficulty
const MESSAGE_GAP_MS = 10_000; // a message counts at most once in 10 seconds: a flood does not finish a quest

const lastMessage = new Map(); // `${guild}:${user}` -> time
const made = new Set(); // `${guild}:${user}:${day}:${week}`: the quests of these periods exist

const dayKey = (d = new Date()) => new Date(d).toISOString().slice(0, 10);
function weekKey(d = new Date()) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return dayKey(x);
}
/** When the day and the week end (for «обновятся через»). */
function resetsAt(d = new Date()) {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
  const week = new Date(`${weekKey(d)}T00:00:00Z`); week.setUTCDate(week.getUTCDate() + 7);
  return { day, week };
}

// a small seeded random: the same member, server and period always get the same tasks
function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}

/** The tasks of one period for a member: [{ slot, type, target, rewardCoins, rewardCrystals, rewardXp }]. */
function generate(cfg, period, guildId, userId, key) {
  const count = period === 'daily' ? cfg.daily : cfg.weekly;
  const types = TYPES.filter((t) => cfg[FLAG[t]]);
  if (!count || !types.length) return [];
  const rnd = seeded(`${guildId}:${userId}:${period}:${key}`);
  const order = [...types].sort(() => rnd() - 0.5);
  const mult = period === 'weekly' ? cfg.weeklyMult : 1;
  const out = [];
  for (let slot = 0; slot < count; slot += 1) {
    const type = order[slot % order.length];
    const lvl = Math.min(2, Math.floor(rnd() * 3));
    const f = FACTOR[lvl] * mult;
    out.push({ slot, type, target: TARGETS[period][type][lvl], rewardCoins: Math.round(cfg.coins * f), rewardCrystals: Math.round(cfg.crystals * f), rewardXp: Math.round(cfg.xp * f) });
  }
  return out;
}

async function settingsOf(guildId, settings) {
  return settings || require('./leveling').getOrCreateSettings(guildId);
}

/** Makes the quests of the current day and week if they are not there yet. */
async function ensure(guildId, userId, cfg, now = new Date()) {
  const d = dayKey(now); const w = weekKey(now);
  const k = `${guildId}:${userId}:${d}:${w}`;
  if (made.has(k)) return;
  const rows = [
    ...generate(cfg, 'daily', guildId, userId, d).map((q) => ({ ...q, period: 'daily', periodKey: d })),
    ...generate(cfg, 'weekly', guildId, userId, w).map((q) => ({ ...q, period: 'weekly', periodKey: w }))
  ].map((q) => ({ ...q, guildId, userId, progress: 0 }));
  if (rows.length) await MemberQuest.bulkCreate(rows, { ignoreDuplicates: true });
  if (made.size > 20000) made.clear();
  made.add(k);
}

/** Pays the reward of a finished quest once (the completedAt stamp is the lock). */
async function complete(q, settings) {
  const [n] = await MemberQuest.update({ completedAt: new Date() }, { where: { id: q.id, completedAt: null } });
  if (!n) return false;
  const ledger = require('./econ/ledger');
  const note = `${q.period}:${q.type}`;
  if (q.rewardCoins > 0) await ledger.give(q.guildId, q.userId, 'balance', q.rewardCoins, 'quest', { note });
  if (q.rewardCrystals > 0) await ledger.give(q.guildId, q.userId, 'crystals', q.rewardCrystals, 'quest', { note });
  if (q.rewardXp > 0) await require('./leveling').grantBonusXp(q.guildId, q.userId, q.rewardXp, settings).catch((err) => logger.warn(`Quest XP failed: ${err.message}`));
  return true;
}

/**
 * Counts `amount` of `type` for members (one or many ids). Returns the quests finished by this call.
 * Messages count at most once per 10 seconds per member.
 */
async function progress(guildId, userIds, type, amount = 1, { settings = null, now = new Date() } = {}) {
  const ids = [...new Set([].concat(userIds).filter(Boolean))];
  if (!ids.length || !TYPES.includes(type) || !(amount > 0)) return [];
  let list = ids;
  if (type === 'messages') {
    const t = now.getTime();
    list = ids.filter((id) => { const k = `${guildId}:${id}`; if (lastMessage.get(k) > t - MESSAGE_GAP_MS) return false; lastMessage.set(k, t); return true; });
    if (lastMessage.size > 50000) lastMessage.clear();
    if (!list.length) return [];
  }
  const s = await settingsOf(guildId, settings);
  const cfg = mc.read(s, 'quests');
  if (!features.isEnabled(s, 'economy')) return []; // quests live in the economy module
  if (!cfg.enabled || !cfg[FLAG[type]] || (!cfg.daily && !cfg.weekly)) return [];
  for (const id of list) await ensure(guildId, id, cfg, now);
  const d = dayKey(now); const w = weekKey(now);
  const rows = await sequelize.query(
    `UPDATE member_quests SET progress = MIN(target, progress + ?), updatedAt = ?
     WHERE guildId = ? AND userId IN (${list.map(() => '?').join(',')}) AND type = ? AND completedAt IS NULL
       AND ((period = 'daily' AND periodKey = ?) OR (period = 'weekly' AND periodKey = ?)) RETURNING *`,
    { replacements: [Math.trunc(amount), now, guildId, ...list, type, d, w], type: QueryTypes.SELECT }
  );
  const done = [];
  for (const q of rows) if (q.progress >= q.target && await complete(q, s)) done.push(q);
  return done;
}

/** A member's quests of the current day and week (made if missing): { daily, weekly, resets, cfg }. */
async function listOf(guildId, userId, { settings = null, now = new Date() } = {}) {
  const s = await settingsOf(guildId, settings);
  const cfg = mc.read(s, 'quests');
  if (!features.isEnabled(s, 'economy')) cfg.enabled = false;
  if (!cfg.enabled) return { daily: [], weekly: [], resets: resetsAt(now), cfg };
  await ensure(guildId, userId, cfg, now);
  const rows = await MemberQuest.findAll({ where: { guildId, userId, periodKey: [dayKey(now), weekKey(now)] }, order: [['period', 'ASC'], ['slot', 'ASC']], raw: true });
  return {
    daily: rows.filter((r) => r.period === 'daily' && r.periodKey === dayKey(now)),
    weekly: rows.filter((r) => r.period === 'weekly' && r.periodKey === weekKey(now)),
    resets: resetsAt(now), cfg
  };
}

// «1 дуэль», «2 дуэли», «5 дуэлей»
const plural = (n, one, few, many) => require('../../shared/plural').plural(n, [one, few, many]);
const TITLE = {
  messages: (n) => `Написать ${n} ${plural(n, 'сообщение', 'сообщения', 'сообщений')}`,
  voice: (n) => `Провести ${n} мин в голосовых каналах`,
  pvp: (n) => `Сыграть ${n} ${plural(n, 'дуэль', 'дуэли', 'дуэлей')}`,
  gifts: (n) => `Подарить ${n} ${plural(n, 'подарочный код', 'подарочных кода', 'подарочных кодов')}`,
  kudos: (n) => `Получить ${n} ${plural(n, 'благодарность', 'благодарности', 'благодарностей')} за полезные сообщения`,
  tasks: (n) => `Закрыть ${n} ${plural(n, 'задачу', 'задачи', 'задач')} на доске форума`,
  helps: (n) => `Помочь ${n} ${plural(n, 'участнику', 'участникам', 'участникам')} из живой очереди`
};
const titleOf = (q) => TITLE[q.type] ? TITLE[q.type](q.target) : q.type;

/** «Награда»: +100 монет · +50 опыта. */
function rewardText(q, cur = { coins: 'монет', crystals: 'кристаллов' }) {
  const p = [];
  if (q.rewardCoins) p.push(`+${q.rewardCoins} ${cur.coins}`);
  if (q.rewardCrystals) p.push(`+${q.rewardCrystals} ${cur.crystals}`);
  if (q.rewardXp) p.push(`+${q.rewardXp} опыта`);
  return p.join(' · ') || '—';
}

const _reset = () => { lastMessage.clear(); made.clear(); };

module.exports = { TYPES, TARGETS, dayKey, weekKey, resetsAt, generate, ensure, progress, listOf, titleOf, rewardText, _reset };
