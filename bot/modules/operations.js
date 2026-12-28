const db = require('../../db');
const records = require('../utils/records');
const { randomUUID } = require('node:crypto');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const lag = monitorEventLoopDelay({ resolution: 20 });
let timer;
let degraded = false;
const counters = { provider_errors_total: 0, provider_tokens_total: 0, archive_pending: 0 };

const recent = new Map();
function signal(message, kind, value) {
  if (!message?.id || !message.guild?.id) return;
  const key = message.guild.id + ':' + message.id;
  const data = signals(message.guild.id, message.id);
  require('../utils/bounded').put(recent, key, { at: Date.now(), data: { ...data, [kind]: value } }, 3000);
}
function signals(guildId, messageId) {
  const item = recent.get(guildId + ':' + messageId);
  return item && Date.now() - item.at < 3600000 ? item.data : {};
}
function metrics() {
  const events = require('../utils/domainEvents').stats();
  return { ...counters, ...require('../utils/aiMetrics').snapshot(), transactions: db.transactionDepth(), events_dropped_total: events.dropped,
    events_pending: events.queued, chat_pending: require('./chatAi').queueDepth(),
    images_pending: require('./imageMod').queueDepth(), lag_ms: Math.round(lag.percentile(95) / 1e6), degraded: Number(degraded) };
}
function start(client) {
  require('./archive').connect(client);
  if (timer) return;
  lag.enable();
  let ticks = 0;
  timer = setInterval(async () => {
    try {
      const sample = metrics();
      degraded = sample.lag_ms > 200 || (degraded && sample.lag_ms > 80);
      lag.reset();
      await records.set('0', 'runtime', 'config', sample, new Date(Date.now() + 30000));
      if (++ticks % 60 === 0) {
        await records.prune(['echo', 'invites', 'decision', 'budget', 'token_budget', 'provider_usage', 'consent', 'editor', 'log_delivery', 'automod_delivery', 'dusk_feedback', 'dusk_miss', 'economy_checkpoint', 'giveaway_plan', 'ticket_cleanup', 'observation']);
        await require('./archive').cleanup();
      }
    } catch (e) { require('../utils/logger').warn('Metrics: ' + e.message); }
  }, 5000);
  timer.unref();
  require('../utils/scheduler').registerStopHook('operations', () => { clearInterval(timer); timer = null; lag.disable(); });
}
async function observationStatus(guildId, now = Date.now()) {
  const mode = await records.get(guildId, 'observation');
  if (!mode) return null;
  const until = Number(mode.until) || 0;
  return { until, expired: Boolean(until && until <= now), endingSoon: until > now && until - now <= 6 * 3600000 };
}

async function observe(guildId, rule, reason, userId) {
  if (!guildId) return false;
  const mode = await records.get(guildId, 'observation');
  if (!mode) return false;
  if (mode.until && mode.until <= Date.now()) return true;
  await records.set(guildId, 'decision', randomUUID(), { rule, reason: String(reason).slice(0, 400), userId },
    new Date(Date.now() + 7 * 86400000));
  return true;
}
module.exports = { signal, signals, observe, observationStatus, metrics, start, counters, degraded: () => degraded };
