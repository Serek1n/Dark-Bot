// Шина событий (этап 1, шаг S1 из docs/plan/03-EXECUTION-DAG.md; решение DEC-11): модули сообщают, что случилось
// («обращение закрыто», «тревога рейда»), а другие модули могут на это подписаться, не зная друг о друге.
//   · Всё внутри одного процесса, без внешних брокеров (DEC-01). Перезапуск очередь не сохраняет: событие — это сигнал
//     «сейчас», а не запись. Что должно пережить перезапуск, пишется в базу (AutomationJob, счётчики шага S2).
//   · emit() никогда не бросает ошибку и не ждёт подписчиков: место, где случилось событие, работает как раньше.
//   · Подписчики получают события строго в порядке отправки. Ошибка или зависание одного не мешает остальным.
//   · Имена событий — только из списка EVENTS: опечатка в имени видна сразу (on() бросает ошибку, emit() пишет в лог).
const { AsyncLocalStorage } = require('async_hooks');
const logger = require('./logger');

// How deep a chain is: an event a rule's actions caused carries depth + 1 (see withDepth). Rules on events stop at MAX_DEPTH,
// so a rule cannot start itself in a loop.
const MAX_DEPTH = 3;
const chain = new AsyncLocalStorage();
/** Runs fn so that the events it emits (also later, in its awaits) carry this depth. */
const withDepth = (depth, fn) => chain.run({ depth }, fn);

// name → what it means and the fields it carries (besides guildId, which every event has).
const EVENTS = {
  'ticket.opened': { title: 'Открыто обращение', fields: ['ticketId', 'number', 'userId', 'channelId', 'category'] },
  'ticket.closed': { title: 'Обращение закрыто', fields: ['ticketId', 'number', 'userId', 'closedBy', 'reason'] },
  'ticket.late': { title: 'Обращение ждёт ответа дольше срока', fields: ['ticketId', 'number', 'userId', 'channelId', 'minutes'] },
  'raid.triggered': { title: 'Тревога анти-рейда', fields: ['reason', 'action'] },
  'lockdown.started': { title: 'Включён тревожный режим', fields: ['mode', 'auto', 'by', 'changed'] },
  'lockdown.lifted': { title: 'Тревожный режим снят', fields: ['by', 'restored'] },
  'modcase.created': { title: 'Новый случай в журнале наказаний (заметки — нет)', fields: ['caseNumber', 'action', 'userId', 'moderatorId', 'duration'] },
  'nuke.detected': { title: 'Сработала защита от сноса сервера', fields: ['userId', 'kind', 'count', 'action'] },
  'lfg.promoted': { title: 'Участник перешёл из резерва в группу', fields: ['userId', 'groupId', 'title', 'slot'] },
  'lfg.started': { title: 'Группа собрана', fields: ['groupId', 'title', 'count'] },
  'queue.called': { title: 'Участника вызвали из очереди', fields: ['userId', 'queueId', 'name', 'hostId', 'waitSeconds'] },
  'tournament.finished': { title: 'Турнир окончен', fields: ['userId', 'tournamentId', 'name', 'winner'] },
  'onboarding.passed': { title: 'Участник прошёл тур новичка', fields: ['userId', 'roles'] },
  'meet.chosen': { title: 'Выбрано время встречи', fields: ['userId', 'pollId', 'title', 'at', 'count'] },
  'kudos.given': { title: 'Участнику сказали спасибо за полезное сообщение', fields: ['userId', 'fromId', 'category', 'messageId'] },
  'auction.won': { title: 'Участник выиграл аукцион', fields: ['userId', 'auctionId', 'title', 'price'] },
  'bounty.done': { title: 'Задача на бирже принята и оплачена', fields: ['userId', 'bountyId', 'title', 'reward', 'authorId'] },
  'board.moved': { title: 'Карточка задачи сменила этап', fields: ['userId', 'cardId', 'title', 'from', 'to', 'assigneeId'] },
  'cluster.joined': { title: 'Сервер вошёл в кластер серверов', fields: ['clusterId', 'name', 'hubGuildId', 'by'] },
  'cluster.synced': { title: 'Бан или разбан пришёл с другого сервера кластера', fields: ['userId', 'clusterId', 'fromGuildId', 'kind'] },
  'voice.ended': { title: 'Участник вышел из голосового канала', fields: ['userId', 'seconds'] }
};

let MAX_QUEUE = 10_000; // events waiting for delivery; beyond that new ones are dropped (and counted), memory stays bounded
let HANDLER_TIMEOUT_MS = 10_000; // a subscriber slower than this no longer holds up the next events
const LOG_EVERY_MS = 60_000; // one log line per event name and kind of trouble per minute, not one per event

const handlers = new Map(); // name → [fn]
const queue = [];
let draining = null; // the promise of the running delivery loop
const stats = { emitted: 0, delivered: 0, failed: 0, slow: 0, dropped: 0, unknown: 0 };
const lastLog = new Map();

function logOnce(key, text) {
  const now = Date.now();
  if (now - (lastLog.get(key) || 0) < LOG_EVERY_MS) return;
  lastLog.set(key, now);
  logger.warn(text);
}

/** Subscribes fn(event, controller.signal) to an event name. Returns the function that unsubscribes. */
function on(name, fn) {
  if (!EVENTS[name]) throw new Error(`Unknown event: ${name}`);
  if (typeof fn !== 'function') throw new Error('An event listener must be a function');
  const list = handlers.get(name) || [];
  handlers.set(name, [...list, fn]);
  return () => off(name, fn);
}

function off(name, fn) {
  const list = (handlers.get(name) || []).filter((f) => f !== fn);
  if (list.length) handlers.set(name, list); else handlers.delete(name);
}

/**
 * Announces an event. data must have guildId. Returns true when the event is accepted (delivered later, in order),
 * false when it is not (unknown name, no guildId, queue full). Never throws.
 */
function emit(name, data = {}) {
  try {
    if (!EVENTS[name]) { stats.unknown++; logOnce(`unknown:${name}`, `Event bus: unknown event ${name}`); return false; }
    if (!data || !/^\d{15,25}$/.test(String(data.guildId || ''))) { stats.unknown++; logOnce(`noguild:${name}`, `Event bus: event ${name} has no guildId`); return false; }
    stats.emitted++;
    if (!handlers.has(name)) return true; // nobody listens: nothing to queue
    if (queue.length >= MAX_QUEUE) { stats.dropped++; logOnce(`full:${name}`, `Event bus: queue full, event ${name} dropped`); return false; }
    const fields = {};
    for (const [k, v] of Object.entries(data)) if (v !== undefined) fields[k] = v;
    queue.push(Object.freeze({ ...fields, guildId: String(data.guildId), name, at: Date.now(), depth: chain.getStore()?.depth || 0 }));
    start();
    return true;
  } catch (err) {
    logOnce('emit', `Event bus: ${err.message}`);
    return false;
  }
}

async function callOne(fn, event) {
  let timer;
  const controller = new AbortController();
  const slow = new Promise((resolve) => { timer = setTimeout(() => resolve('slow'), HANDLER_TIMEOUT_MS); }); // not unref: the queue must go on
  try {
    const run = Promise.resolve().then(() => fn(event, controller.signal));
    const result = await Promise.race([run.then(() => 'ok'), slow]);
    if (result === 'slow') {
      controller.abort();
      stats.slow++;
      logOnce(`slow:${event.name}`, `Event bus: a listener of ${event.name} runs longer than ${HANDLER_TIMEOUT_MS / 1000} s`);
      run.catch((err) => { stats.failed++; logOnce(`fail:${event.name}`, `Event bus: a listener of ${event.name} failed: ${err?.message || err}`); });
    } else stats.delivered++;
  } catch (err) {
    stats.failed++;
    logOnce(`fail:${event.name}`, `Event bus: a listener of ${event.name} failed: ${err?.message || err}`);
  } finally { clearTimeout(timer); }
}

// One event at a time: all its subscribers together, then the next event — so each subscriber sees the order of emit().
async function deliver() {
  while (queue.length) {
    const event = queue.shift();
    const list = handlers.get(event.name) || [];
    await Promise.all(list.map((fn) => callOne(fn, event)));
  }
}

// The delivery loop runs once at a time; an event that came in just as it ended starts it again.
function start() {
  if (draining) return;
  draining = new Promise((resolve) => setImmediate(resolve)).then(deliver).finally(() => { draining = null; if (queue.length) start(); });
}

/** Waits until every accepted event has been delivered (a clean stop, tests). */
async function drain() {
  while (draining) await draining;
}

const snapshot = () => ({ ...stats, queued: queue.length, subscribers: [...handlers.values()].reduce((n, l) => n + l.length, 0) });

// tests only: smaller limits, so a full queue and a slow subscriber can be checked quickly
const _tune = ({ maxQueue = 10_000, timeoutMs = 10_000 } = {}) => { MAX_QUEUE = maxQueue; HANDLER_TIMEOUT_MS = timeoutMs; };

const _reset = () => { handlers.clear(); queue.length = 0; lastLog.clear(); for (const k of Object.keys(stats)) stats[k] = 0; };

module.exports = { EVENTS, MAX_DEPTH, withDepth, on, off, emit, drain, stats: snapshot, _tune, _reset };
