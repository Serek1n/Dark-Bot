// API keys of servers (docs/plan/06-SECURITY-REVIEW-API.md, DEC-30). A key belongs to one server and opens /api/v1/ext
// (web/routes/extApi.js) for a site or a game server of its owners:
//   · «server.read» — the server's name and size; «members.read» — levels, coins, the leaderboard;
//   · «economy.write» — coins in and out, each operation with an idempotency key, a daily limit per key, every operation in
//     the economy journal as «Внешний API».
// The key is «dk_<prefix>_<secret>» with 32 random bytes: the row is found by the prefix, the sha256 of the whole key is
// compared in constant time; the key itself is never stored or logged and is shown once.
const crypto = require('crypto');
const { Op } = require('sequelize');
const logger = require('../utils/logger');
const { registerStopHook } = require('../utils/scheduler');
const db = () => require('../../db');

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const SCOPES = {
  'server.read': 'Читать название и размер сервера',
  'members.read': 'Читать уровни, монеты и таблицу лидеров',
  'economy.write': 'Начислять и списывать монеты сервера'
};
const MAX_FREE = 5;
const MAX_SP = 20;
const PER_MINUTE = 60;
const MAX_OP = 1_000_000;
const DAILY_MAX = 10_000_000;
const EXPIRY_DAYS = [0, 30, 90, 365]; // 0 — without a term
const OPS_KEEP_DAYS = 7;
const FAIL_LIMIT = 20; // wrong keys from one address in FAIL_WINDOW_MS…
const FAIL_WINDOW_MS = 10 * 60_000; // …close it for the same time
const USAGE_FLUSH_MS = 5000;
const pendingUsage = new Map();
let usageTimer;
let usageFlush;

function recordUsage(id, count, at) {
  const earlier = pendingUsage.get(id);
  pendingUsage.set(id, { count: (earlier?.count || 0) + count, at: earlier?.at > at ? earlier.at : at });
}

function scheduleUsageFlush() {
  if (usageTimer || !pendingUsage.size) return;
  registerStopHook('api-key-usage', flushUsage);
  usageTimer = setTimeout(() => {
    flushUsage().catch((err) => logger.warn(`API key usage: ${err.message}`)).finally(scheduleUsageFlush);
  }, USAGE_FLUSH_MS);
  usageTimer.unref?.();
}

async function flushUsage() {
  clearTimeout(usageTimer);
  usageTimer = null;
  while (usageFlush) await usageFlush;
  if (!pendingUsage.size) return;
  const batch = [...pendingUsage];
  pendingUsage.clear();
  const { ApiKey, sequelize, inTransaction } = db();
  usageFlush = inTransaction(async (transaction) => {
    for (const [id, { count, at }] of batch) {
      const date = sequelize.escape(at);
      await ApiKey.update({
        uses: sequelize.literal(`COALESCE(uses, 0) + ${count}`),
        lastUsedAt: sequelize.literal(`MAX(COALESCE(lastUsedAt, ${date}), ${date})`)
      }, { where: { id }, transaction });
    }
  });
  try { await usageFlush; }
  catch (err) {
    for (const [id, { count, at }] of batch) recordUsage(id, count, at);
    throw err;
  } finally { usageFlush = null; }
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const scopesOf = (k) => { try { const a = JSON.parse(k.scopes || '[]'); return Array.isArray(a) ? a.filter((s) => SCOPES[s]) : []; } catch { return []; } };

async function limitFor(guildId, ownerId) {
  const sp = await require('./supportPack').ownerHasSp(ownerId, { fresh: true }).catch(() => false);
  return sp ? MAX_SP : MAX_FREE;
}

/** Checks the form: { name, scopes[], dailyLimit, days }. */
function clean({ name, scopes, dailyLimit, days }) {
  const n = String(name || '').trim().slice(0, 60);
  if (n.length < 2) throw new ApiError(400, 'name', 'Название ключа — от 2 символов.');
  const list = [...new Set((Array.isArray(scopes) ? scopes : [scopes]).map(String).filter((s) => SCOPES[s]))];
  if (!list.length) throw new ApiError(400, 'scopes', 'Выберите хотя бы одно право ключа.');
  const limit = Math.trunc(Number(dailyLimit));
  if (!(limit >= 1 && limit <= DAILY_MAX)) throw new ApiError(400, 'limit', `Дневной лимит монет — от 1 до ${DAILY_MAX.toLocaleString('ru-RU')}.`);
  const d = Number(days) || 0;
  if (!EXPIRY_DAYS.includes(d)) throw new ApiError(400, 'days', 'Выберите срок действия из списка.');
  return { name: n, scopes: list, dailyLimit: limit, days: d };
}

/** A new key. Returns { row, key } — the key is shown once and never again. */
async function create(guildId, ownerId, form, { createdBy = null, now = new Date() } = {}) {
  const v = clean(form);
  const { ApiKey, inTransaction } = db();
  const max = await limitFor(guildId, ownerId);
  return inTransaction(async (transaction) => {
    if (await ApiKey.count({ where: { guildId }, transaction }) >= max) {
      throw new ApiError(400, 'limit', `Ключей на сервере — до ${MAX_FREE}, с Support Pack владельца — до ${MAX_SP}.`);
    }
    const prefix = crypto.randomBytes(6).toString('hex');
    const key = `dk_${prefix}_${crypto.randomBytes(32).toString('base64url')}`;
    const row = await ApiKey.create({
      guildId, name: v.name, prefix, keyHash: sha256(key), scopes: JSON.stringify(v.scopes), dailyLimit: v.dailyLimit,
      expiresAt: v.days ? new Date(now.getTime() + v.days * 86_400_000) : null, createdBy
    }, { transaction });
    return { row, key };
  });
}

/** Name, rights and the daily limit of a key (the key itself does not change). */
async function update(guildId, id, form) {
  const row = await db().ApiKey.findOne({ where: { guildId, id: Number(id) || 0 } });
  if (!row) throw new ApiError(404, 'missing', 'Ключ не найден.');
  const v = clean({ ...form, days: 0 });
  await row.update({ name: v.name, scopes: JSON.stringify(v.scopes), dailyLimit: v.dailyLimit });
  return row;
}

async function revoke(guildId, id) {
  const { ApiKey, ApiKeyOp, inTransaction } = db();
  return inTransaction(async (transaction) => {
    const row = await ApiKey.findOne({ where: { guildId, id: Number(id) || 0 }, transaction });
    if (!row) return false;
    await ApiKeyOp.destroy({ where: { keyId: row.id }, transaction });
    await row.destroy({ transaction });
    return true;
  });
}

// ---------------------------------------------------------------- checking a request
const fails = new Map(); // address → { n, until }
function blocked(ip, now = Date.now()) {
  const f = fails.get(ip);
  return Boolean(f && f.n >= FAIL_LIMIT && f.until > now);
}
function failed(ip, now = Date.now()) {
  if (fails.size > 10_000) for (const [k, v] of fails) if (v.until <= now) fails.delete(k);
  const f = fails.get(ip);
  if (!f || f.until <= now) fails.set(ip, { n: 1, until: now + FAIL_WINDOW_MS });
  else { f.n++; if (f.n >= FAIL_LIMIT) f.until = now + FAIL_WINDOW_MS; }
}

const minute = new Map(); // keyId → { n, reset }
const NOT_FOUND_MS = 400; // the least time of a «not found» by a linked account
function overMinute(id, now = Date.now()) {
  let w = minute.get(id);
  if (!w || w.reset <= now) {
    w = { n: 0, reset: now + 60_000 }; minute.delete(id); minute.set(id, w);
    for (const [k, v] of minute) { if (v.reset > now) break; minute.delete(k); } // the ended windows, oldest first
  }
  w.n++;
  return w.n > PER_MINUTE ? Math.ceil((w.reset - now) / 1000) : 0;
}

/**
 * The key of the request («Authorization: Bearer dk_…»). Returns the row with .scopeList, or throws ApiError
 * (401 no or wrong key, 429 too many wrong keys from the address or too many requests with the key).
 */
async function authenticate(header, ip, now = new Date()) {
  const at = now.getTime();
  if (blocked(ip, at)) throw new ApiError(429, 'blocked', 'Слишком много неверных ключей с этого адреса. Подождите 10 минут.');
  const m = /^Bearer\s+(dk_([0-9a-f]{12})_[A-Za-z0-9_-]{43})\s*$/.exec(String(header || ''));
  if (!m) { failed(ip, at); throw new ApiError(401, 'no_key', 'Нужен заголовок Authorization: Bearer <ключ API>.'); }
  const row = await db().ApiKey.findOne({ where: { prefix: m[2] } });
  const a = Buffer.from(sha256(m[1]), 'hex');
  const b = Buffer.from(row ? row.keyHash : sha256('-'), 'hex');
  if (!row || !crypto.timingSafeEqual(a, b)) { failed(ip, at); throw new ApiError(401, 'bad_key', 'Ключ API неверный или отозван.'); }
  if (row.expiresAt && new Date(row.expiresAt).getTime() <= at) throw new ApiError(401, 'expired', 'Срок действия ключа API истёк.');
  const wait = overMinute(row.id, at);
  if (wait) throw Object.assign(new ApiError(429, 'rate', `Больше ${PER_MINUTE} запросов в минуту с одним ключом. Подождите ${wait} с.`), { retryAfter: wait });
  row.scopeList = scopesOf(row);
  recordUsage(row.id, 1, now);
  scheduleUsageFlush();
  return row;
}
function need(row, scope) {
  if (!row.scopeList.includes(scope)) throw new ApiError(403, 'scope', `У ключа нет права «${scope}».`);
}

// ---------------------------------------------------------------- what the API gives
const SNOW = /^\d{15,25}$/;
function guildInfo(client, guildId) {
  const g = client?.guilds?.cache?.get(String(guildId));
  if (!g) throw new ApiError(503, 'offline', 'Бота сейчас нет на сервере или он не в сети.');
  return { id: g.id, name: g.name, memberCount: g.memberCount ?? null, icon: typeof g.iconURL === 'function' ? g.iconURL({ size: 256 }) : null };
}

async function member(guildId, userId) {
  if (!SNOW.test(String(userId || ''))) throw new ApiError(400, 'user', 'ID участника — число Discord.');
  const { MemberProfile } = db();
  const p = await MemberProfile.findOne({ where: { guildId, userId: String(userId) }, raw: true });
  if (!p) return { userId: String(userId), found: false, level: 0, xp: 0, chatLevel: 0, voiceLevel: 0, coins: 0, crystals: 0, rank: null };
  const rank = (await MemberProfile.count({ where: { guildId, xp: { [Op.gt]: p.xp } } })) + 1;
  const { levelFromXp } = require('./leveling');
  return { userId: p.userId, found: true, level: p.level, xp: Number(p.xp), chatLevel: levelFromXp(p.chatXp), voiceLevel: levelFromXp(p.voiceXp), coins: Number(p.balance || 0), crystals: Number(p.crystals || 0), rank };
}

/**
 * A member found by an outside account linked on /me (bot/modules/identity.js). Answers only when the person turned
 * «show to servers» on and is a member of this key's server; otherwise the same «not found», so nothing leaks.
 */
async function byLink(client, guildId, provider, externalId) {
  const id = require('./identity');
  if (!id.KINDS.includes(String(provider))) throw new ApiError(400, 'provider', `Сервис — один из: ${id.KINDS.join(', ')}.`);
  const guild = client?.guilds?.cache?.get(guildId);
  if (!guild) throw new ApiError(503, 'offline', 'Бот сейчас не в сети. Попробуйте позже.');
  const started = Date.now();
  const link = await id.findShared(provider, externalId);
  const inGuild = link ? guild.members.cache?.get(link.userId) || await guild.members.fetch(link.userId).catch(() => null) : null;
  if (!link || !inGuild) {
    // a linked account costs a request to Discord, an unlinked one does not: without the wait the time of the answer
    // told a key of any server that the account is linked by someone
    await new Promise((r) => { setTimeout(r, Math.max(0, NOT_FOUND_MS - (Date.now() - started))); });
    throw new ApiError(404, 'not_found', 'Участник с таким аккаунтом не найден или скрыл привязку.');
  }
  return { ...(await member(guildId, link.userId)), links: await id.sharedOf(link.userId) };
}

async function leaderboard(guildId, { track = 'total', limit = 10 } = {}) {
  const tr = ['total', 'chat', 'voice'].includes(track) ? track : 'total';
  const n = Math.min(50, Math.max(1, Math.trunc(Number(limit)) || 10));
  const { getLeaderboard, levelFromXp } = require('./leveling');
  const rows = await getLeaderboard(guildId, n, tr);
  return rows.map((p, i) => {
    const xp = Number(tr === 'chat' ? p.chatXp : tr === 'voice' ? p.voiceXp : p.xp);
    return { rank: i + 1, userId: p.userId, level: tr === 'total' ? p.level : levelFromXp(xp), xp };
  });
}

const dayStart = (now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
/** Coins moved by the key today (UTC), a sum of |amount| from the economy journal. */
async function movedToday(key, now = new Date(), transaction) {
  const [row] = await db().sequelize.query(
    'SELECT COALESCE(SUM(ABS(amount)), 0) AS n FROM economy_tx WHERE guildId = ? AND kind = ? AND otherId = ? AND createdAt >= ?',
    { transaction, replacements: [key.guildId, 'api', `api:${key.id}`, dayStart(now)], type: require('sequelize').QueryTypes.SELECT }
  );
  return Number(row?.n || 0);
}

/**
 * Coins in (amount > 0) or out (amount < 0) for a member. { amount, reason, idempotencyKey }.
 * A repeated idempotencyKey answers with the first result and changes nothing.
 */
async function moveCoins(key, userId, body = {}, now = new Date()) {
  need(key, 'economy.write');
  if (!SNOW.test(String(userId || ''))) throw new ApiError(400, 'user', 'ID участника — число Discord.');
  const opKey = String(body.idempotencyKey ?? '').trim();
  if (!/^[A-Za-z0-9._:-]{8,80}$/.test(opKey)) throw new ApiError(400, 'idempotency', 'Нужен idempotencyKey: 8–80 символов (буквы, цифры, . _ : -), свой для каждой операции.');
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > MAX_OP) throw new ApiError(400, 'amount', `amount — целое число, не 0, по модулю до ${MAX_OP.toLocaleString('ru-RU')}.`);
  const reason = String(body.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const { ApiKey, ApiKeyOp, inTransaction } = db();
  return inTransaction(async (transaction) => {
    const current = await ApiKey.findOne({ where: { id: key.id, guildId: key.guildId }, transaction });
    if (!current) throw new ApiError(401, 'bad_key', 'Ключ API неверный или отозван.');
    if (current.expiresAt && new Date(current.expiresAt) <= now) throw new ApiError(401, 'expired', 'Срок действия ключа API истёк.');
    current.scopeList = scopesOf(current);
    need(current, 'economy.write');
    const seen = await ApiKeyOp.findOne({ where: { keyId: key.id, opKey }, transaction });
    if (seen) {
      const first = JSON.parse(seen.response);
      if (first.userId !== String(userId) || first.amount !== amount) throw new ApiError(409, 'idempotency', 'Этот idempotencyKey уже использован для другого участника или суммы.');
      return { ...first, repeated: true };
    }
    const used = await movedToday(current, now, transaction);
    if (used + Math.abs(amount) > current.dailyLimit) throw new ApiError(429, 'daily', `Дневной лимит ключа — ${current.dailyLimit.toLocaleString('ru-RU')} монет, сегодня уже ${used.toLocaleString('ru-RU')}.`);
    const ledger = require('./econ/ledger');
    const meta = { otherId: `api:${key.id}`, note: `${key.name}${reason ? `: ${reason}` : ''}` };
    const after = amount > 0
      ? await ledger.give(key.guildId, String(userId), 'balance', amount, 'api', meta, transaction)
      : await ledger.take(key.guildId, String(userId), 'balance', -amount, 'api', meta, transaction);
    if (after === null) throw new ApiError(409, 'funds', 'У участника не хватает монет.');
    const result = { userId: String(userId), amount, balance: Number(after) };
    await ApiKeyOp.create({ keyId: key.id, opKey, response: JSON.stringify(result) }, { transaction });
    return result;
  });
}

/** Old idempotency records go (called once a day by the cleaning job). */
async function sweep(now = new Date()) {
  return db().ApiKeyOp.destroy({ where: { createdAt: { [Op.lt]: new Date(now.getTime() - OPS_KEEP_DAYS * 86_400_000) } } });
}

module.exports = {
  byLink, ApiError, SCOPES, MAX_FREE, MAX_SP, PER_MINUTE, MAX_OP, DAILY_MAX, EXPIRY_DAYS, limitFor, clean, create, update, revoke, authenticate, need, guildInfo, member, leaderboard, movedToday, moveCoins, sweep, scopesOf, flushUsage, _reset: () => { fails.clear(); minute.clear(); } };
