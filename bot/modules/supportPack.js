// Support Pack: a person's paid status on the platform «Сообщества DARK». It is bought by the month — for rubles
// (Platega, bot/modules/rubShop.js: orders 'sp_month' and 'sp_year') or, after months paid in rubles, for DARK Coins —
// and never renews by itself: nothing is charged without the person paying again.
// What it gives (bot/modules/communityAds.js) to the servers in the catalog that the person owns: promotion up to 90 %
// instead of 65 %, the tariffs «Партнёр» and «Витрина», up to six categories with their own market each, and a little
// priority in other servers' showcases. When it ends the person is «Support Alumni» for good; his plans work as without it
// and are whole again if he returns within 90 days (after that they are cut down: communityAds.lapse).
// Support Pack+ (SP+) is the higher level, inside Support Pack (its months are SP months too, plusUntil ≤ until): promotion
// up to 100 %, up to ten categories, a markup on paid shows in the owner's showcases, SP-tags of higher levels and a vote
// on new SP-tags (bot/modules/spTags.js), its own badge. Orders 'spp_month' and 'spp_year'.
const { Op } = require('sequelize');
const { AsyncLocalStorage } = require('async_hooks');
// «Смотреть как» of the platform's owners (web/middleware/viewAs.js): inside one GET request every owner is shown as
// 'none' | 'active' | 'alumni'. Only reading goes through it; nothing is written with it.
const viewAs = new AsyncLocalStorage();
const forced = () => viewAs.getStore()?.sp || null;

class SupportError extends Error {}
const db = () => require('../../db');
const coins = () => require('./darkCoins');

const MONTH = 30 * 86400000;
const RETURN_DAYS = 90;
const DEFAULTS = { rubTrial: 99, rubMonth: 199, rubYear: 1990, coinMonth: 400, coinRatio: 2, rubPlusMonth: 399, rubPlusYear: 3990, coinPlusMonth: 800 };
const LIMITS = { rubTrial: [0, 10000], rubMonth: [1, 10000], rubYear: [1, 10000], coinMonth: [1, 1_000_000], coinRatio: [0, 12], rubPlusMonth: [1, 20000], rubPlusYear: [1, 20000], coinPlusMonth: [1, 2_000_000] };
const PACKAGES = {
  sp_month: { months: 1, key: 'rubMonth', title: 'Support Pack на месяц' },
  sp_year: { months: 12, key: 'rubYear', title: 'Support Pack на год' },
  spp_month: { months: 1, key: 'rubPlusMonth', title: 'Support Pack+ на месяц', plus: true },
  spp_year: { months: 12, key: 'rubPlusYear', title: 'Support Pack+ на год', plus: true }
};

async function settings(transaction = null) {
  const row = await db().PlatformSetting.findOne({ where: { key: 'support_pack' }, transaction });
  let saved = {}; try { saved = JSON.parse(row?.value || '{}'); } catch { /* defaults */ }
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) { const n = Math.trunc(Number(saved[k])); out[k] = Number.isFinite(n) && n >= LIMITS[k][0] && n <= LIMITS[k][1] ? n : v; }
  return out;
}
async function setSettings(actorId, values = {}) {
  if (!coins().isPlatformOwner(actorId)) throw new SupportError('Это может только владелец платформы.');
  const cur = await settings();
  for (const k of Object.keys(DEFAULTS)) {
    if (values[k] === undefined || values[k] === '') continue;
    const n = Math.trunc(Number(values[k]));
    if (!(n >= LIMITS[k][0] && n <= LIMITS[k][1])) throw new SupportError(`Support Pack: число вне пределов (${LIMITS[k][0]}–${LIMITS[k][1]}).`);
    cur[k] = n;
  }
  await db().PlatformSetting.upsert({ key: 'support_pack', value: JSON.stringify(cur) });
  return cur;
}

const activeRow = (row, now = new Date()) => Boolean(row && new Date(row.until) > now);
const plusRow = (row, now = new Date()) => Boolean(row?.plusUntil && new Date(row.plusUntil) > now && activeRow(row, now));
const coinMonthsLeft = (row, ratio) => ratio ? Math.max(0, Math.floor((row?.rubMonths ?? 0) / ratio) - (row?.coinMonths ?? 0)) : Infinity;

/** { active, alumni, until, since, rubMonths, coinMonths, coinsLeft } — coinsLeft: months that may be paid with coins now. */
async function status(userId, now = new Date()) {
  const f = forced();
  if (f) return fakeStatus(f, now);
  const row = userId ? await db().SupportPack.findOne({ where: { userId: String(userId) } }) : null;
  const s = await settings();
  if (!row) return { active: false, plus: false, alumni: false, until: null, plusUntil: null, since: null, rubMonths: 0, coinMonths: 0, coinsLeft: s.coinRatio ? 0 : Infinity };
  const coinsLeft = coinMonthsLeft(row, s.coinRatio);
  return { active: activeRow(row, now), plus: plusRow(row, now), alumni: !activeRow(row, now), until: row.until, plusUntil: plusRow(row, now) ? row.plusUntil : null, since: row.startedAt, rubMonths: row.rubMonths, coinMonths: row.coinMonths, grantMonths: row.grantMonths, coinsLeft };
}
function fakeStatus(f, now) {
  const at = (days) => new Date(now.getTime() + days * 86400000);
  if (f === 'active' || f === 'plus') return { active: true, plus: f === 'plus', alumni: false, until: at(20), plusUntil: f === 'plus' ? at(20) : null, since: at(-40), rubMonths: 2, coinMonths: 0, grantMonths: 0, coinsLeft: 1, simulated: true };
  if (f === 'alumni') return { active: false, plus: false, alumni: true, until: at(-10), plusUntil: null, since: at(-70), rubMonths: 2, coinMonths: 0, grantMonths: 0, coinsLeft: 1, simulated: true };
  return { active: false, plus: false, alumni: false, until: null, plusUntil: null, since: null, rubMonths: 0, coinMonths: 0, grantMonths: 0, coinsLeft: 0, simulated: true };
}
async function isActive(userId, now = new Date()) { if (forced()) return ['active', 'plus'].includes(forced()); return activeRow(await db().SupportPack.findOne({ where: { userId: String(userId) } }), now); }
async function isPlus(userId, now = new Date()) { if (forced()) return forced() === 'plus'; return plusRow(await db().SupportPack.findOne({ where: { userId: String(userId) } }), now); }
/** Map userId → 'plus' | 'active' | 'alumni' for many people at once (one query). */
async function tiersOf(userIds, now = new Date()) {
  const ids = [...new Set(userIds.filter(Boolean).map(String))];
  if (forced()) return new Map(forced() === 'none' ? [] : ids.map((id) => [id, forced()]));
  const rows = ids.length ? await db().SupportPack.findAll({ where: { userId: { [Op.in]: ids } }, raw: true }) : [];
  return new Map(rows.map((r) => [r.userId, plusRow(r, now) ? 'plus' : activeRow(r, now) ? 'active' : 'alumni']));
}

// Does a server's owner have Support Pack (or SP+) now? For the extended AI models a server may choose (textAi.js,
// imageVit.js, imageClip.js): asked on every message, so kept per owner for 10 minutes; the panel asks fresh, so a
// just-bought Support Pack shows at once.
const OWNER_TTL = 10 * 60_000;
const ownerCache = new Map();
async function ownerHasSp(ownerId, { fresh = false, now = Date.now() } = {}) {
  if (!ownerId) return false;
  const c = ownerCache.get(String(ownerId));
  if (!fresh && c && now - c.at < OWNER_TTL) return c.ok;
  let ok = false;
  try { ok = ['active', 'plus'].includes((await tiersOf([ownerId])).get(String(ownerId))); } catch { ok = false; }
  if (ownerCache.size > 5000) ownerCache.clear();
  ownerCache.set(String(ownerId), { ok, at: now });
  return ok;
}

/**
 * Adds months (negative: takes them back, for a chargeback). Starts from now when it had ended. Inside `t` when given.
 * plus: the months are SP+ months — they extend Support Pack and SP+ together (SP+ never outlives Support Pack).
 */
async function extend(userId, months, source, t = null, now = new Date(), { plus = false } = {}) {
  if (!t) return db().inTransaction((transaction) => extend(userId, months, source, transaction, now, { plus }));
  const { SupportPack } = db();
  const m = Math.trunc(Number(months));
  if (!Number.isSafeInteger(m) || m === 0) throw new SupportError('Неверный срок.');
  const field = { rub: 'rubMonths', coins: 'coinMonths', grant: 'grantMonths' }[source];
  if (!field) throw new SupportError('Неверный источник.');
  let row = await SupportPack.findOne({ where: { userId: String(userId) }, transaction: t });
  const was = row ? new Date(row.until) : null;
  if (!row) {
    if (m < 0) return null;
    const until = new Date(now.getTime() + m * MONTH);
    row = await SupportPack.create({ userId: String(userId), until, plusUntil: plus ? until : null, startedAt: now, [field]: m, lastSource: source }, { transaction: t });
  } else {
    const base = m > 0 && was < now ? now : was;
    const fields = { until: new Date(base.getTime() + m * MONTH), [field]: Math.max(0, row[field] + m), lastSource: source, startedAt: m > 0 && was < now ? now : row.startedAt };
    if (plus) {
      const p = row.plusUntil ? new Date(row.plusUntil) : null;
      const pBase = m > 0 && (!p || p < now) ? now : (p || now);
      fields.plusUntil = new Date(Math.min(pBase.getTime() + m * MONTH, fields.until.getTime()));
    } else if (m < 0 && row.plusUntil && new Date(row.plusUntil) > fields.until) fields.plusUntil = fields.until; // SP+ ends with Support Pack
    await row.update(fields, { transaction: t });
  }
  return row;
}

/** One month for DARK Coins of the person's own wallet, when his months in rubles allow it. opKey: one form, one month. plus: of SP+. */
async function buyWithCoins(userId, opKey, { plus = false } = {}) {
  const { inTransaction, DarkCoinTx, SupportPack } = db();
  const wallet = String(userId);
  const paymentKey = `sp:${wallet}:${opKey}`;
  return inTransaction(async (t) => {
    if (await DarkCoinTx.findOne({ where: { opKey: paymentKey, userId: wallet }, transaction: t })) return { duplicate: true };
    const s = await settings(t);
    const row = await SupportPack.findOne({ where: { userId: wallet }, transaction: t });
    if (coinMonthsLeft(row, s.coinRatio) < 1) throw new SupportError(`За DARK Coins можно продлить один месяц на каждые ${s.coinRatio} мес., оплаченных рублями. Сейчас — нельзя.`);
    const { duplicate } = await coins().charge(wallet, plus ? s.coinPlusMonth : s.coinMonth, { kind: 'sp', opKey: paymentKey, note: plus ? 'Support Pack+ на месяц' : 'Support Pack на месяц' }, t);
    if (duplicate) return { duplicate: true };
    await extend(userId, 1, 'coins', t, new Date(), { plus });
    return { duplicate: false };
  });
}

/** The platform owner gives months (systematic recognition, a prize). plus: months of SP+. */
async function grant(actorId, userId, months, { plus = false } = {}) {
  if (!coins().isPlatformOwner(actorId)) throw new SupportError('Это может только владелец платформы.');
  if (!/^\d{15,25}$/.test(String(userId || ''))) throw new SupportError('Неверный ID пользователя.');
  const m = Math.trunc(Number(months));
  if (!(m >= 1 && m <= 24)) throw new SupportError('Срок — от 1 до 24 месяцев.');
  return extend(String(userId), m, 'grant', null, new Date(), { plus });
}

/** For rubShop: what an order of Support Pack costs. */
/**
 * The trial: the first month of Support Pack at the price rubTrial (0 — no trial), once per account — only for one who never
 * had Support Pack (no row: neither paid, nor for coins, nor granted) and never paid an order for it.
 */
async function trialFor(userId, s = null) {
  if (!userId) return false;
  s = s || await settings();
  if (!(s.rubTrial > 0) || s.rubTrial >= s.rubMonth) return false;
  const { SupportPack, RubOrder } = db();
  if (await SupportPack.findOne({ where: { userId: String(userId) } })) return false;
  return !(await RubOrder.findOne({ where: { userId: String(userId), packageKey: Object.keys(PACKAGES), status: 'paid' } }));
}
/** The price of a term for this person: { packageKey, coins: 0, amount, months, title, trial } (null: not a Support Pack term). */
async function quote(pkg, userId = null) {
  const p = PACKAGES[pkg];
  if (!p) return null;
  const s = await settings();
  if (pkg === 'sp_month' && await trialFor(userId, s)) return { packageKey: pkg, coins: 0, amount: s.rubTrial, months: 1, title: 'Support Pack на месяц (первый месяц)', trial: true };
  return { packageKey: pkg, coins: 0, amount: s[p.key], months: p.months, title: p.title };
}
const isPackage = (key) => Boolean(PACKAGES[key]);
const monthsOf = (key) => PACKAGES[key]?.months || 0;
const isPlusPackage = (key) => Boolean(PACKAGES[key]?.plus);

// ---- the reminder before the end: Support Pack never renews by itself, so its owner is told REMIND_DAYS days before ----
const REMIND_DAYS = 3;
/** Ends within REMIND_DAYS days (for the notices of the panel): { days, until } or null. */
function endingSoon(st, now = new Date()) {
  if (!st?.active || !st.until) return null;
  const left = new Date(st.until) - now;
  if (!(left > 0) || left > REMIND_DAYS * 86400000) return null;
  return { days: Math.max(1, Math.ceil(left / 86400000)), until: st.until };
}
/**
 * One private message per end date to owners whose Support Pack ends within REMIND_DAYS days (an optional message: not to
 * those who turned such messages off). Returns how many were reminded. Called by the DARK Coins scheduler.
 */
async function remindEnding(client, now = new Date()) {
  if (!client?.users?.fetch) return 0;
  return require('../utils/lock').withLock('support-pack:reminders', () => remindOwners(client, now));
}

async function remindOwners(client, now) {
  const { SupportPack } = db();
  const where = {
    until: { [Op.gt]: now, [Op.lte]: new Date(now.getTime() + REMIND_DAYS * 86400000) },
    [Op.or]: [{ remindedUntil: null }, { remindedUntil: { [Op.ne]: db().sequelize.col('until') } }]
  };
  const base = (process.env.WEB_BASE_URL || '').replace(/\/+$/, '');
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const components = /^https?:\/\//.test(base) ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Продлить Support Pack').setURL(`${base}/support-pack#buy`))] : [];
  let after = 0;
  let n = 0;
  while (true) {
    const rows = await SupportPack.findAll({ where: { ...where, id: { [Op.gt]: after } }, order: [['id', 'ASC']], limit: 200 });
    if (!rows.length) return n;
    for (const row of rows) {
      after = row.id;
      const user = await client.users.fetch(row.userId).catch(() => null);
      if (!user) continue;
      const left = Math.max(1, Math.ceil((new Date(row.until) - now) / 86400000));
      const sent = await require('./userData').sendOptionalDm(user, {
        content: `Ваш Support Pack заканчивается через ${require('../../shared/plural').count(left, 'day', 'ru')} — ${require('../../shared/time').fmtDate(row.until, 'num')}. Он не продлевается сам: чтобы продвижение и SP-функции серверов продолжились, продлите его на сайте.`,
        components
      });
      if (sent) {
        await SupportPack.update({ remindedUntil: row.until }, { where: { id: row.id, until: row.until } });
        n++;
      }
    }
  }
}

module.exports = { ownerHasSp, ownerCache, REMIND_DAYS, endingSoon, remindEnding, viewAs, SupportError, DEFAULTS, PACKAGES, RETURN_DAYS, MONTH, settings, setSettings, status, isActive, isPlus, tiersOf, extend, buyWithCoins, grant, quote, trialFor, isPackage, isPlusPackage, monthsOf };
