// One way to run "things that become due at a certain time" (giveaways, reminders, polls, temporary bans).
// Instead of asking the database every 15 seconds whether anything is due, each kind tells when its NEXT item is due (one cheap
// MIN() query) and the scheduler sleeps exactly until then: the item fires on time, and a quiet server costs almost nothing.
// Whoever creates a new item calls poke(name) so the sleep is recalculated at once.
const logger = require('./logger');

const registry = new Map();
const RETRY_MS = 15_000; // an item that is due but could not be finished (Discord error) is tried again after this

/**
 * nextDue(): Date | number | null — when the earliest pending item is due (null = nothing pending).
 * run(): handles everything that is due now.
 * maxWaitMs: the longest sleep (a safety net in case something was added without poke()).
 */
function createScheduler({ name, nextDue, run, maxWaitMs = 5 * 60_000 }) {
  let timer = null;
  let running = false;
  let inFlight = null;
  let again = false;
  let stopped = true;
  let generation = 0; // each arm() takes a number; only the latest one may set the timer

  // afterRun: the time the last run started. An item that was already due then and is still pending could not be finished
  // (retried after RETRY_MS); one that became due only after it (a timer may fire a millisecond early) runs at once.
  async function arm(afterRun) {
    clearTimeout(timer);
    if (stopped) return;
    const mine = ++generation;
    let wait = maxWaitMs;
    try {
      const due = await nextDue();
      if (due !== null && due !== undefined) {
        const t = new Date(due).getTime();
        const diff = Number.isFinite(t) ? t - Date.now() : 0;
        wait = diff > 0 ? Math.min(maxWaitMs, diff) : afterRun && t <= afterRun ? RETRY_MS : 0;
      }
    } catch (err) {
      logger.error(`Scheduler ${name}: could not read the next due time:`, err.message);
      wait = Math.min(maxWaitMs, RETRY_MS);
    }
    // A poke() while this one was reading the next due time started a newer arm(): this answer is older than the new item
    // (it may say «nothing pending») and must not replace the newer timer — the new item would wait for maxWaitMs.
    if (stopped || mine !== generation) return;
    clearTimeout(timer);
    timer = setTimeout(launch, wait);
    timer.unref?.();
  }

  function launch() {
    if (stopped) return;
    if (running) { again = true; return; }
    const task = fire();
    inFlight = task;
    task.finally(() => { if (inFlight === task) inFlight = null; }).catch(() => {});
  }

  async function fire() {
    running = true;
    const startedAt = Date.now();
    try {
      await run();
    } catch (err) {
      logger.error(`Scheduler ${name} failed:`, err.message);
    } finally {
      running = false;
    }
    const rerun = again; again = false;
    await arm(rerun ? false : startedAt);
  }

  const api = {
    name,
    /** Starts (or restarts) the scheduler; whatever is already due runs immediately. */
    start() { stopped = false; clearTimeout(timer); timer = setTimeout(launch, 0); timer.unref?.(); return api; },
    /** Something was added or changed: recalculate how long to sleep. */
    poke() { if (!stopped && !running) arm(false).catch(() => {}); else if (running) again = true; },
    stop() { stopped = true; clearTimeout(timer); registry.delete(name); return inFlight; },
    get running() { return !stopped; }
  };
  registry.set(name, api);
  return api;
}

/** Tells the scheduler `name` that a new item exists. Safe to call when that scheduler is not running (tests, a panel started alone). */
function poke(name) { registry.get(name)?.poke(); }

// Timers that are not schedulers (intervals, cron jobs) register how to stop them; stopAll() stops everything on a clean
// shutdown, so nothing starts a new run while the database is being closed.
const stopHooks = new Map();
/** fn() stops a background job (may return a promise: what it still holds is written). The same name replaces the hook. */
function registerStopHook(name, fn) { stopHooks.set(name, fn); }
/** Stops every scheduler and every registered job; a failing hook does not keep the others from stopping. */
async function stopAll() {
  const drains = [...registry.values()].map((s) => s.stop());
  const hooks = [...stopHooks]; stopHooks.clear();
  for (const [name, fn] of hooks) {
    try { await fn(); } catch (err) { logger.warn(`Stop ${name}: ${err.message}`); }
  }
  await Promise.allSettled(drains);
  return hooks.length;
}

/** A job for setInterval that never runs twice at once: a tick that comes while the last run is still working is skipped
 *  (a slow run must not be overlapped by the next one — money jobs would pay the same thing twice). */
function oneAtATime(job, onError) {
  let running = false;
  return async (...args) => {
    if (running) return false;
    running = true;
    try { await job(...args); } catch (err) { if (onError) onError(err); else throw err; } finally { running = false; }
    return true;
  };
}

module.exports = { createScheduler, poke, registerStopHook, stopAll, oneAtATime };
