// A neural network in its own thread (worker_threads), so the bot never waits for it: started with the first job,
// stopped after `idleMs` without jobs (its memory goes back), restarted after a crash. Jobs: postMessage({ id, ...job });
// answers: { id, result } or { id, error }.
const path = require('path');

/** How long a job waited, for its error: the limit differs between the models. */
const waitText = (ms) => (ms === 60_000 ? 'минуту' : ms % 60_000 === 0 ? `${ms / 60_000} мин` : `${Math.round(ms / 1000)} с`);

function create({ file, workerData = undefined, idleMs = 30 * 60_000, jobMs = 60_000, memoryMb = 512, error = (msg) => new Error(msg) }) {
  let worker = null; let seq = 0; let idleTimer = null;
  const pending = new Map(); // id -> { resolve, reject, timer }

  function stop() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    const w = worker; worker = null;
    if (w) w.terminate().catch(() => {});
  }
  function get() {
    if (worker) return worker;
    const { Worker } = require('worker_threads');
    const w = new Worker(path.resolve(file), { workerData: typeof workerData === 'function' ? workerData() : workerData, resourceLimits: { maxOldGenerationSizeMb: memoryMb } });
    w.unref();
    w.on('message', ({ id, result, error: msg }) => {
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id); clearTimeout(p.timer);
      if (msg) p.reject(error(msg)); else p.resolve(result);
    });
    const fail = (err) => {
      if (worker === w) worker = null;
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error(err?.message || 'поток модели остановился')); }
      pending.clear();
    };
    w.on('error', fail);
    // a thread that ended by itself (code 0) while jobs wait: they fail now, not at their timeouts
    w.on('exit', (code) => { if (code || (worker === w && pending.size)) fail(new Error(`поток модели завершился (код ${code})`)); else if (worker === w) worker = null; });
    worker = w;
    return w;
  }
  /** Runs one job; the first one also waits for the model to load. */
  function run(job, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(error(`не ответила за ${waitText(jobMs)}`)); stop(); }, jobMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      get().postMessage({ id, ...job }, transfer);
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(stop, idleMs); idleTimer.unref?.();
    });
  }
  return { run, stop, get running() { return Boolean(worker); } };
}

module.exports = { create, waitText };
