// «Обмен рекламой» of «Сообщества DARK»: servers of the catalog advertise each other. A server with a plan (a tariff) is a
// HOST: the bot posts other servers of the categories it chose in its channel. Any published server can be an ADVERTISER:
//   — the free market: shown for exchange credit, earned by hosting others (credit is worth DARK Coins but is not coins:
//     it can't be sent or spent on anything else, so the free market prints no money);
//   — the paid market: shown for DARK Coins of the server's wallet, at most its budget a day.
// The advertiser pays only for a person who pressed «Присоединиться» under its ad and really joined (charged when the bot
// sees the join). After the waiting time (holdHours of the platform) the host is paid if the person stayed — a share
// that grows with the quality of the host's plan — and the advertiser gets everything back if he left.
//
// Two independent numbers of every server (scored every 6 hours):
//   Q — the quality of its plan as a host (people it brings stay, its ads are pressed, its categories fit it, it gives
//       to the free market at least what it takes, nobody presses its own ads): the host's share of each payment;
//   D — the promotion deficit: its own ads are shown with weight (1 − D). D falls with Q and with V, the system value of
//       the server (marks, votes, whether the people its ads bring stay). Without Support Pack D is at least FLOOR.
//
// Support Pack of the server's OWNER (bot/modules/supportPack.js) gives: D down to FLOOR_SP, the tariffs «Партнёр» and
// «Витрина», up to six categories with their own market each (fine tuning), and a little priority (×SP_WEIGHT) in the
// showcases. While it is off the plan works as without it (an SP tariff as «Стандарт», the first three categories, both
// markets) and nothing is lost; after RETURN_DAYS without it the plan is cut down to that for good.
//
// Support Pack+ (SP+) of the owner adds: D down to FLOOR_PLUS (promotion up to 100 %), up to MAX_CATS_PLUS categories, a
// little more priority (×PLUS_WEIGHT) and a markup (0–MAX_MARKUP %) on paid shows in its own showcases: the price there is
// paidPrice × (1 + markup), and the host's share grows with it.
// The paid market has bids: an advertiser pays at most its bid per join (no bid — the platform's price), so a host with a
// markup shows only those who agree to pay it. In the SP tariffs («Партнёр», «Витрина») the paid places are an auction
// once AUCTION_MIN advertisers compete for them: places go by bid × (0.5 + V) and each pays just enough to beat the next one
// (never less than the host's price, never more than its bid). The price of each shown ad is kept with the showcase.
const { Op } = require('sequelize');

class AdError extends Error {}
const db = () => require('../../db');
const coins = () => require('./darkCoins');
const cm = () => require('./communities');
const client = () => require('../../web/botBridge').getClient();
const logger = () => require('../utils/logger');
const sp = () => require('./supportPack');
const { fmtNum } = require('../../shared/time');

const TARIFFS = {
  off: { key: 'off', label: 'Выключено', slots: 0, everyHours: 0, sellPaid: false, desc: 'Бот не показывает другие серверы. Купить показы своего сервера за DARK Coins можно и так.' },
  exchange: { key: 'exchange', label: 'Обмен', slots: 1, everyHours: 24, sellPaid: false, desc: 'Раз в сутки — один сервер из бесплатного рынка. За каждого, кто перешёл и остался, — кредит обмена на показы вашего сервера.' },
  standard: { key: 'standard', label: 'Стандарт', slots: 2, everyHours: 12, sellPaid: true, desc: 'Два раза в сутки — два сервера: один оплаченный DARK Coins, один из обмена. Платные показы приносят монеты в кошелёк сервера.' },
  partner: { key: 'partner', label: 'Партнёр', slots: 3, everyHours: 8, sellPaid: true, sp: true, desc: 'Три раза в сутки — три сервера, платные и из обмена вперемешку. Только с Support Pack.' },
  showcase: { key: 'showcase', label: 'Витрина', slots: 5, everyHours: 6, sellPaid: true, sp: true, desc: 'Четыре раза в сутки — пять серверов: для каналов, где реклама — главное. Только с Support Pack.' }
};
const DEFAULTS = { paidPrice: 30, freePrice: 20, starterCredit: 60, hostDailyCap: 50 };
const LIMITS = { paidPrice: [1, 100000], freePrice: [1, 100000], starterCredit: [0, 100000], hostDailyCap: [1, 10000] };
const FLOOR = 0.35; // the lowest deficit without Support Pack
const FLOOR_SP = 0.1; // … and with it
const FLOOR_PLUS = 0; // … and with Support Pack+
const SP_WEIGHT = 1.25; // an advertiser whose owner has Support Pack
const PLUS_WEIGHT = 1.4; // … Support Pack+
const MAX_MARKUP = 50; // %, SP+ hosts
const AUCTION_MIN = 3; // advertisers that make the paid places of an SP tariff an auction
const BASE = 0.6;
const CLICK_TTL = 24 * 3600 * 1000; // a press counts if he joins within a day
const WINDOW_DAYS = 14;
const SCORE_EVERY = 6 * 3600 * 1000;
const MAX_CATS = 3;
const MAX_CATS_SP = 6;
const MAX_CATS_PLUS = 10;
const MODES = ['both', 'free', 'paid'];

const today = (d = new Date()) => new Date(d).toISOString().slice(0, 10);
const dayStart = (d = new Date()) => new Date(`${today(d)}T00:00:00Z`);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r2 = (x) => Math.round(x * 100) / 100;
let rand = Math.random;

// ---- the platform's prices ----
async function settings() {
  const row = await db().PlatformSetting.findOne({ where: { key: 'ads' } });
  let saved = {}; try { saved = JSON.parse(row?.value || '{}'); } catch { /* defaults */ }
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) { const n = Math.trunc(Number(saved[k])); out[k] = Number.isFinite(n) && n >= LIMITS[k][0] && n <= LIMITS[k][1] ? n : v; }
  return out;
}
async function setSettings(actorId, values = {}) {
  if (!coins().isPlatformOwner(actorId)) throw new AdError('Это может только владелец платформы.');
  const cur = await settings();
  for (const k of Object.keys(DEFAULTS)) {
    if (values[k] === undefined || values[k] === '') continue;
    const n = Math.trunc(Number(values[k]));
    if (!(n >= LIMITS[k][0] && n <= LIMITS[k][1])) throw new AdError(`Обмен рекламой: число вне пределов (${LIMITS[k][0]}–${LIMITS[k][1]}).`);
    cur[k] = n;
  }
  await db().PlatformSetting.upsert({ key: 'ads', value: JSON.stringify(cur) });
  return cur;
}

// ---- the plan, saved from the panel ----
const catsOf = (v) => cm().listOf(v).filter((k) => cm().CATEGORY[k]);
// The owner's level: null (none), 'active' (Support Pack) or 'plus' (Support Pack+). `true` / `false` are read as 'active' / null.
const levelOf = (v) => (v === 'plus' ? 'plus' : v === true || v === 'active' ? 'active' : null);
const maxCatsOf = (lvl) => ({ plus: MAX_CATS_PLUS, active: MAX_CATS_SP })[levelOf(lvl)] || MAX_CATS;
const floorOf = (lvl) => ({ plus: FLOOR_PLUS, active: FLOOR_SP })[levelOf(lvl)] ?? FLOOR;
/** The categories a host shows: its own choice, else its server's; without Support Pack the first three. */
const shownCats = (plan, c, lvl = 'plus') => { const own = catsOf(plan?.categories); return (own.length ? own : catsOf(c?.categories)).slice(0, maxCatsOf(lvl)); };
/** What a paid join costs on this host: the platform's price, with the markup of an SP+ host. */
const hostPrice = (hostPlan, s, lvl) => Math.round(s.paidPrice * (1 + (levelOf(lvl) === 'plus' ? clamp(Math.trunc(hostPlan?.markup || 0), 0, MAX_MARKUP) : 0) / 100));
/** The most an advertiser pays for a join: its bid, else the platform's price. */
const maxBid = (plan, s) => Math.max(s.paidPrice, Math.trunc(plan?.bid || 0));
function modesOf(plan) { let m = {}; try { m = JSON.parse(plan?.modes || '{}') || {}; } catch { /* none */ } return Object.fromEntries(Object.entries(m).filter(([k, v]) => cm().CATEGORY[k] && MODES.includes(v))); }
/** The tariff a plan works with now: an SP tariff works as «Стандарт» while its owner has no Support Pack. */
const tariffOf = (plan, withSp) => { const t = TARIFFS[plan?.tariff] || TARIFFS.off; return t.sp && !withSp ? TARIFFS.standard : t; };

function checkChannel(guildId, channelId) {
  const g = client()?.guilds?.cache?.get(String(guildId));
  if (!g) return null; // the bot is not on it (or not started): checked again when posting
  const ch = g.channels?.cache?.get(String(channelId));
  if (!ch || !ch.send) throw new AdError('Канал не найден — выберите текстовый канал этого сервера.');
  const me = g.members?.me;
  const perms = me && ch.permissionsFor ? ch.permissionsFor(me) : null;
  if (perms && !['ViewChannel', 'SendMessages', 'EmbedLinks'].every((p) => perms.has(p))) throw new AdError('У бота нет прав в этом канале: нужны «Просматривать канал», «Отправлять сообщения» и «Встраивать ссылки».');
  return ch;
}

async function planOf(communityId) { return db().PromoPlan.findOne({ where: { communityId } }); }

/** Saves the server's plan: the tariff, the channel, the categories it shows, and how it buys shows of itself. */
async function savePlan(guildId, actorId, body = {}) {
  const { Community, PromoPlan } = db();
  const c = await Community.findOne({ where: { guildId: String(guildId) } });
  if (!c) throw new AdError('Сначала добавьте сервер в каталог.');
  const tariff = TARIFFS[body.tariff] ? String(body.tariff) : 'off';
  const lvl = levelOf((await sp().tiersOf([c.ownerId])).get(String(c.ownerId)));
  const withSp = Boolean(lvl);
  if (TARIFFS[tariff].sp && !withSp) throw new AdError(`Тариф «${TARIFFS[tariff].label}» — только с Support Pack владельца сервера.`);
  const budget = Math.trunc(Number(body.buyBudget || 0));
  if (!(budget >= 0 && budget <= 1_000_000)) throw new AdError('Бюджет в день — от 0 до 1 000 000 DARK Coins.');
  if ((tariff !== 'off' || budget > 0) && c.status !== 'published') throw new AdError('Обмен рекламой работает, когда карточка сервера опубликована в каталоге.');
  const channelId = /^\d{15,25}$/.test(String(body.channelId || '')) ? String(body.channelId) : null;
  if (tariff !== 'off') {
    if (!channelId) throw new AdError('Выберите канал, где бот будет показывать другие серверы.');
    checkChannel(guildId, channelId);
  }
  const picked = [...new Set([].concat(body.categories || []).map(String).filter((k) => cm().CATEGORY[k]))];
  if (picked.length > maxCatsOf(lvl)) throw new AdError(lvl === 'plus' ? 'Категорий для показа — не больше десяти.' : withSp ? 'Категорий для показа — не больше шести (с Support Pack+ — до десяти).' : 'Категорий для показа — не больше трёх (с Support Pack — до шести).');
  // SP+: a markup on paid shows here; the bid: the most this server pays for a join from an ad
  const markup = body.markup === undefined || body.markup === '' ? null : Math.trunc(Number(body.markup));
  if (markup !== null && !(markup >= 0 && markup <= MAX_MARKUP)) throw new AdError(`Наценка — от 0 до ${MAX_MARKUP} %.`);
  if (markup && lvl !== 'plus') throw new AdError('Наценка на показы — только с Support Pack+.');
  const bidRaw = body.bid === undefined || body.bid === '' ? null : Math.trunc(Number(body.bid));
  if (bidRaw !== null && !(bidRaw >= 0 && bidRaw <= 100000)) throw new AdError('Ставка за вход — от 0 до 100 000 DARK Coins.');
  // fine tuning (Support Pack): the market of each category; «both» is not stored
  const modes = {};
  if (withSp) for (const k of picked) { const m = String(body[`mode_${k}`] || 'both'); if (m !== 'both' && MODES.includes(m)) modes[k] = m; }
  const s = await settings();
  const [plan] = await PromoPlan.findOrCreate({ where: { communityId: c.id }, defaults: { guildId: c.guildId } });
  const was = plan.tariff;
  if (bidRaw !== null && bidRaw > 0 && bidRaw < s.paidPrice) throw new AdError(`Ставка за вход — не меньше цены платформы: ${s.paidPrice} DARK Coins (0 — по цене платформы).`);
  const fields = { tariff, channelId, categories: picked.join(',') || null, modes: withSp ? (Object.keys(modes).length ? JSON.stringify(modes) : null) : plan.modes, markup: lvl === 'plus' ? (markup ?? plan.markup ?? 0) : (plan.markup || 0), bid: bidRaw === null ? plan.bid : (bidRaw || null), buyFree: body.buyFree === 'on' || body.buyFree === true || body.buyFree === '1', buyBudget: budget, updatedBy: actorId ? String(actorId) : null, lastError: null };
  if (tariff !== 'off' && was === 'off') fields.lastPostAt = null; // the first showcase at the next round (≤ 10 min)
  if (tariff === 'off' && was !== 'off') await removePost(plan);
  if (tariff !== 'off' && !plan.starterGiven) { fields.starterGiven = true; fields.credit = plan.credit + s.starterCredit; } // once: a start for the free market
  await plan.update(fields);
  await scoreOne(plan, c, new Date(), lvl).catch((err) => logger().warn(`Ads score failed: ${err.message}`));
  return plan;
}

// ---- statistics ----
const STAT_FIELDS = ['hostPosts', 'hostShows', 'hostClicks', 'hostRefused', 'adShows', 'adClicks'];
async function count(communityId, field, n = 1, d = new Date()) {
  if (!STAT_FIELDS.includes(field)) return;
  await db().sequelize.query(`INSERT INTO promo_stats (communityId, day, ${field}) VALUES (?, ?, ?) ON CONFLICT (communityId, day) DO UPDATE SET ${field} = ${field} + ?`, { replacements: [communityId, today(d), n, n] });
}
async function statSums(communityId, days = WINDOW_DAYS, now = new Date()) {
  const rows = await db().PromoStat.findAll({ where: { communityId, day: { [Op.gte]: today(new Date(now.getTime() - (days - 1) * 86400000)) } }, raw: true });
  const out = Object.fromEntries(STAT_FIELDS.map((f) => [f, 0]));
  for (const r of rows) for (const f of STAT_FIELDS) out[f] += r[f] || 0;
  return out;
}

// ---- who may be shown ----
/** DARK Coins of the paid market a server spent today (charged joins). */
async function spentToday(communityId, now = new Date()) {
  return Number(await db().PromoJoin.sum('price', { where: { targetId: communityId, market: 'paid', status: { [Op.in]: ['joined', 'settled'] }, joinedAt: { [Op.gte]: dayStart(now) } } }) || 0);
}

/** The advertisers of a market that a host may show, with their weights. */
async function candidates(host, hostPlan, market, ctx, now = new Date()) {
  const hostLvl = ctx.level(host.ownerId);
  const hostSp = Boolean(hostLvl);
  const all = shownCats(hostPlan, host, hostLvl);
  const price = market === 'paid' ? hostPrice(hostPlan, ctx.s, hostLvl) : ctx.s.freePrice;
  const modes = hostSp ? modesOf(hostPlan) : {};
  const cats = new Set(all.filter((k) => !modes[k] || modes[k] === market)); // fine tuning: a category of one market only
  const out = [];
  if (!cats.size) return out;
  for (const { plan, c } of ctx.plans) {
    if (c.id === host.id || c.guildId === host.guildId || String(c.ownerId) === String(host.ownerId)) continue;
    const mine = catsOf(c.categories);
    const common = mine.filter((k) => cats.has(k)).length;
    if (!common) continue;
    if (market === 'free') {
      if (!plan.buyFree || plan.tariff === 'off' || plan.credit < ctx.s.freePrice) continue;
    } else {
      if (maxBid(plan, ctx.s) < price) continue; // the host's markup is above its bid
      if (plan.buyBudget < price) continue;
      if ((await spentToday(c.id, now)) + price > plan.buyBudget) continue;
      if ((await coins().balanceOf(coins().guildWallet(c.guildId))) < price) continue;
      if (await coins().isFrozen(coins().guildWallet(c.guildId))) continue;
    }
    const d = plan.deficit ?? BASE;
    const lvl = ctx.level(c.ownerId);
    out.push({ c, plan, price, w: (1 - d) * (0.5 + common / Math.max(1, cats.size)) * (lvl === 'plus' ? PLUS_WEIGHT : lvl ? SP_WEIGHT : 1) * (ctx.tagBoost?.(c.id) || 1) });
  }
  return out;
}
function pick(list) {
  const total = list.reduce((n, x) => n + x.w, 0);
  if (!(total > 0)) return null;
  let r = rand() * total;
  for (const x of list) { r -= x.w; if (r <= 0) return x; }
  return list[list.length - 1];
}

async function context() {
  const { PromoPlan, Community } = db();
  const plans = await PromoPlan.findAll();
  const ids = plans.map((p) => p.communityId);
  const comms = ids.length ? await Community.findAll({ where: { id: { [Op.in]: ids }, status: 'published' }, raw: true }) : [];
  const byId = new Map(comms.filter((c) => !cm().adultServer(c.guildId)).map((c) => [c.id, c]));
  const tiers = await sp().tiersOf(comms.map((c) => c.ownerId));
  const withSp = new Set([...tiers].filter(([, v]) => v === 'active' || v === 'plus').map(([k]) => k));
  const level = (ownerId) => { const v = tiers.get(String(ownerId)); return v === 'plus' ? 'plus' : v === 'active' ? 'active' : null; };
  const tagLevels = await require('./spTags').levelsByCommunity(comms.map((c) => c.id)).catch(() => new Map());
  const tagBoost = (id) => 1 + 0.05 * (tagLevels.get(id) || 0); // a server with SP-tags of higher levels a little more often
  return { s: await settings(), sp: withSp, level, tagBoost, plans: plans.filter((p) => byId.has(p.communityId)).map((plan) => ({ plan, c: byId.get(plan.communityId) })) };
}

// ---- the showcase in the host's channel ----
async function removePost(plan) {
  if (!plan.lastMessageId || !plan.channelId) return;
  const ch = client()?.guilds?.cache?.get(plan.guildId)?.channels?.cache?.get(plan.channelId);
  await ch?.messages?.delete?.(plan.lastMessageId).catch(() => {});
}

function showcaseOf(host, ads) {
  const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const base = (process.env.WEB_BASE_URL || '').replace(/\/+$/, '');
  const embeds = ads.map(({ c, market }) => {
    const live = { ...c, ...(client()?.guilds?.cache?.get(c.guildId) ? { memberCount: client().guilds.cache.get(c.guildId).memberCount } : {}) };
    const cats = catsOf(c.categories).map((k) => cm().CATEGORY[k].label).join(' · ');
    const r = cm().rating(c);
    const e = new EmbedBuilder().setColor(0x5865f2).setTitle(String(c.name).slice(0, 100))
      .setDescription(`${String(c.shortDesc || '').slice(0, 300)}\n\n${cats}${live.memberCount ? ` · ${fmtNum(Number(live.memberCount))} участников` : ''}${r ? ` · ★ ${String(r).replace('.', ',')}` : ''}`)
      .setFooter({ text: market === 'paid' ? 'Реклама · Сообщества DARK' : 'Обмен рекламой · Сообщества DARK' });
    const icon = cm().iconUrl(c); if (icon) e.setThumbnail(icon);
    if (base) e.setURL(`${base}/communities/${c.id}`);
    return e;
  });
  const row = new ActionRowBuilder().addComponents(ads.map(({ c, market }) => new ButtonBuilder().setCustomId(`cmad:${host.id}:${c.id}:${market === 'paid' ? 'p' : 'f'}`).setLabel(`Присоединиться: ${String(c.name)}`.slice(0, 80)).setStyle(ButtonStyle.Success)));
  return { content: `**Серверы, которые стоит посмотреть** — подборка сообщества «${String(host.name).slice(0, 60)}»`, embeds, components: [row], allowedMentions: { parse: [] } };
}

/**
 * The auction of the paid places of an SP tariff: the advertisers by bid × (0.5 + V); each winner pays just enough to stay
 * ahead of the next one — at least the host's price, at most its own bid. Returns [{ x, price }] in order.
 */
function auction(list, places, floor, s) {
  const score = (x) => maxBid(x.plan, s) * (0.5 + (x.plan.value ?? 0.5));
  const sorted = [...list].sort((a, b) => score(b) - score(a) || a.c.id - b.c.id);
  const out = [];
  for (let i = 0; i < Math.min(places, sorted.length); i++) {
    const x = sorted[i]; const next = sorted[i + 1];
    const beat = next ? Math.floor(score(next) / (0.5 + (x.plan.value ?? 0.5))) + 1 : floor;
    out.push({ x, price: Math.min(maxBid(x.plan, s), Math.max(floor, beat)) });
  }
  return out;
}

/** Posts one showcase for a host now. Returns the ads shown ([] when there was nobody to show). */
async function post(plan, host, ctx, now = new Date()) {
  const lvl = ctx.level ? ctx.level(host.ownerId) : (ctx.sp.has(String(host.ownerId)) ? 'active' : null);
  const t = tariffOf(plan, Boolean(lvl));
  if (!t || !t.slots) return [];
  const g = client()?.guilds?.cache?.get(host.guildId);
  if (!g) { await plan.update({ lastPostAt: now, lastError: 'Бота нет на сервере.' }); return []; }
  let ch;
  try { ch = checkChannel(host.guildId, plan.channelId); } catch (e) { if (!(e instanceof AdError)) throw e; await plan.update({ lastPostAt: now, lastError: e.message }); return []; }
  const order = Array.from({ length: t.slots }, (_, i) => (t.sellPaid && i % 2 === 0 ? 'paid' : 'free')); // paid, free, paid…
  const pool = { free: await candidates(host, plan, 'free', ctx, now), paid: t.sellPaid ? await candidates(host, plan, 'paid', ctx, now) : [] };
  // an SP tariff with enough advertisers: the paid places go by auction, in this order
  const floor = hostPrice(plan, ctx.s, lvl);
  const won = t.sp && pool.paid.length >= AUCTION_MIN ? auction(pool.paid, order.filter((m) => m === 'paid').length, floor, ctx.s) : null;
  const ads = [];
  for (let i = 0; i < t.slots; i++) {
    const want = order[i] || 'free';
    const markets = want === 'paid' ? ['paid', 'free'] : (t.sellPaid ? ['free', 'paid'] : ['free']);
    for (const m of markets) {
      const free = (y) => !ads.some((a) => a.c.id === y.c.id);
      if (m === 'paid' && won) {
        const w = won.find((z) => free(z.x));
        if (w) { ads.push({ c: w.x.c, market: 'paid', price: w.price, auction: true }); break; }
        continue;
      }
      const x = pick(pool[m].filter(free));
      if (x) { ads.push({ c: x.c, market: m, price: m === 'paid' ? floor : ctx.s.freePrice }); break; }
    }
  }
  if (!ads.length) { await plan.update({ lastPostAt: now, lastError: 'Пока некого показать: в выбранных категориях нет серверов с кредитом обмена или бюджетом.' }); return []; }
  await removePost(plan);
  let msg;
  try { msg = await ch.send(showcaseOf(host, ads)); } catch (err) { await plan.update({ lastPostAt: now, lastError: `Не удалось отправить: ${String(err.message).slice(0, 200)}` }); return []; }
  // the price of each paid ad of this showcase: a press pays it, whatever the auction gives later
  const prices = Object.fromEntries(ads.filter((a) => a.market === 'paid').map((a) => [a.c.id, a.price]));
  await plan.update({ lastPostAt: now, lastMessageId: msg?.id || null, lastError: null, shownPrices: Object.keys(prices).length ? JSON.stringify(prices) : null });
  await count(host.id, 'hostPosts', 1, now); await count(host.id, 'hostShows', ads.length, now);
  for (const a of ads) await count(a.c.id, 'adShows', 1, now);
  return ads;
}

// ---- «Присоединиться» under an ad ----
const isAdButton = (i) => i.isButton?.() && /^cmad:\d+:\d+:[pf]$/.test(i.customId || '');

/** A press: who showed whom; returns { counted, why }. The link is given anyway. */
async function press({ hostId, targetId, market, userId }, now = new Date()) {
  const { Community, PromoJoin, PromoPlan } = db();
  const [host, target] = await Promise.all([Community.findByPk(hostId, { raw: true }), Community.findByPk(targetId, { raw: true })]);
  if (!host || !target || target.status !== 'published') return { counted: false, why: 'gone', target };
  const s = await settings();
  const earn = await coins().earnSettings();
  const refuse = async (why) => { await count(host.id, 'hostRefused', 1, now); return { counted: false, why, target }; };
  if ([String(host.ownerId), String(target.ownerId)].includes(String(userId))) return refuse('owner');
  if (coins().accountAge(userId) < earn.joinMinAgeDays * 86400000) return refuse('young');
  const g = client()?.guilds?.cache?.get(target.guildId);
  if (g && (await g.members.fetch(String(userId)).catch(() => null))) return { counted: false, why: 'member', target };
  const n = await PromoJoin.count({ where: { hostId: host.id, clickedAt: { [Op.gte]: dayStart(now) } } });
  if (n >= s.hostDailyCap) return { counted: false, why: 'cap', target };
  let price = s.freePrice;
  if (market === 'paid') {
    // the price of the showcase the person pressed in; else the host's price now — never above the advertiser's bid
    const [hostPlan, targetPlan] = await Promise.all([PromoPlan.findOne({ where: { communityId: host.id }, raw: true }), PromoPlan.findOne({ where: { communityId: target.id }, raw: true })]);
    let shown = {}; try { shown = JSON.parse(hostPlan?.shownPrices || '{}') || {}; } catch { /* none */ }
    const lvl = levelOf((await sp().tiersOf([host.ownerId])).get(String(host.ownerId)));
    price = Math.trunc(Number(shown[target.id])) || hostPrice(hostPlan, s, lvl);
    if (price > maxBid(targetPlan, s)) price = maxBid(targetPlan, s);
  }
  const fields = { hostId: host.id, market, price, status: 'clicked', clickedAt: now, joinedAt: null, settleAt: null, payout: null, note: null };
  const was = await PromoJoin.findOne({ where: { targetId: target.id, userId: String(userId) } });
  if (was) {
    const stale = was.status === 'expired' || (was.status === 'clicked' && now - new Date(was.clickedAt) > CLICK_TTL);
    if (!stale) return { counted: false, why: 'again', target };
    await was.update(fields);
  } else {
    try { await PromoJoin.create({ ...fields, targetId: target.id, userId: String(userId) }); } catch (err) { if (/UNIQUE/i.test(String(err.message)) || err.name === 'SequelizeUniqueConstraintError') return { counted: false, why: 'again', target }; throw err; }
  }
  await count(host.id, 'hostClicks', 1, now); await count(target.id, 'adClicks', 1, now);
  return { counted: true, target };
}

async function handleAdButton(interaction) {
  const { MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const embeds = require('../utils/embeds');
  const [, hostId, targetId, m] = interaction.customId.split(':');
  const r = await press({ hostId: Number(hostId), targetId: Number(targetId), market: m === 'p' ? 'paid' : 'free', userId: interaction.user.id });
  if (!r.target || r.why === 'gone') return interaction.reply({ embeds: [embeds.error('Этого сервера уже нет в каталоге.')], flags: MessageFlags.Ephemeral });
  const go = new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(r.target.inviteUrl).setLabel(`Открыть «${String(r.target.name)}»`.slice(0, 80)));
  const text = r.why === 'member' ? `Вы уже на сервере «${r.target.name}».` : `Приглашение на сервер «${r.target.name}» — по кнопке ниже.`;
  return interaction.reply({ embeds: [embeds.success(text)], components: [go], flags: MessageFlags.Ephemeral });
}

// ---- the join, then the settlement ----
/** The bot saw a member join: if he came from an ad within a day, the advertiser pays now. */
async function onMemberJoined(guildId, userId, now = new Date()) {
  const { Community, PromoJoin, PromoPlan, inTransaction, sequelize } = db();
  const target = await Community.findOne({ where: { guildId: String(guildId) }, raw: true });
  if (!target) return null;
  const row = await PromoJoin.findOne({ where: { targetId: target.id, userId: String(userId), status: 'clicked', clickedAt: { [Op.gte]: new Date(now.getTime() - CLICK_TTL) } } });
  if (!row) return null;
  const host = await Community.findByPk(row.hostId, { raw: true });
  const { holdHours } = await coins().earnSettings();
  const settleAt = new Date(now.getTime() + holdHours * 3600000);
  const reject = async (note) => { await row.update({ status: 'rejected', joinedAt: now, note }); return row; };
  if (row.market === 'paid') {
    const plan = await PromoPlan.findOne({ where: { communityId: target.id } });
    if (!plan || (await spentToday(target.id, now)) + row.price > plan.buyBudget) return reject('бюджет на сегодня исчерпан');
    try {
      await inTransaction(async (t) => {
        await coins().charge(coins().guildWallet(target.guildId), row.price, { kind: 'adbuy', opKey: `adbuy:${row.id}`, actorId: null, note: `Реклама: вход с сервера «${host ? host.name : '—'}»` }, t);
        await row.update({ status: 'joined', joinedAt: now, settleAt }, { transaction: t });
      });
    } catch (err) {
      if (!(err instanceof coins().CoinError)) throw err;
      return reject(err.message.slice(0, 200));
    }
    return row;
  }
  // the free market: the row is taken (clicked → joined) and the credit paid in one transaction — a second join event of
  // the same press (a repeated gateway event, a quick rejoin) finds the row taken and pays nothing
  const outcome = await inTransaction(async (t) => {
    const [taken] = await PromoJoin.update({ status: 'joined', joinedAt: now, settleAt }, { where: { id: row.id, status: 'clicked' }, transaction: t });
    if (!taken) return null;
    const [changed] = await PromoPlan.update({ credit: sequelize.literal(`credit - ${Math.trunc(row.price)}`) }, { where: { communityId: target.id, credit: { [Op.gte]: row.price } }, transaction: t });
    if (changed) return 'joined';
    await PromoJoin.update({ status: 'rejected', note: 'нет кредита обмена' }, { where: { id: row.id }, transaction: t });
    return 'rejected';
  });
  if (!outcome) return null;
  return row.reload();
}

const shareOf = (market, q) => (market === 'paid' ? 0.5 + 0.3 * q : 0.7 + 0.3 * q);

/** Expires old presses; pays hosts for people who stayed, gives the advertisers back for those who left. */
async function settle(now = new Date()) {
  const { PromoJoin, Community, PromoPlan, sequelize, inTransaction } = db();
  await PromoJoin.update({ status: 'expired' }, { where: { status: 'clicked', clickedAt: { [Op.lt]: new Date(now.getTime() - CLICK_TTL) } } });
  const due = await PromoJoin.findAll({ where: { status: 'joined', settleAt: { [Op.lte]: now } }, order: [['id', 'ASC']], limit: 500 });
  const out = { settled: 0, refunded: 0 };
  // the row is closed (joined → settled | refunded) and the exchange credit moved in one transaction: a second settlement
  // running at the same time, or a restart between the two writes, cannot pay the same join twice. Coins of the paid
  // market are safe by their operation keys; the row is still closed only once.
  const close = (row, fields, creditTo = null, n = 0, also = null) => inTransaction(async (t) => {
    const [taken] = await PromoJoin.update(fields, { where: { id: row.id, status: 'joined' }, transaction: t });
    if (taken && creditTo) await sequelize.query('UPDATE promo_plans SET credit = credit + ? WHERE communityId = ?', { replacements: [n, creditTo], transaction: t });
    if (taken && also) await also(t);
    return taken > 0;
  });
  for (const row of due) {
    const [target, host] = await Promise.all([Community.findByPk(row.targetId, { raw: true }), Community.findByPk(row.hostId, { raw: true })]);
    let left = false;
    const g = target ? client()?.guilds?.cache?.get(target.guildId) : null;
    if (g) {
      try { left = !(await g.members.fetch(row.userId)); }
      catch (err) {
        if (err.code !== 10007) continue; // retry transient failures on the next settlement tick
        left = true;
      }
    }
    const refund = async (note) => {
      const free = row.market !== 'paid';
      // the coins and the row in one transaction: a restart in between can't leave a refunded join that is paid out later
      const back = !free && target ? (t) => coins().move(coins().guildWallet(target.guildId), row.price, { kind: 'adrefund', opKey: `adrefund:${row.id}`, note: `Возврат за рекламу: ${note}`, allowFrozen: true }, t) : null;
      if (await close(row, { status: 'refunded', note }, free && target ? target.id : null, row.price, back)) out.refunded++;
    };
    if (left) { await refund('участник вышел'); continue; }
    if (!host) { await refund('площадки больше нет'); continue; }
    const plan = await PromoPlan.findOne({ where: { communityId: host.id }, attributes: ['quality'], raw: true });
    const payout = Math.max(1, Math.floor(row.price * shareOf(row.market, plan?.quality ?? 0.5)));
    if (row.market === 'paid') {
      // the host can't be paid (its wallet is frozen): the advertiser gets the price back. Before, the join was closed as
      // paid with a payout of 0, and the advertiser's coins were lost
      try { await coins().move(coins().guildWallet(host.guildId), payout, { kind: 'adhost', opKey: `adhost:${row.id}`, note: `Обмен рекламой: показ «${target ? target.name : '—'}»` }); } catch (err) {
        if (!(err instanceof coins().CoinError)) throw err;
        await refund('площадке нельзя выплатить');
        continue;
      }
    }
    if (await close(row, { status: 'settled', payout }, row.market !== 'paid' && plan ? host.id : null, payout)) out.settled++;
  }
  return out;
}

// ---- Q, V, D ----
/** Scores one plan: Q (as a host), V (the server), D (its deficit). Writes and returns { quality, value, deficit, parts }. */
async function scoreOne(plan, c, now = new Date(), lvl = undefined) {
  lvl = lvl === undefined ? levelOf((await sp().tiersOf([c.ownerId], now)).get(String(c.ownerId))) : levelOf(lvl);
  const { PromoJoin, CommunityVote } = db();
  const since = new Date(now.getTime() - WINDOW_DAYS * 86400000);
  const st = await statSums(c.id, WINDOW_DAYS, now);
  const asHost = await PromoJoin.findAll({ where: { hostId: c.id, clickedAt: { [Op.gte]: since } }, attributes: ['status', 'market', 'price', 'payout'], raw: true });
  const asAd = await PromoJoin.findAll({ where: { targetId: c.id, clickedAt: { [Op.gte]: since } }, attributes: ['status', 'market', 'price'], raw: true });
  const stayed = (rows) => { const s = rows.filter((r) => r.status === 'settled').length; const l = rows.filter((r) => r.status === 'refunded').length; return s + l >= 3 ? s / (s + l) : 0.5; };
  let quality = null; const parts = {};
  if (plan.tariff !== 'off') {
    const own = new Set(catsOf(c.categories));
    const shown = shownCats(plan, c, lvl);
    parts.retention = stayed(asHost);
    parts.relevance = shown.length ? shown.filter((k) => own.has(k)).length / shown.length : 0.5;
    parts.visibility = st.hostShows >= 20 ? clamp(st.hostClicks / st.hostShows / 0.05, 0, 1) : 0.5;
    const given = asHost.filter((r) => r.market === 'free' && r.status === 'settled').reduce((n, r) => n + (r.payout || 0), 0);
    const taken = asAd.filter((r) => r.market === 'free' && ['joined', 'settled'].includes(r.status)).reduce((n, r) => n + r.price, 0);
    parts.reciprocity = given || taken ? clamp(given / Math.max(1, taken), 0, 1) : 0.5;
    parts.honesty = 1 - clamp(st.hostRefused / Math.max(5, st.hostClicks + st.hostRefused), 0, 1);
    quality = 0.35 * parts.retention + 0.25 * parts.relevance + 0.2 * parts.visibility + 0.1 * parts.reciprocity + 0.1 * parts.honesty;
  }
  const votes30 = await CommunityVote.count({ where: { communityId: c.id, createdAt: { [Op.gt]: new Date(now.getTime() - 30 * 86400000) } } });
  const score = (5 * 3.5 + (c.ratingSum || 0)) / (5 + (c.ratingCount || 0));
  parts.marks = (score - 1) / 4;
  parts.votes = clamp(Math.log10(1 + votes30) / 2, 0, 1);
  parts.stay = stayed(asAd);
  const value = 0.4 * parts.marks + 0.3 * parts.votes + 0.3 * parts.stay;
  const deficit = clamp(BASE - 0.15 * (quality || 0) - 0.2 * value, floorOf(lvl), 0.9);
  const res = { quality: quality === null ? null : r2(quality), value: r2(value), deficit: r2(deficit), parts: JSON.stringify(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, r2(v)]))), scoredAt: now };
  await plan.update(res);
  return res;
}
async function scoreAll(now = new Date(), { force = false } = {}) {
  const { PromoPlan, Community } = db();
  const plans = await PromoPlan.findAll();
  let n = 0;
  for (const plan of plans) {
    if (!force && plan.scoredAt && now - new Date(plan.scoredAt) < SCORE_EVERY) continue;
    const c = await Community.findByPk(plan.communityId, { raw: true });
    if (!c) continue;
    await scoreOne(plan, c, now); n++;
  }
  return n;
}

/** Posts the showcases that are due. */
async function postDue(now = new Date()) {
  const ctx = await context();
  let n = 0;
  for (const { plan, c } of ctx.plans) {
    const t = tariffOf(plan, ctx.sp.has(String(c.ownerId)));
    if (!t?.slots || !plan.channelId) continue;
    if (plan.lastPostAt && now - new Date(plan.lastPostAt) < t.everyHours * 3600000) continue;
    if ((await post(plan, c, ctx, now)).length) n++;
  }
  return n;
}

/** Plans that use Support Pack while their owner has been without it for RETURN_DAYS: cut down to what is free for good. */
async function lapse(now = new Date()) {
  const { PromoPlan, Community, SupportPack } = db();
  const plans = (await PromoPlan.findAll()).filter((p) => TARIFFS[p.tariff]?.sp || p.modes || p.markup || catsOf(p.categories).length > MAX_CATS);
  if (!plans.length) return 0;
  const comms = await Community.findAll({ where: { id: { [Op.in]: plans.map((p) => p.communityId) } }, attributes: ['id', 'ownerId'], raw: true });
  const owner = new Map(comms.map((c) => [c.id, String(c.ownerId)]));
  const rows = await SupportPack.findAll({ where: { userId: { [Op.in]: [...new Set(owner.values())] } }, raw: true });
  const until = new Map(rows.map((r) => [r.userId, new Date(r.until)]));
  const plusUntil = new Map(rows.map((r) => [r.userId, r.plusUntil ? new Date(r.plusUntil) : null]));
  const keep = (u) => u && now - u < sp().RETURN_DAYS * 86400000; // active, or may still come back
  let n = 0;
  for (const p of plans) {
    const who = owner.get(p.communityId);
    const u = until.get(who);
    if (keep(u)) {
      // Support Pack stays, SP+ is long gone: only what SP+ gave is cut down
      if (!keep(plusUntil.get(who)) && (p.markup || catsOf(p.categories).length > MAX_CATS_SP)) { await p.update({ markup: 0, categories: catsOf(p.categories).slice(0, MAX_CATS_SP).join(',') || null }); n++; }
      continue;
    }
    await p.update({ tariff: TARIFFS[p.tariff]?.sp ? 'standard' : p.tariff, modes: null, markup: 0, categories: catsOf(p.categories).slice(0, MAX_CATS).join(',') || null });
    n++;
  }
  return n;
}

async function tick(now = new Date()) {
  await lapse(now);
  const settled = await settle(now);
  const scored = await scoreAll(now);
  const posted = await postDue(now);
  return { ...settled, scored, posted };
}
let timer = null;
function start() {
  if (timer) return;
  // one run at a time: a long settlement (many rows, slow member fetches) must not be started again by the next tick
  const run = require('../utils/scheduler').oneAtATime(() => tick(), (err) => logger().warn(`Ads exchange: ${err.message}`));
  timer = setInterval(run, 10 * 60 * 1000); timer.unref?.();
  setTimeout(run, 60 * 1000).unref?.();
  require('../utils/scheduler').registerStopHook('communityAds', () => { clearInterval(timer); timer = null; });
}

// ---- for the panel ----
async function overview(guildId, now = new Date()) {
  const { Community, PromoJoin } = db();
  const c = await Community.findOne({ where: { guildId: String(guildId) }, raw: true });
  const s = await settings();
  if (!c) return { c: null, s };
  const plan = await planOf(c.id);
  const owner = await sp().status(c.ownerId, now);
  const since = new Date(now.getTime() - 30 * 86400000);
  const st = await statSums(c.id, 30, now);
  const asHost = await PromoJoin.findAll({ where: { hostId: c.id, clickedAt: { [Op.gte]: since } }, raw: true });
  const asAd = await PromoJoin.findAll({ where: { targetId: c.id, clickedAt: { [Op.gte]: since } }, raw: true });
  const sum = (rows, f, pred) => rows.filter(pred).reduce((n, r) => n + (r[f] || 0), 0);
  const money = {
    earnedCoins: sum(asHost, 'payout', (r) => r.market === 'paid' && r.status === 'settled'),
    earnedCredit: sum(asHost, 'payout', (r) => r.market === 'free' && r.status === 'settled'),
    spentCoins: sum(asAd, 'price', (r) => r.market === 'paid' && ['joined', 'settled'].includes(r.status)),
    spentCredit: sum(asAd, 'price', (r) => r.market === 'free' && ['joined', 'settled'].includes(r.status)),
    broughtJoins: asHost.filter((r) => ['joined', 'settled'].includes(r.status)).length,
    gotJoins: asAd.filter((r) => ['joined', 'settled'].includes(r.status)).length,
    waiting: asHost.filter((r) => r.status === 'joined').length + asAd.filter((r) => r.status === 'joined').length
  };
  let parts = {}; try { parts = JSON.parse(plan?.parts || '{}'); } catch { /* none */ }
  const lvl = owner.plus ? 'plus' : owner.active ? 'active' : null;
  return { c, s, plan: plan ? plan.get({ plain: true }) : null, stats: st, money, parts, spentToday: await spentToday(c.id, now), floor: floorOf(lvl),
    owner, lvl, maxCats: maxCatsOf(lvl), modes: modesOf(plan), working: plan ? tariffOf(plan, owner.active) : TARIFFS.off,
    price: hostPrice(plan, s, lvl), bid: maxBid(plan, s), maxMarkup: MAX_MARKUP, auctionMin: AUCTION_MIN };
}

/** The community left the catalog: its plan and statistics go, its showcase message too. */
async function forget(communityId, t = null) {
  const { PromoPlan, PromoStat } = db();
  const plan = await PromoPlan.findOne({ where: { communityId }, transaction: t });
  if (plan) await removePost(plan).catch(() => {});
  await PromoPlan.destroy({ where: { communityId }, transaction: t });
  await PromoStat.destroy({ where: { communityId }, transaction: t });
}

module.exports = {
  AdError, TARIFFS, DEFAULTS, FLOOR, FLOOR_SP, FLOOR_PLUS, MAX_CATS, MAX_CATS_SP, MAX_CATS_PLUS, MAX_MARKUP, AUCTION_MIN, MODES, hostPrice, maxBid, auction, settings, setSettings, savePlan, planOf, candidates, post, postDue, press, isAdButton, handleAdButton,
  onMemberJoined, settle, scoreOne, scoreAll, tick, lapse, start, overview, forget, shareOf, statSums, spentToday,
  _test: { setRand: (f) => { rand = f || Math.random; }, context, showcaseOf }
};
