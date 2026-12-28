// The scheduler sleeps until the next due time, wakes early when poked, retries what could not be finished, and never runs two at once.
process.env.DATABASE_PATH = './data/test_scheduler.sqlite';
const assert = require('assert');
const { createScheduler, poke } = require('../bot/utils/scheduler');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  // 1) fires at the due time, not before and not much later
  let due = Date.now() + 300; const fired = [];
  const s = createScheduler({ name: 't1', nextDue: async () => due, run: async () => { if (due && Date.now() >= due) { fired.push(Date.now()); due = null; } } });
  const t0 = Date.now(); s.start();
  await sleep(150); assert.strictEqual(fired.length, 0, 'not yet');
  for (let i = 0; i < 30 && !fired.length; i++) await sleep(50); // a slow CI machine: wait up to 1.5 s, but check «not before»
  assert.strictEqual(fired.length, 1, 'fired once');
  assert(fired[0] - t0 >= 280 && fired[0] - t0 < 1500, 'on time: ' + (fired[0] - t0));
  // nothing pending: no further runs
  await sleep(200); assert.strictEqual(fired.length, 1);

  // 2) a new, sooner item + poke() wakes it up long before maxWait
  due = Date.now() + 200; poke('t1');
  for (let i = 0; i < 30 && fired.length < 2; i++) await sleep(50);
  assert.strictEqual(fired.length, 2, 'poke recalculated the sleep');

  // 2b) a poke while an older arm() is still reading the next due time: the older answer must not win
  {
    let dueX = null; let firedX = 0; let slowFirst = true;
    const sx = createScheduler({ name: 'tx', maxWaitMs: 60000,
      nextDue: async () => { const v = dueX; if (slowFirst) { slowFirst = false; await sleep(150); } return v; }, // the old read: slow, «nothing pending»
      run: async () => { if (dueX && Date.now() >= dueX) { firedX++; dueX = null; } } });
    sx.start(); await sleep(20); // the first run is done, its arm() is reading slowly
    dueX = Date.now() + 300; poke('tx'); // a new item arrives meanwhile, due after the old read has finished
    await sleep(800);
    assert.strictEqual(firedX, 1, 'the newer timer survived the older read');
    sx.stop();
  }

  // 3) never two runs at the same time; an item added during a run is handled right after it
  let active = 0, maxActive = 0, runs = 0, items = 1;
  const s2 = createScheduler({ name: 't2', nextDue: async () => (items > 0 ? Date.now() : null), run: async () => { active++; maxActive = Math.max(maxActive, active); runs++; const take = items; await sleep(120); items -= take; active--; } });
  s2.start(); await sleep(30); items += 1; poke('t2'); await sleep(500);
  assert.strictEqual(maxActive, 1, 'no overlap'); assert(runs >= 2 && items === 0, 'ran again after the poke: ' + runs + ' / left ' + items);

  // 4) an error in run() does not stop the scheduler; a broken nextDue is survived
  let n = 0; let d3 = Date.now();
  const s3 = createScheduler({ name: 't3', nextDue: async () => d3, run: async () => { n++; if (n === 1) throw new Error('boom'); d3 = null; } });
  s3.start(); await sleep(100); assert(n >= 1);
  s.stop(); s2.stop(); s3.stop();
  poke('t1'); // stopped / unknown names are ignored

  // 5) stopAll(): every scheduler stops, every stop hook runs once (a failing one does not stop the rest)
  {
    const { registerStopHook, stopAll } = require('../bot/utils/scheduler');
    let ran = 0; const hooks = [];
    const s5 = createScheduler({ name: 't5', nextDue: async () => Date.now() + 50, run: async () => { ran++; } }).start();
    registerStopHook('a', () => { hooks.push('a'); throw new Error('broken'); });
    registerStopHook('b', async () => { await sleep(10); hooks.push('b'); });
    registerStopHook('b', async () => { hooks.push('b2'); }); // the same name replaces the hook
    const n = await stopAll();
    const before = ran; await sleep(200);
    assert(!s5.running && ran === before, 'the scheduler still runs');
    assert.deepStrictEqual(hooks, ['a', 'b2'], 'hooks: ' + hooks);
    assert.strictEqual(n, 2);
    assert.strictEqual(await stopAll(), 0, 'hooks run once');
    let start;
    let release;
    const began = new Promise((resolve) => { start = resolve; });
    const pause = new Promise((resolve) => { release = resolve; });
    createScheduler({ name: 'active-stop', nextDue: async () => null, run: async () => { start(); await pause; } }).start();
    await Promise.all([began, sleep(10)]);
    let stopped = false;
    const drain = stopAll().then(() => { stopped = true; });
    await sleep(10);
    assert.equal(stopped, false);
    release();
    await drain;
    assert.equal(stopped, true);
  }
  // oneAtATime: a tick during a slow run is skipped, an error goes to the handler and frees the next run
  {
    const { oneAtATime } = require('../bot/utils/scheduler');
    let runs = 0; let release; const errs = [];
    const job = oneAtATime(async (fail) => { runs++; if (fail) throw new Error('boom'); await new Promise((r) => { release = r; }); }, (e) => errs.push(e.message));
    const first = job(); await sleep(5);
    assert.strictEqual(await job(), false, 'the overlapping tick is skipped');
    release(); assert.strictEqual(await first, true);
    assert.strictEqual(runs, 1, 'ran once');
    assert.strictEqual(await job(true), true); assert.deepStrictEqual(errs, ['boom'], 'error handled');
    const next = job(); await sleep(5); release(); await next;
    assert.strictEqual(runs, 3, 'runs again after an error');
  }

  // inTransaction: a nested call fails at once instead of stopping the write queue; a late callback is not nested
  {
    require('fs').mkdirSync('./data', { recursive: true });
    const db = require('../db'); await db.init();
    let nested = null; let late = null;
    await db.inTransaction(async () => {
      try { await db.inTransaction(async () => 1); } catch (e) { nested = e; }
      setTimeout(() => { late = db.inTransaction(async () => 'late'); }, 30);
    });
    assert(nested instanceof db.NestedTransactionError, 'nested call rejected: ' + nested);
    assert.strictEqual(await db.inTransaction(async () => 'next'), 'next', 'the queue still works');
    await sleep(80); assert.strictEqual(await late, 'late', 'a callback after the commit runs');
  }
  // Maintenance is independent of the meet timer and each cleanup has its own scheduler.
  {
    const jobs = [
      ['meetPlanner', 'prune'], ['forumBoard', 'prune'], ['kudos', 'prune'],
      ['inboundHooks', 'prune'], ['apiKeys', 'sweep'], ['outboundHooks', 'prune']
    ].map(([name, method]) => ({ name, method, owner: require(`../bot/modules/${name}`) }));
    const done = [];
    for (const job of jobs) {
      job.original = job.owner[job.method];
      job.owner[job.method] = () => {
        done.push(job.name);
        if (job.name === 'meetPlanner') throw new Error('test meet cleanup failure');
      };
    }
    const { stopAll } = require('../bot/utils/scheduler');
    try {
      require('../bot/modules/maintenance').startMaintenance({});
      for (let i = 0; i < 10 && done.length < jobs.length; i++) await sleep(20);
      assert.deepStrictEqual(done.sort(), jobs.map(({ name }) => name).sort(), 'all cleanup jobs run despite a failure');
    } finally {
      await stopAll();
      for (const { owner, method, original } of jobs) owner[method] = original;
    }
  }
  console.log('scheduler OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
