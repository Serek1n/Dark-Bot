// «Свои команды» → «Код»: a server's own JavaScript, run in its own thread (bot/utils/modelThread.js) inside QuickJS
// (quickjs-emscripten, WebAssembly) — a separate JavaScript engine with nothing of the bot in it: no require, no files,
// no network, no timers, no process. Each run gets a fresh engine with a memory limit and a time limit, the event and the
// server's stored values as plain data, and gives back a list of wishes («reply», «addRole», «store.set»…) — the bot
// checks each of them again (bot/modules/scripts.js) before doing anything. The code cannot touch Discord by itself.
// In: { id, code, event, store, limits: { ms, memoryMb, effects } }. Out: { id, result: { ok, effects, store, logs, error, ms } }.
const { parentPort, isMainThread } = require('worker_threads');

// The API the code sees. It only collects wishes; nothing here can reach outside the engine.
const PRELUDE = String.raw`
"use strict";
const __fx = []; const __logs = []; const __changed = {};
const __store = JSON.parse(__STORE_JSON);
const __freeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const k of Object.keys(o)) __freeze(o[k]); } return o; };
const event = __freeze(JSON.parse(__EVENT_JSON));
const __push = (type, data) => {
  if (__fx.length >= __LIMIT) throw new Error('Слишком много действий за один запуск (больше ' + __LIMIT + ')');
  __fx.push(Object.assign({ type }, data));
};
const __id = (v, what) => { const s = String(v == null ? '' : v).replace(/[<@&#!>]/g, ''); if (!/^\d{15,25}$/.test(s)) throw new Error(what + ': нужен ID, а не «' + String(v).slice(0, 40) + '»'); return s; };
const __msg = (m) => {
  if (m == null) throw new Error('Пустое сообщение');
  if (typeof m !== 'object') return { content: String(m) };
  return JSON.parse(JSON.stringify(m));
};
function reply(message) { __push('reply', { message: __msg(message) }); }
function send(channelId, message) { __push('send', { channelId: __id(channelId, 'send'), message: __msg(message) }); }
function dm(message) { __push('dm', { message: __msg(message) }); }
function addRole(roleId, userId) { __push('addRole', { roleId: __id(roleId, 'addRole'), userId: userId == null ? null : __id(userId, 'addRole') }); }
function removeRole(roleId, userId) { __push('removeRole', { roleId: __id(roleId, 'removeRole'), userId: userId == null ? null : __id(userId, 'removeRole') }); }
function react(emoji) { __push('react', { emoji: String(emoji) }); }
function deleteMessage() { __push('deleteMessage', {}); }
function log(...parts) { if (__logs.length < 50) __logs.push(parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ').slice(0, 500)); }
const console = { log, info: log, warn: log, error: log };
function random(min, max) { if (max === undefined) { max = min; min = 0; } return Math.floor(Math.random() * (Math.floor(max) - Math.ceil(min) + 1)) + Math.ceil(min); }
function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
const store = Object.freeze({
  get(key, fallback) { const k = String(key); return Object.prototype.hasOwnProperty.call(__store, k) ? JSON.parse(JSON.stringify(__store[k])) : fallback; },
  has(key) { return Object.prototype.hasOwnProperty.call(__store, String(key)); },
  set(key, value) {
    const k = String(key); if (!k || k.length > 100) throw new Error('store.set: ключ от 1 до 100 знаков');
    if (value === undefined) throw new Error('store.set: значение не задано (удалить — store.delete)');
    const v = JSON.parse(JSON.stringify(value)); __store[k] = v; __changed[k] = { v };
  },
  delete(key) { const k = String(key); delete __store[k]; __changed[k] = { del: true }; },
  keys(prefix) { const p = prefix == null ? '' : String(prefix); return Object.keys(__store).filter((k) => k.startsWith(p)); },
  add(key, n) { const cur = Number(this.get(key, 0)) || 0; const v = cur + Number(n || 0); this.set(key, v); return v; }
});
`;

let quickjs = null;
async function engine() {
  if (!quickjs) quickjs = await require('quickjs-emscripten').getQuickJS();
  return quickjs;
}

/** Runs one piece of code. Never throws: the code's own error comes back in `error`. */
async function runCode({ code, event, store, limits }) {
  const QJS = await engine();
  const { shouldInterruptAfterDeadline } = require('quickjs-emscripten');
  const rt = QJS.newRuntime();
  const started = Date.now();
  rt.setMemoryLimit(Math.round((limits?.memoryMb || 8) * 1024 * 1024));
  rt.setMaxStackSize(512 * 1024);
  const vm = rt.newContext();
  const out = { ok: false, effects: [], store: {}, logs: [], error: null, ms: 0 };
  try {
    const set = (name, value) => { const h = vm.newString(value); vm.setProp(vm.global, name, h); h.dispose(); };
    set('__EVENT_JSON', JSON.stringify(event || {}));
    set('__STORE_JSON', JSON.stringify(store || {}));
    const n = vm.newNumber(limits?.effects || 10); vm.setProp(vm.global, '__LIMIT', n); n.dispose();
    // the server's code runs as the body of a function: `return` ends it early
    const source = `${PRELUDE}\n(function () {\n${String(code || '')}\n})();\nJSON.stringify({ fx: __fx, logs: __logs, changed: __changed })`;
    // Time spent descheduled while another guild is busy isn't sandbox CPU time.
    const ms = limits?.ms || 50;
    const cpu = process.threadCpuUsage?.();
    const expired = shouldInterruptAfterDeadline(Date.now() + (cpu ? ms * 5 : ms));
    rt.setInterruptHandler(() => {
      if (expired()) return true;
      if (!cpu) return false;
      const used = process.threadCpuUsage(cpu);
      return used.user + used.system >= ms * 1000;
    });
    const r = vm.evalCode(source, 'script.js');
    if (r.error) {
      const e = vm.dump(r.error); r.error.dispose();
      out.error = describe(e);
      // what it wished for before the error is not done: half a run would surprise more than none
      try { const logs = vm.evalCode('JSON.stringify(__logs)'); if (!logs.error) { out.logs = JSON.parse(vm.getString(logs.value)); logs.value.dispose(); } else logs.error.dispose(); } catch { /* the engine is out of memory */ }
    } else {
      const text = vm.getString(r.value); r.value.dispose();
      const parsed = JSON.parse(text);
      out.ok = true; out.effects = parsed.fx; out.logs = parsed.logs; out.store = parsed.changed;
    }
  } catch (err) {
    out.error = describe(err);
  } finally {
    out.ms = Date.now() - started;
    try {
      const usage = rt.computeMemoryUsage();
      try { out.bytes = vm.dump(usage).memory_used_size; } finally { usage.dispose(); }
    } catch { /* a failed sandbox may be out of memory */ }
    try { vm.dispose(); } catch { /* already gone */ }
    try { rt.dispose(); } catch { /* already gone */ }
  }
  return out;
}

/** The error in words for the panel: the engine's limits named in Russian, the code's own message as it is. */
function describe(e) {
  const msg = String(e?.message || e || 'ошибка');
  if (/interrupted/i.test(msg)) return 'Код работал слишком долго и был остановлен';
  if (/out of memory/i.test(msg)) return 'Коду не хватило памяти';
  if (/stack overflow/i.test(msg)) return 'Слишком глубокая рекурсия';
  const where = /script\.js:(\d+)/.exec(String(e?.stack || ''));
  const line = where ? Number(where[1]) - PRELUDE.split('\n').length - 1 : null; // the line in the server's own code
  return `${e?.name && e.name !== 'Error' ? `${e.name}: ` : ''}${msg}${line && line > 0 ? ` (строка ${line})` : ''}`.slice(0, 300);
}

if (!isMainThread && parentPort) {
  parentPort.on('message', async ({ id, ...job }) => {
    try { parentPort.postMessage({ id, result: await runCode(job) }); } catch (err) { parentPort.postMessage({ id, error: String(err?.message || err) }); }
  });
}

module.exports = { runCode, describe, PRELUDE };
