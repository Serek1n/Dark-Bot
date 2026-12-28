// Outgoing webhooks of servers (docs/plan/06-SECURITY-REVIEW-API.md, DEC-30): events of the bus (bot/utils/domainEvents.js)
// go as signed JSON to an https address the admins gave.
//   · Only https on port 443, no login in the address, no address of a private network: checked when saved AND by the HTTP
//     client itself on every connection (safeLookup — the address that is checked is the one that is used, so DNS rebinding
//     does not slip through); no redirects, no proxy from the environment, 5 s, at most 4 KB of the answer is read.
//   · The body: { id, event, guildId, at, data } with only the event's own fields (EVENTS[name].fields).
//   · x-dark-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of «t.body» by the hook's secret>; x-dark-delivery: its id.
//   · 3 attempts (now, +10 s, +60 s); after 10 failed deliveries in a row the hook switches itself off.
//   · At most 30 deliveries a minute per hook, 4 at once in all, 1000 waiting; the queue lives in memory (like the bus).
const crypto = require('crypto');
const https = require('https');
const net = require('net');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');
const { encrypt, decrypt } = require('../../db/crypto');
const { isPrivateIp, safeLookup } = require('../utils/safeImage');
const db = () => require('../../db');

class HookError extends Error {}

const MAX_FREE = 3;
const MAX_SP = 10;
const PER_MINUTE = 30;
const CONCURRENCY = 4;
const MAX_QUEUE = 1000;
const TIMEOUT_MS = 5000;
const MAX_ANSWER = 4096;
let RETRY_MS = [10_000, 60_000];
const DISABLE_AFTER = 10;
const LOG_KEEP = 80;

const EVENTS = () => require('../utils/domainEvents').EVENTS;
const sign = (secret, t, body) => crypto.createHmac('sha256', String(secret)).update(`${t}.${body}`).digest('hex');
const eventsOf = (h) => { try { const a = JSON.parse(h.events || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const logOf = (h) => { try { const a = JSON.parse(h.log || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

/** The address an admin typed: a URL object, or HookError with the reason. */
function checkUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 500) throw new HookError('Укажите адрес до 500 символов.');
  let u; try { u = new URL(s); } catch { throw new HookError('Адрес некорректен.'); }
  if (u.protocol !== 'https:') throw new HookError('Адрес должен начинаться с https://');
  if (u.username || u.password) throw new HookError('Логин и пароль в адресе не поддерживаются — передайте ключ в пути или параметре адреса.');
  if (u.port && u.port !== '443') throw new HookError('Поддерживается только стандартный порт https (443).');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || /\.(localhost|local|internal|lan|home|arpa)$/.test(host) || !host.includes('.') && !net.isIP(host)) throw new HookError('Этот адрес внутренний — нужен адрес в интернете.');
  if (net.isIP(host) && isPrivateIp(host)) throw new HookError('Этот адрес внутренний — нужен адрес в интернете.');
  return u;
}

function cleanEvents(list) {
  const all = EVENTS();
  const out = [...new Set((Array.isArray(list) ? list : [list]).map(String).filter((e) => all[e]))];
  if (!out.length) throw new HookError('Выберите хотя бы одно событие.');
  return out;
}

// ---------------------------------------------------------------- the hooks of a server (cached for the bus)
const cache = new Map(); // guildId → [{ id, events: Set }]
async function hooksOf(guildId) {
  if (cache.has(guildId)) return cache.get(guildId);
  const rows = await db().OutboundHook.findAll({ where: { guildId, enabled: true }, attributes: ['id', 'events'], raw: true });
  const list = rows.map((r) => ({ id: r.id, events: new Set(eventsOf(r)) }));
  if (cache.size > 5000) cache.clear();
  cache.set(guildId, list);
  return list;
}
const forget = (guildId) => cache.delete(String(guildId));

async function limitFor(ownerId) {
  const sp = await require('./supportPack').ownerHasSp(ownerId, { fresh: true }).catch(() => false);
  return sp ? MAX_SP : MAX_FREE;
}

/** A new hook. Returns { row, secret } — the secret is shown once. */
async function create(guildId, ownerId, { name, url, events }, { createdBy = null } = {}) {
  const n = String(name || '').trim().slice(0, 60);
  if (n.length < 2) throw new HookError('Название — от 2 символов.');
  const u = checkUrl(url);
  const ev = cleanEvents(events);
  const { OutboundHook, inTransaction } = db();
  const max = await limitFor(ownerId);
  const secret = crypto.randomBytes(32).toString('base64url');
  const row = await inTransaction(async (transaction) => {
    if (await OutboundHook.count({ where: { guildId }, transaction }) >= max) throw new HookError(`Исходящих вебхуков — до ${MAX_FREE} на сервер, с Support Pack владельца — до ${MAX_SP}.`);
    return OutboundHook.create({ guildId, name: n, url: encrypt(u.href), host: u.host, events: JSON.stringify(ev), secret: encrypt(secret), createdBy }, { transaction });
  });
  forget(guildId);
  return { row, secret };
}

async function update(guildId, id, { name, url, events }) {
  const row = await db().OutboundHook.findOne({ where: { guildId, id: Number(id) || 0 } });
  if (!row) throw new HookError('Вебхук не найден.');
  const n = String(name || '').trim().slice(0, 60);
  if (n.length < 2) throw new HookError('Название — от 2 символов.');
  const patch = { name: n, events: JSON.stringify(cleanEvents(events)) };
  if (String(url || '').trim()) { const u = checkUrl(url); patch.url = encrypt(u.href); patch.host = u.host; }
  await row.update(patch);
  forget(guildId);
  return row;
}

/** Switches a hook on (failures start from zero) or off. */
async function setEnabled(guildId, id, on) {
  const row = await db().OutboundHook.findOne({ where: { guildId, id: Number(id) || 0 } });
  if (!row) return null;
  await row.update(on ? { enabled: true, failures: 0, disabledReason: null } : { enabled: false, disabledReason: null });
  forget(guildId);
  return row;
}

async function rotate(guildId, id) {
  const row = await db().OutboundHook.findOne({ where: { guildId, id: Number(id) || 0 } });
  if (!row) return null;
  const secret = crypto.randomBytes(32).toString('base64url');
  await row.update({ secret: encrypt(secret) });
  return { row, secret };
}

async function remove(guildId, id) {
  const n = await db().OutboundHook.destroy({ where: { guildId, id: Number(id) || 0 } });
  if (n) await db().OutboundDelivery.destroy({ where: { hookId: Number(id) || 0 } }).catch(() => {});
  forget(guildId);
  return n > 0;
}

// ---------------------------------------------------------------- sending
const agent = new https.Agent({ lookup: safeLookup(), keepAlive: false });
async function axiosTransport(url, body, headers) {
  const axios = require('axios');
  const r = await axios.post(url, body, {
    headers, timeout: TIMEOUT_MS, maxRedirects: 0, proxy: false, httpsAgent: agent,
    maxContentLength: MAX_ANSWER, maxBodyLength: 128 * 1024, responseType: 'text', transformResponse: [(x) => x], validateStatus: () => true
  });
  return { status: r.status };
}
let transport = axiosTransport;

/** The body of a delivery: only the event's own fields. */
function payload(event, e, now = new Date()) {
  const fields = EVENTS()[event]?.fields || [];
  const data = {};
  for (const f of fields) if (e[f] !== undefined) data[f] = typeof e[f] === 'object' && e[f] !== null && !Array.isArray(e[f]) ? String(e[f]) : e[f];
  return { id: crypto.randomUUID(), event, guildId: String(e.guildId), at: now.toISOString(), data };
}

const minute = new Map(); // hookId → { n, reset }
function overMinute(id, now = Date.now()) {
  let w = minute.get(id);
  if (!w || w.reset <= now) { w = { n: 0, reset: now + 60_000 }; minute.set(id, w); }
  w.n++;
  return w.n > PER_MINUTE;
}

async function note(hookId, entry, ok) {
  return withLock(`outbound:${hookId}`, async () => {
    const row = await db().OutboundHook.findByPk(hookId);
    if (!row) return null;
    const log = [entry, ...logOf(row)].slice(0, LOG_KEEP);
    const patch = { log: JSON.stringify(log) };
    if (ok === true) { patch.failures = 0; patch.sent = (row.sent || 0) + 1; }
    if (ok === false) {
      patch.failures = (row.failures || 0) + 1;
      if (patch.failures >= DISABLE_AFTER && row.enabled) {
        patch.enabled = false;
        patch.disabledReason = `Выключен сам: ${DISABLE_AFTER} неудачных доставок подряд. Последняя ошибка: ${entry.error || entry.status}`.slice(0, 200);
        logger.warn(`[outbound] hook ${hookId} of ${row.guildId} switched off after ${DISABLE_AFTER} failures`);
      }
    }
    await row.update(patch);
    if (patch.enabled === false) forget(row.guildId);
    return row;
  });
}

/** One attempt. Returns { ok, status, error, ms }. */
async function attempt(hookId, body, { event, delivery }) {
  const row = await db().OutboundHook.findByPk(hookId);
  if (!row) return { ok: false, error: 'вебхук удалён', gone: true };
  let url;
  try { url = checkUrl(decrypt(row.url)).href; } catch (e) { return { ok: false, error: e.message, gone: true }; }
  const t = Math.floor(Date.now() / 1000);
  const headers = {
    'content-type': 'application/json', 'user-agent': 'DarkBot-Webhooks/1',
    'x-dark-event': event, 'x-dark-delivery': delivery, 'x-dark-signature': `t=${t},v1=${sign(decrypt(row.secret), t, body)}`
  };
  const started = Date.now();
  try {
    const r = await transport(url, body, headers);
    const ok = r.status >= 200 && r.status < 300;
    return { ok, status: r.status, error: ok ? null : (r.status >= 300 && r.status < 400 ? 'перенаправление не выполняется' : `ответ ${r.status}`), ms: Date.now() - started };
  } catch (e) {
    const why = e.code === 'EBLOCKED' || e.cause?.code === 'EBLOCKED' ? 'адрес ведёт во внутреннюю сеть' : e.code === 'ECONNABORTED' || /timeout/i.test(e.message) ? `нет ответа за ${TIMEOUT_MS / 1000} с` : e.code === 'ERR_FR_MAX_CONTENT_LENGTH_EXCEEDED' || /maxContentLength/i.test(e.message) ? 'ответ больше 4 КБ' : e.code || 'не удалось соединиться';
    return { ok: false, status: 0, error: why, ms: Date.now() - started };
  }
}

// the queue: { hookId, event, delivery, body, tries, rowId }. Every job is also a row of outbound_deliveries, so a delivery
// that waits for its retry (or was not sent yet) is not lost when the bot restarts: resume() puts them back. A delivery cut
// off right after the receiver answered can come once more after a restart — with the same x-dark-delivery, so the
// receiver can tell. Rows older than a day are not sent any more.
const KEEP_MS = 24 * 3600 * 1000;
const queue = [];
let running = 0;
let dropped = 0;
let admitting = 0;
let queueLimit = MAX_QUEUE;
function pump() {
  while (running < CONCURRENCY && queue.length) {
    const job = queue.shift();
    running++;
    run(job).catch((e) => logger.warn(`[outbound] ${e.message}`)).finally(() => { running--; pump(); });
  }
}
const done = (job) => (job.rowId ? db().OutboundDelivery.destroy({ where: { id: job.rowId } }).catch(() => {}) : null);
function later(job, ms) { setTimeout(() => { queue.push(job); pump(); }, Math.max(0, ms)).unref?.(); }
async function run(job) {
  // switched off meanwhile (by an admin or by failures): what waits for it is dropped, not sent
  const hook = await db().OutboundHook.findByPk(job.hookId, { attributes: ['id', 'enabled'] });
  if (!hook || !hook.enabled) { await done(job); return; }
  job.tries++;
  const r = await attempt(job.hookId, job.body, job);
  if (r.gone) { await done(job); return; }
  if (r.ok) { await done(job); await note(job.hookId, { at: new Date().toISOString(), event: job.event, delivery: job.delivery, status: r.status, ms: r.ms, attempt: job.tries }, true); return; }
  if (job.tries <= RETRY_MS.length) {
    const wait = RETRY_MS[job.tries - 1];
    if (job.rowId) await db().OutboundDelivery.update({ tries: job.tries, dueAt: new Date(Date.now() + wait) }, { where: { id: job.rowId } }).catch(() => {});
    later(job, wait);
    return;
  }
  await done(job);
  await note(job.hookId, { at: new Date().toISOString(), event: job.event, delivery: job.delivery, status: r.status, ms: r.ms, attempt: job.tries, error: r.error }, false);
}

/** An event of the bus: queued for every switched-on hook of the server that asked for it. Returns how many were queued. */
async function dispatch(event, e, now = Date.now()) {
  if (!e?.guildId) return 0;
  const list = (await hooksOf(String(e.guildId))).filter((h) => h.events.has(event));
  let n = 0;
  for (const h of list) {
    if (queue.length + admitting >= queueLimit) {
      dropped++;
      await db().OutboundHook.increment('queueDrops', { where: { id: h.id } }).catch((err) => logger.warn(`[outbound] cannot record queue overflow: ${err.message}`));
      continue;
    }
    if (overMinute(h.id, now)) {
      await note(h.id, { at: new Date(now).toISOString(), event, status: 0, error: `больше ${PER_MINUTE} доставок в минуту — пропущено` }, null);
      continue;
    }
    const p = payload(event, e, new Date(now));
    const job = { hookId: h.id, event, delivery: p.id, body: JSON.stringify(p), tries: 0 };
    admitting++;
    try {
      const row = await db().OutboundDelivery.create({ hookId: h.id, event, delivery: p.id, body: job.body, tries: 0, dueAt: new Date(now) }).catch((err) => { logger.warn(`[outbound] cannot keep a delivery: ${err.message}`); return null; });
      job.rowId = row?.id || null;
      queue.push(job);
      n++;
    } finally { admitting--; }
  }
  pump();
  return n;
}

/** Daily: deliveries older than a day are not sent any more. */
async function prune(now = Date.now()) {
  return db().OutboundDelivery.destroy({ where: { createdAt: { [require('sequelize').Op.lt]: new Date(now - KEEP_MS) } } });
}

/** After a restart: the deliveries that were waiting are sent again (each at its own time); those older than a day are dropped. */
async function resume(now = Date.now()) {
  const { Op } = require('sequelize');
  await db().OutboundDelivery.destroy({ where: { createdAt: { [Op.lt]: new Date(now - KEEP_MS) } } });
  const rows = await db().OutboundDelivery.findAll({ order: [['id', 'ASC']], limit: MAX_QUEUE });
  const busy = new Set(queue.map((j) => j.rowId));
  let n = 0;
  for (const r of rows) {
    if (busy.has(r.id)) continue;
    later({ hookId: r.hookId, event: r.event, delivery: r.delivery, body: r.body, tries: r.tries, rowId: r.id }, new Date(r.dueAt).getTime() - now);
    n++;
  }
  if (n) logger.info(`[outbound] ${n} deliveries from before the restart are queued again`);
  return n;
}

/** «Проверить»: one «ping» right now, without retries. Returns { ok, status, error, ms }. */
async function ping(guildId, id) {
  const row = await db().OutboundHook.findOne({ where: { guildId, id: Number(id) || 0 } });
  if (!row) throw new HookError('Вебхук не найден.');
  const p = { id: crypto.randomUUID(), event: 'ping', guildId: String(guildId), at: new Date().toISOString(), data: { hookId: row.id, name: row.name } };
  const r = await attempt(row.id, JSON.stringify(p), { event: 'ping', delivery: p.id });
  await note(row.id, { at: new Date().toISOString(), event: 'ping', delivery: p.id, status: r.status, ms: r.ms, attempt: 1, error: r.ok ? undefined : r.error }, null);
  return r;
}

let unsubscribe = [];
/** Subscribes to every event of the bus. */
function start() {
  for (const off of unsubscribe) off();
  const bus = require('../utils/domainEvents');
  unsubscribe = Object.keys(EVENTS()).map((name) => bus.on(name, (e) => { dispatch(name, e).catch((err) => logger.warn(`[outbound] ${name}: ${err.message}`)); }));
  resume().catch((err) => logger.warn(`[outbound] resume: ${err.message}`));
}

module.exports = {
  HookError, MAX_FREE, MAX_SP, PER_MINUTE, DISABLE_AFTER, RETRY_MS, LOG_KEEP, checkUrl, cleanEvents, create, update, setEnabled, rotate, remove,
  dispatch, resume, prune, ping, start, KEEP_MS, sign, payload, eventsOf, logOf, limitFor, forget,
  _setTransport: (fn) => { transport = fn || axiosTransport; }, _state: () => ({ queue: queue.length, running, dropped }), _reset: () => { queue.length = 0; minute.clear(); cache.clear(); },
  _tune: ({ retry, maxQueue } = {}) => { if (retry) RETRY_MS = retry; if (maxQueue !== undefined) queueLimit = maxQueue ?? MAX_QUEUE; }
};
