// The run history of custom command rules (customCommands.js): the admin sees in the panel what a rule did, which action
// failed and why, or which condition kept it from running.
//  - Runs are buffered in memory and written in one statement every few seconds (a busy keyword must not cost a write per
//    message); the buffer is capped — under a flood the oldest unwritten runs are dropped, never the bot's time.
//  - A «did not run: condition» entry is kept once a minute per rule, member and reason (a keyword in a busy chat).
//  - Kept KEEP_DAYS days and at most PER_GUILD per server.
const { Op } = require('sequelize');
const db = () => require('../../db');
const logger = () => require('../utils/logger');

const FLUSH_MS = 5000;
const MAX_BUFFER = 2000;
const KEEP_DAYS = 14;
const PER_GUILD = 500;
const SKIP_EVERY_MS = 60_000;
const OUTCOMES = ['ok', 'partial', 'failed', 'skipped', 'delayed'];

let buffer = [];
let dropped = 0;
const skipSeen = new Map(); // `${ruleId}:${userId}:${reason}` -> time until a new entry is kept

/** Remembers one run: { guildId, rule, userId, channelId, outcome, reason?, done?: [], errors?: [{ action, code, detail }] }. */
function record({ guildId, rule, userId = null, channelId = null, outcome, reason = null, done = [], errors = [] }, now = Date.now()) {
  if (!guildId || !OUTCOMES.includes(outcome)) return false;
  if (outcome === 'skipped') {
    const k = `${rule?.id}:${userId}:${reason}`;
    if (skipSeen.get(k) > now) return false;
    if (skipSeen.size > 20000) for (const [key, t] of skipSeen) if (t <= now) skipSeen.delete(key);
    skipSeen.set(k, now + SKIP_EVERY_MS);
  }
  if (buffer.length >= MAX_BUFFER) { buffer.shift(); dropped++; }
  buffer.push({
    guildId: String(guildId), ruleId: rule?.id ?? null, ruleKey: String(rule?.key || '').slice(0, 64) || null, ruleKind: rule?.kind || null,
    userId: userId ? String(userId) : null, channelId: channelId ? String(channelId) : null, outcome, reason: reason ? String(reason).slice(0, 20) : null,
    done: done.length ? done.join(',').slice(0, 100) : null,
    errors: errors.length ? JSON.stringify(errors.slice(0, 6).map((e) => ({ action: String(e.action), code: String(e.code), detail: e.detail ? String(e.detail).slice(0, 160) : null }))) : null,
    createdAt: new Date(now)
  });
  return true;
}

let pruneAt = 0;
/** Writes what is buffered (one statement), and now and then removes what is too old or too many. */
async function flush(now = Date.now()) {
  if (dropped) { logger().warn(`Automation history: ${dropped} runs were not kept (too many at once)`); dropped = 0; }
  const rows = buffer; buffer = [];
  if (rows.length) {
    try { await db().AutomationRun.bulkCreate(rows); } catch (err) { logger().warn(`Automation history was not written: ${err.message}`); }
  }
  if (now >= pruneAt) { pruneAt = now + 3600_000; await prune(now).catch((err) => logger().warn(`Automation history prune: ${err.message}`)); }
  return rows.length;
}

/** Older than KEEP_DAYS days go; a server keeps its PER_GUILD newest. */
async function prune(now = Date.now()) {
  const { AutomationRun, sequelize } = db();
  let n = await AutomationRun.destroy({ where: { createdAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400_000) } } });
  const [over] = await sequelize.query('SELECT guildId FROM automation_runs GROUP BY guildId HAVING COUNT(*) > ?', { replacements: [PER_GUILD] });
  for (const { guildId } of over) {
    const [res] = await sequelize.query(
      'DELETE FROM automation_runs WHERE guildId = ? AND id NOT IN (SELECT id FROM automation_runs WHERE guildId = ? ORDER BY id DESC LIMIT ?)',
      { replacements: [guildId, guildId, PER_GUILD] }
    );
    n += Number(res?.changes || 0);
  }
  return n;
}

// kind: 'script' — runs of the server's own code («Код»), 'rules' — everything else (the rules of custom commands), null — all
const kindWhere = (kind) => (kind === 'script' ? { ruleKind: 'script' } : kind === 'rules' ? { [Op.or]: [{ ruleKind: null }, { ruleKind: { [Op.ne]: 'script' } }] } : {});

/** The newest runs of a server for the panel. filter: { outcome: 'problems' | one of OUTCOMES, ruleId, kind }. */
async function list(guildId, { outcome = null, ruleId = null, kind = null, limit = 50 } = {}) {
  const where = { guildId: String(guildId), ...kindWhere(kind) };
  if (outcome === 'problems') where.outcome = { [Op.in]: ['partial', 'failed'] };
  else if (OUTCOMES.includes(outcome)) where.outcome = outcome;
  if (Number(ruleId) > 0) where.ruleId = Number(ruleId);
  const rows = await db().AutomationRun.findAll({ where, order: [['id', 'DESC']], limit: Math.min(200, Math.max(1, limit)), raw: true });
  return rows.map((r) => ({ ...r, done: r.done ? r.done.split(',') : [], errors: parseErrors(r.errors) }));
}
function parseErrors(s) { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }

/** Per outcome, for the last `days` days: { ok, partial, failed, skipped, delayed }. */
async function counts(guildId, days = 14, now = Date.now(), kind = null) {
  const { AutomationRun, sequelize } = db();
  const rows = await AutomationRun.findAll({ where: { guildId: String(guildId), ...kindWhere(kind), createdAt: { [Op.gte]: new Date(now - days * 86400_000) } }, attributes: ['outcome', [sequelize.fn('COUNT', sequelize.col('id')), 'n']], group: ['outcome'], raw: true });
  const out = { ok: 0, partial: 0, failed: 0, skipped: 0, delayed: 0 };
  for (const r of rows) if (r.outcome in out) out[r.outcome] = Number(r.n);
  return out;
}

let timer = null;
function start() {
  if (timer) return;
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  const tick = oneAtATime(() => flush(), (err) => logger().warn(`Automation history: ${err.message}`));
  timer = setInterval(tick, FLUSH_MS); timer.unref?.();
  registerStopHook('automationRuns', async () => { clearInterval(timer); timer = null; await flush(); });
}

const _reset = () => { buffer = []; dropped = 0; skipSeen.clear(); pruneAt = 0; };

module.exports = { OUTCOMES, KEEP_DAYS, PER_GUILD, MAX_BUFFER, record, flush, prune, list, counts, start, _reset, _pending: () => buffer.length };
