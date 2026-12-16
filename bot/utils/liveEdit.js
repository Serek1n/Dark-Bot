// «Живые» карточки (этап 1, шаг S3; решение DEC-11, COL-04): сообщение, которое бот правит при каждом изменении (счётчик
// розыгрыша, сбор на общую цель), правится не чаще раза в 10 с. Первое изменение уходит сразу, следующие за 10 с сливаются
// в одну правку в конце окна — и она показывает самое свежее состояние: карточка строится в момент правки, а не раньше.
//   · key — что именно правится («goal:12»): у каждой карточки своё окно.
//   · edit — async-функция, которая сама строит и отправляет правку. Ошибка «сообщение удалено» (10008) или «канал
//     удалён» (10003) снимает карточку с учёта; любая другая ошибка просто пишется в лог раз в минуту.
//   · now() — правка сразу, мимо окна (итог: цель собрана, розыгрыш окончен); запланированная правка отменяется.
//   · При чистой остановке бота запланированные правки отправляются сразу, чтобы карточка не застыла на старом числе.
const logger = require('./logger');

const EVERY_MS = 10_000;
const GONE = new Set([10003, 10008]); // Unknown Channel, Unknown Message

const cards = new Map(); // key -> { lastAt, timer, edit, running }
let everyMs = EVERY_MS;
let hooked = false;
const stats = { edits: 0, merged: 0, gone: 0, failed: 0 };
let lastLogAt = 0;

function hook() {
  if (hooked) return;
  hooked = true;
  require('./scheduler').registerStopHook('liveEdit', () => { hooked = false; return flushAll(); });
}

async function run(key, state) {
  state.timer = null;
  const edit = state.edit; state.edit = null;
  if (!edit) return;
  state.lastAt = Date.now();
  state.running = (async () => {
    try { await edit(); stats.edits++; } catch (err) {
      if (GONE.has(Number(err?.code))) { stats.gone++; cards.delete(key); return; }
      stats.failed++;
      if (Date.now() - lastLogAt > 60_000) { lastLogAt = Date.now(); logger.warn(`Live card ${key} was not edited: ${err?.message || err}`); }
    }
  })();
  await state.running;
  state.running = null;
  if (state.edit && !state.timer) state.timer = later(key, state); // an edit asked for while this one was being sent
}

function later(key, state) {
  const t = setTimeout(() => run(key, state), Math.max(0, state.lastAt + everyMs - Date.now()));
  return t; // not unref: a planned edit must happen
}

/** Asks for an edit of the card `key`. Returns at once; the edit goes now or at the end of the 10-second window. */
function schedule(key, edit) {
  hook();
  if (cards.size > 5000) sweep();
  let state = cards.get(key);
  if (!state) { state = { lastAt: 0, timer: null, edit: null, running: null }; cards.set(key, state); }
  if (state.edit) stats.merged++;
  state.edit = edit; // the latest asked edit wins: it builds the card from the fresh state anyway
  if (state.timer || state.running) return;
  if (Date.now() - state.lastAt >= everyMs) { run(key, state); return; }
  state.timer = later(key, state);
}

// Cards edited long ago with nothing planned are only needed for their window: past it they can go.
function sweep() {
  const old = Date.now() - everyMs;
  for (const [key, s] of cards) if (!s.edit && !s.timer && !s.running && s.lastAt < old) cards.delete(key);
}

/** An edit right now (a final state), past the window; a planned one is dropped. */
async function now(key, edit) {
  const state = cards.get(key);
  if (state) { clearTimeout(state.timer); state.timer = null; state.edit = null; if (state.running) await state.running; }
  const s = state || { lastAt: 0, timer: null, edit: null, running: null };
  cards.set(key, s);
  s.edit = edit;
  await run(key, s);
}

/** Forgets a card (its message is gone or the thing is over) without editing it. */
function forget(key) {
  const state = cards.get(key);
  if (state) { clearTimeout(state.timer); state.timer = null; state.edit = null; } // an edit being sent ends; nothing after it
  cards.delete(key);
}

/** Sends every planned edit now (a clean stop, tests). */
async function flushAll() {
  const list = [...cards];
  await Promise.all(list.map(async ([key, state]) => {
    if (state.running) await state.running;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    if (state.edit) await run(key, state);
  }));
}

const pending = () => [...cards.values()].filter((s) => s.edit || s.timer).length;
const _tune = ({ ms = EVERY_MS } = {}) => { everyMs = ms; };
const _reset = () => { for (const s of cards.values()) clearTimeout(s.timer); cards.clear(); everyMs = EVERY_MS; for (const k of Object.keys(stats)) stats[k] = 0; };

module.exports = { EVERY_MS, schedule, now, forget, flushAll, pending, stats: () => ({ ...stats, cards: cards.size }), _tune, _reset };
