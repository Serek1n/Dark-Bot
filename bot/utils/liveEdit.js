// «Живые» карточки (этап 1, шаг S3; решение DEC-11, COL-04): сообщение, которое бот правит при каждом изменении (счётчик
// розыгрыша, сбор на общую цель), правится не чаще раза в 10 с. Первое изменение уходит сразу, следующие за 10 с сливаются
// в одну правку в конце окна — и она показывает самое свежее состояние: карточка строится в момент правки, а не раньше.
//   · key — что именно правится («goal:12»): у каждой карточки своё окно.
//   · edit — async-функция, которая сама строит и отправляет правку. Ошибка «сообщение удалено» (10008) или «канал
//     удалён» (10003) снимает карточку с учёта; любая другая ошибка просто пишется в лог раз в минуту.
//   · now() — правка сразу, мимо окна (итог: цель собрана, розыгрыш окончен); запланированная правка отменяется.
//   · При чистой остановке бота запланированные правки отправляются сразу, чтобы карточка не застыла на старом числе.
//   · Реестр (таблица live_cards): карточка с meta { guildId, kind, ref, channelId, messageId } записывается в базу, когда
//     её правка откладывается (dirtyAt), и отмечается после правки. После перезапуска или падения resume() досылает
//     правки таким карточкам через обработчик своего вида (register). track() записывает карточку сразу (панель
//     музыки: после перезапуска её кнопки уже не работают — она закрывается с пояснением).
const logger = require('./logger');

const EVERY_MS = 10_000;
const GONE = new Set([10003, 10008]); // Unknown Channel, Unknown Message

const cards = new Map(); // key -> { lastAt, timer, edit, running, meta, dirty }
const kinds = new Map(); // kind -> async (row, client) => void: brings the card up to date after a restart
const KEEP_DAYS = 30; // registry rows with nothing waiting are forgotten after this
let everyMs = EVERY_MS;
let hooked = false;
const stats = { edits: 0, merged: 0, gone: 0, failed: 0, resumed: 0 };
const model = () => { try { return require('../../db').LiveCard || null; } catch { return null; } };
const quiet = (p) => Promise.resolve(p).catch((err) => { if (Date.now() - lastLogAt > 60_000) { lastLogAt = Date.now(); logger.warn(`Live card registry: ${err.message}`); } });

// During a burst, persist the latest state of each card once per event-loop turn.
// Serialize batches so an older clean write cannot hide a new pending edit.
const writes = new Map();
let batch;
let tail = Promise.resolve();
function flushRegistry() {
  clearImmediate(batch);
  batch = null;
  const M = model();
  if (!M || !writes.size) return tail;
  const rows = [...writes.values()];
  writes.clear();
  tail = quiet(tail.then(async () => {
    const updates = rows.filter((r) => !r.drop);
    const removed = rows.filter((r) => r.drop).map((r) => r.key);
    for (let i = 0; i < updates.length; i += 100) {
      await M.bulkCreate(updates.slice(i, i + 100), {
        updateOnDuplicate: ['guildId', 'kind', 'ref', 'channelId', 'messageId', 'dirtyAt', 'editedAt', 'updatedAt']
      });
    }
    if (removed.length) await M.destroy({ where: { key: removed } });
  }));
  return tail;
}
function enqueue(row) {
  writes.set(row.key, row);
  if (!batch) batch = setImmediate(flushRegistry);
}
function markDirty(key, state) {
  if (!state.meta || state.dirty) return;
  state.dirty = true;
  enqueue({ key, ...state.meta, ref: state.meta.ref != null ? String(state.meta.ref) : null, dirtyAt:new Date() });
}
function markClean(key, state) {
  if (!state.dirty) return;
  state.dirty = false;
  enqueue({ key, ...state.meta, ref: state.meta.ref != null ? String(state.meta.ref) : null, dirtyAt:null, editedAt:new Date() });
}
function dropRow(key) { enqueue({ key, drop:true }); }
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
    try { await edit(); stats.edits++; if (!state.edit) markClean(key, state); } catch (err) {
      if (GONE.has(Number(err?.code))) { stats.gone++; cards.delete(key); dropRow(key); return; }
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
function schedule(key, edit, meta = null) {
  hook();
  if (cards.size > 5000) sweep();
  let state = cards.get(key);
  if (!state) { state = { lastAt: 0, timer: null, edit: null, running: null, meta: null, dirty: false }; cards.set(key, state); }
  if (meta) state.meta = meta;
  if (state.edit) stats.merged++;
  state.edit = edit; // the latest asked edit wins: it builds the card from the fresh state anyway
  if (state.timer || state.running) { markDirty(key, state); return; }
  if (Date.now() - state.lastAt >= everyMs) { run(key, state); return; }
  markDirty(key, state);
  state.timer = later(key, state);
}

// Cards edited long ago with nothing planned are only needed for their window: past it they can go.
function sweep() {
  const old = Date.now() - everyMs;
  for (const [key, s] of cards) if (!s.edit && !s.timer && !s.running && !s.dirty && s.lastAt < old) cards.delete(key);
}

/** An edit right now (a final state), past the window; a planned one is dropped. */
async function now(key, edit) {
  const state = cards.get(key);
  if (state) { clearTimeout(state.timer); state.timer = null; state.edit = null; if (state.running) await state.running; }
  const s = state || { lastAt: 0, timer: null, edit: null, running: null, meta: null, dirty: false };
  cards.set(key, s);
  s.edit = edit;
  await run(key, s);
}

/** Forgets a card (its message is gone or the thing is over) without editing it. */
function forget(key) {
  const state = cards.get(key);
  if (state) { clearTimeout(state.timer); state.timer = null; state.edit = null; } // an edit being sent ends; nothing after it
  cards.delete(key);
  dropRow(key);
}

/** How a kind of card is brought up to date after a restart: fn(row, client). Throwing { code: 10008 } drops the card. */
function register(kind, fn) { kinds.set(kind, fn); }

/** Writes a card into the registry now (one whose buttons need the bot's memory: it is closed after a restart). */
function track(key, meta) {
  const M = model();
  if (!M || !meta?.guildId || !meta?.kind) return Promise.resolve();
  enqueue({ key, ...meta, ref: meta.ref != null ? String(meta.ref) : null, dirtyAt: new Date() });
  return flushRegistry();
}

/**
 * After a start: every card whose edit was still waiting (or that was tracked) is brought up to date by its kind.
 * Cards of kinds nobody handles, cards whose message is gone and old rows are dropped. Returns how many were updated.
 */
async function resume(client, nowMs = Date.now()) {
  const M = model();
  if (!M) return 0;
  const { Op } = require('sequelize');
  await quiet(M.destroy({ where: { dirtyAt: null, [Op.or]: [{ editedAt: null }, { editedAt: { [Op.lt]: new Date(nowMs - KEEP_DAYS * 86400000) } }] } }));
  const rows = await M.findAll({ where: { dirtyAt: { [Op.ne]: null } }, order: [['dirtyAt', 'ASC']], limit: 500 }).catch(() => []);
  let n = 0;
  for (const row of rows) {
    const fn = kinds.get(row.kind);
    if (!fn || !client?.guilds?.cache?.has?.(row.guildId)) { await quiet(row.destroy()); continue; }
    try {
      const keep = await fn(row, client);
      n++; stats.resumed++;
      if (keep === false) await quiet(row.destroy()); else await quiet(row.update({ dirtyAt: null, editedAt: new Date() }));
    } catch (err) {
      if (GONE.has(Number(err?.code))) await quiet(row.destroy());
      else if (Date.now() - lastLogAt > 60_000) { lastLogAt = Date.now(); logger.warn(`Live card ${row.key} was not brought up to date: ${err?.message || err}`); }
    }
  }
  return n;
}

/** Sends every planned edit now (a clean stop, tests). */
async function flushAll() {
  const list = [...cards];
  await Promise.all(list.map(async ([key, state]) => {
    if (state.running) await state.running;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    if (state.edit) await run(key, state);
  }));
  await flushRegistry();
}

const pending = () => [...cards.values()].filter((s) => s.edit || s.timer).length;
const _tune = ({ ms = EVERY_MS } = {}) => { everyMs = ms; };
const _reset = () => { for (const s of cards.values()) clearTimeout(s.timer); cards.clear(); kinds.clear(); everyMs = EVERY_MS; for (const k of Object.keys(stats)) stats[k] = 0; };

module.exports = { EVERY_MS, KEEP_DAYS, schedule, now, forget, register, track, resume, flushAll, pending, stats: () => ({ ...stats, cards: cards.size }), _tune, _reset };
