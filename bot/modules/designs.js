// The design gallery (/designs): people make a look and share it — free or for DARK Coins — after the platform's moderation.
// Two kinds:
//   bot   — the look of the bot on a server: the theme and its colours, the style of the picture cards (corners, avatar, XP
//           line, a background picture), the headlines of the cards and their formats, the colours of moderation cases.
//           It is taken from a server the author set up in «Оформление» and put on a server in one click; the switches of
//           what each message is made of (card / text / frame) stay the server's own.
//   panel — a personal colour theme of the panel and the platform's pages, seen only by the person who chose it.
// A design is data only: colours #rrggbb, known choices, an https picture (fetched later through safeImage, like any card
// background). Never CSS or code — so a design can't read a visitor's page, and moderation looks at what is drawn.
// Money (DARK Coins, bot/modules/darkCoins.js): the buyer pays the price, the author gets AUTHOR_SHARE of it, the rest stays
// with the platform. Support Pack+ takes any design free; the platform then pays the author PLUS_SHARE of the price, once
// per person and design (the purchase row is unique, the coin operations have their own keys).
const { Op } = require('sequelize');
const db = () => require('../../db');
const ap = () => require('./appearance');
const coins = () => require('./darkCoins');

class DesignError extends Error {}

const KINDS = { bot: 'Оформление бота', panel: 'Тема панели' };
const STATUS = { pending: 'На проверке', published: 'Опубликован', rejected: 'Отклонён', hidden: 'Скрыт' };
const MAX_PRICE = 5000;
const AUTHOR_SHARE = 0.8; // of a sale; 20 % is the platform's
const PLUS_SHARE = 0.5; // of the price, paid by the platform when Support Pack+ takes a paid design
const MAX_PENDING = 5; // designs of one author waiting for moderation at once
const PLUS_MONTHLY = 10; // paid designs per Support Pack+ person in 30 days for which the platform pays the author (more stay free)
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v) => (HEX.test(String(v || '').trim()) ? String(v).trim().toLowerCase() : null);
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// ---- what a bot design may hold ----
const HEADLINE_KEYS = () => ap().TARGETS.filter((t) => t.headline !== null).map((t) => t.key);
const FORMAT_KEYS = () => ap().TARGETS.filter((t) => t.formats).map((t) => t.key);

/** A bot design with every field checked: unknown fields are dropped, wrong values become the defaults. */
function cleanBot(raw = {}) {
  const A = ap();
  const look = A.read({ appearance: JSON.stringify({ theme: raw.theme, accent: raw.accent, palette: raw.palette, cardStyle: raw.card }) });
  const headlines = {}; const formats = {};
  for (const k of HEADLINE_KEYS()) { const h = text(raw.headlines?.[k], 60); if (h) headlines[k] = h; }
  for (const k of FORMAT_KEYS()) if (A.formatsOf(k).includes(raw.formats?.[k])) formats[k] = raw.formats[k];
  const mod = {};
  for (const k of ['warn', 'mute', 'ban']) { const c = hex(raw.modColors?.[k]); if (c) mod[k] = c; }
  return { theme: look.theme, accent: look.accent, palette: look.palette, card: look.card, headlines, formats, modColors: mod };
}

/** The bot design of a server as it is now (the author made it in «Оформление»). */
function fromServer(settings) {
  const look = ap().read(settings);
  const headlines = {}; const formats = {};
  for (const k of HEADLINE_KEYS()) if (look.targets[k]?.headline) headlines[k] = look.targets[k].headline;
  for (const k of FORMAT_KEYS()) if (look.targets[k]?.format) formats[k] = look.targets[k].format;
  return cleanBot({ theme: look.theme, accent: look.accent, palette: look.palette, card: look.card, headlines, formats, modColors: look.targets.mod?.colors });
}

/** The look of the bot with this design on top of a server's settings (or the defaults): for previews. */
function lookOf(data, settings = null) {
  const d = cleanBot(data);
  const look = ap().read(settings);
  look.theme = d.theme; look.accent = d.accent; look.palette = { ...d.palette }; look.card = { ...d.card };
  for (const k of HEADLINE_KEYS()) if (look.targets[k]) look.targets[k] = { ...look.targets[k], headline: d.headlines[k] || null };
  for (const k of FORMAT_KEYS()) if (look.targets[k] && d.formats[k]) look.targets[k] = { ...look.targets[k], format: d.formats[k] };
  return look;
}

/** Puts a bot design on a server's settings (not saved here). What each message is made of stays the server's. */
function applyToServer(settings, data) {
  const d = cleanBot(data);
  let raw = {}; try { raw = JSON.parse(settings.appearance || '{}') || {}; } catch { raw = {}; }
  const cur = ap().read(settings);
  raw.version = 2; raw.theme = d.theme; raw.accent = d.accent; raw.palette = { ...d.palette }; raw.cardStyle = { ...d.card };
  raw.targets = raw.targets && typeof raw.targets === 'object' ? raw.targets : {};
  for (const k of HEADLINE_KEYS()) raw.targets[k] = { ...cur.targets[k], ...(raw.targets[k] || {}), headline: d.headlines[k] || null };
  for (const k of FORMAT_KEYS()) if (d.formats[k]) raw.targets[k] = { ...cur.targets[k], ...(raw.targets[k] || {}), format: d.formats[k] };
  raw.targets.mod = { ...cur.targets.mod, ...(raw.targets.mod || {}), colors: { warn: d.modColors.warn || null, mute: d.modColors.mute || null, ban: d.modColors.ban || null } };
  settings.appearance = JSON.stringify(raw);
  return settings;
}

// ---- a panel theme: the colours of the panel's dark theme (web/styles/00-tokens.css) ----
const PANEL_KEYS = { ink: 'Фон страницы', rail: 'Меню', panel: 'Карточки', raised: 'Поднятые блоки', hairline: 'Линии', paper: 'Текст', fog: 'Второстепенный текст', ember: 'Акцент' };
const PANEL_DEFAULT = { ink: '#0e1016', rail: '#12151d', panel: '#161922', raised: '#1d2130', hairline: '#272b38', paper: '#eceef5', fog: '#a0a6ba', ember: '#9a93ff' };

/** A panel theme with every colour checked; errors by field when a colour is missing or a text would not read. */
function cleanPanel(raw = {}) {
  const out = {}; const errors = {};
  for (const k of Object.keys(PANEL_KEYS)) { const c = hex(raw[k]); if (c) out[k] = c; else errors[k] = 'Цвет в виде #rrggbb'; }
  if (!Object.keys(errors).length) {
    const C = ap().contrast;
    // the text must read on the cards and on the page; the accent must be seen on a card (WCAG: 4.5 for text, 3 for parts)
    if (C(out.paper, out.panel) < 7 || C(out.paper, out.ink) < 7) errors.paper = 'Текст плохо читается на фоне: нужна контрастность не меньше 7:1';
    if (C(out.fog, out.panel) < 4.5) errors.fog = 'Второстепенный текст плохо читается на карточках: нужно не меньше 4,5:1';
    if (C(out.ember, out.panel) < 3) errors.ember = 'Акцент почти не виден на карточках: нужно не меньше 3:1';
    if (ap().contrast(out.ink, '#000000') > 3.5) errors.ink = 'Тема панели — тёмная: фон страницы должен быть тёмным';
  }
  return { data: out, errors };
}

const rgba = (c, a) => `rgba(${parseInt(c.slice(1, 3), 16)}, ${parseInt(c.slice(3, 5), 16)}, ${parseInt(c.slice(5, 7), 16)}, ${a})`;
/** The CSS of a panel theme: only the dark theme's tokens, built from checked colours (nothing else can get in). */
function panelCss(data) {
  const { data: d, errors } = cleanPanel(data);
  if (Object.keys(errors).length) return '';
  const { mix, contrast } = ap();
  const on = contrast('#0e1016', d.ember) >= contrast('#ffffff', d.ember) ? '#0e1016' : '#ffffff';
  const v = {
    '--ink': d.ink, '--rail': d.rail, '--panel': d.panel, '--panel-raised': d.raised, '--hairline': d.hairline,
    '--hairline-soft': mix(d.hairline, d.panel, 0.45), '--field-border': mix(d.fog, d.panel, 0.4), '--paper': d.paper, '--fog': d.fog,
    '--fog-dim': mix(d.fog, d.panel, 0.18), '--ember': d.ember, '--ember-hover': mix(d.ember, '#ffffff', 0.14),
    '--ember-tint': rgba(d.ember, 0.16), '--ember-tint-strong': rgba(d.ember, 0.26), '--on-ember': on, '--bg-input': d.ink
  };
  return `html[data-theme="dark"]:root{${Object.entries(v).map(([k, c]) => `${k}:${c}`).join(';')}}`;
}

// ---- the designs Dark makes itself: free for everyone, published from the start ----
const OFFICIAL = [
  { slug: 'dark-midnight', kind: 'bot', title: 'Полночь', description: 'Глубокий синий с лавандой, капсулы вместо углов и круглые аватары. Спокойный вечерний сервер.',
    data: { theme: 'violet', accent: '#8c7bff', palette: { bg: '#0f1020', panel: '#171a30', paper: '#eef0ff', fog: '#a3a8cc' }, card: { radius: 'pill', avatarShape: 'circle', barStyle: 'gradient', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'ЕЩЁ ОДНА ЗВЕЗДА', welcome: 'ДОБРО ПОЖАЛОВАТЬ ДОМОЙ', leave: 'СВЕТЛОЙ ДОРОГИ' }, formats: { levelUp: 'classic', welcome: 'classic' }, modColors: { warn: '#e3a858', mute: '#8c7bff', ban: '#ef5b6b' } } },
  { slug: 'dark-arcade', kind: 'bot', title: 'Аркада', description: 'Неон и сегментированная полоса опыта, как в старых автоматах. Для игровых серверов.',
    data: { theme: 'neon', accent: '#ff5fae', palette: {}, card: { radius: 'sharp', avatarShape: 'hexagon', barStyle: 'segmented', bgDim: 45, bgBlur: 0, watermark: true },
      headlines: { levelUp: 'LEVEL UP!', achievement: 'ДОСТИЖЕНИЕ ПОЛУЧЕНО', welcome: 'НОВЫЙ ИГРОК', leave: 'GAME OVER' }, formats: { levelUp: 'wide', welcome: 'wide', leave: 'compact' }, modColors: { warn: '#ffcf5c', mute: '#3fd4c4', ban: '#ff4d6d' } } },
  { slug: 'dark-paper', kind: 'bot', title: 'Бумага', description: 'Светлые карточки с тёплым акцентом и строгими углами. Для учёбы, книг и спокойных сообществ.',
    data: { theme: 'light', accent: '#b4561c', palette: {}, card: { radius: 'soft', avatarShape: 'rounded', barStyle: 'solid', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'НОВАЯ ГЛАВА', welcome: 'РАДЫ ВАМ', leave: 'ДО НОВЫХ ВСТРЕЧ' }, formats: { levelUp: 'compact', welcome: 'classic' }, modColors: {} } },
  { slug: 'dark-monolith', kind: 'bot', title: 'Монолит', description: 'Графит без цвета и прямые линии. Ничего лишнего — для серьёзных и рабочих серверов.',
    data: { theme: 'graphite', accent: '#d4d7de', palette: {}, card: { radius: 'sharp', avatarShape: 'rounded', barStyle: 'solid', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'УРОВЕНЬ ПОВЫШЕН', welcome: 'НОВЫЙ УЧАСТНИК', leave: 'УЧАСТНИК ВЫШЕЛ' }, formats: { levelUp: 'compact', welcome: 'compact', leave: 'compact' }, modColors: {} } },
  { slug: 'dark-panel-forest', kind: 'panel', title: 'Хвоя', description: 'Тёмно-зелёная панель с мятным акцентом — мягче для глаз ночью.',
    data: { ink: '#0b120e', rail: '#0f1813', panel: '#131d17', raised: '#1a271f', hairline: '#25372c', paper: '#e9f2ec', fog: '#9fb5a7', ember: '#5cc98f' } },
  { slug: 'dark-panel-ember', kind: 'panel', title: 'Угли', description: 'Почти чёрная панель с тёплым янтарным акцентом.',
    data: { ink: '#100d0b', rail: '#15110e', panel: '#1b1612', raised: '#241d18', hairline: '#352a22', paper: '#f4ece4', fog: '#b9a99b', ember: '#f0a35e' } }
];

let seeded = null;
/** Makes sure the designs of Dark are in the table (once per process; a changed one in the code is updated). */
function ensureOfficial() {
  seeded = seeded || (async () => {
    const { Design } = db();
    for (const o of OFFICIAL) {
      const data = JSON.stringify(o.kind === 'bot' ? cleanBot(o.data) : cleanPanel(o.data).data);
      const row = await Design.findOne({ where: { slug: o.slug } });
      if (!row) await Design.create({ slug: o.slug, official: true, authorId: null, kind: o.kind, title: o.title, description: o.description, data, price: 0, status: 'published', reviewedAt: new Date() });
      else if (row.data !== data || row.title !== o.title || row.description !== o.description) await row.update({ data, title: o.title, description: o.description });
    }
  })().catch((err) => { seeded = null; throw err; });
  return seeded;
}

// ---- reading ----
const dataOf = (row) => { try { return JSON.parse(row.data); } catch { return {}; } };

/** The published designs: kind (bot / panel / all), price (free / paid / all), sort (popular / new), q (title). */
async function list({ kind = 'all', price = 'all', sort = 'popular', q = '', page = 0, perPage = 24 } = {}) {
  await ensureOfficial();
  const where = { status: 'published' };
  if (KINDS[kind]) where.kind = kind;
  if (price === 'free') where.price = 0; else if (price === 'paid') where.price = { [Op.gt]: 0 };
  const s = text(q, 60);
  if (s) where.title = { [Op.like]: `%${s.replace(/[%_\\]/g, (m) => `\\${m}`)}%` };
  const order = sort === 'new' ? [['id', 'DESC']] : [['official', 'DESC'], ['installs', 'DESC'], ['id', 'DESC']];
  const { rows, count } = await db().Design.findAndCountAll({ where, order, limit: perPage, offset: Math.max(0, page) * perPage });
  return { rows, count };
}

const get = (id) => (/^\d{1,10}$/.test(String(id)) ? db().Design.findByPk(Number(id)) : null);

/** Can this person see the design? Published ones — everyone; others — the author and the platform. */
const visibleTo = (row, userId) => Boolean(row) && (row.status === 'published' || (userId && (String(row.authorId) === String(userId) || coins().isPlatformOwner(userId))));

/** Does the person have this design (bought, free, SP+, their own)? */
async function owns(userId, design) {
  if (!userId || !design) return false;
  if (design.official || String(design.authorId) === String(userId)) return true;
  return Boolean(await db().DesignPurchase.findOne({ where: { designId: design.id, userId: String(userId) } }));
}

/** The designs the person has, of a kind: their own, the ones they took, and Dark's. */
async function library(userId, kind) {
  await ensureOfficial();
  const id = String(userId || '');
  const bought = id ? await db().DesignPurchase.findAll({ where: { userId: id }, attributes: ['designId'], raw: true }) : [];
  const ids = bought.map((b) => b.designId);
  const where = { kind, [Op.or]: [{ official: true, status: 'published' }, ...(id ? [{ authorId: id, status: { [Op.ne]: 'rejected' } }] : []), ...(ids.length ? [{ id: ids }] : [])] };
  return db().Design.findAll({ where, order: [['official', 'DESC'], ['title', 'ASC']] });
}

/** What the person would pay now: { price, via, authorShare } — via free | author | plus | coins. */
async function offerFor(userId, design) {
  const price = Number(design.price) || 0;
  if (design.official || price === 0) return { price: 0, via: 'free', authorShare: 0 };
  if (userId && String(design.authorId) === String(userId)) return { price: 0, via: 'author', authorShare: 0 };
  if (userId && (await require('./supportPack').isPlus(userId))) {
    // the platform pays authors for a limited number of designs a month per person: a pair of accounts can't pump coins out
    const paid = await db().DesignPurchase.count({ where: { userId: String(userId), via: 'plus', authorShare: { [Op.gt]: 0 }, createdAt: { [Op.gte]: new Date(Date.now() - 30 * 86400000) } } });
    return { price: 0, via: 'plus', authorShare: paid < PLUS_MONTHLY ? Math.floor(price * PLUS_SHARE) : 0 };
  }
  return { price, via: 'coins', authorShare: Math.floor(price * AUTHOR_SHARE) };
}

// ---- taking a design ----
/**
 * The person takes a published design: free, with Support Pack+, or for DARK Coins. Once; a second call returns the first.
 * Returns { purchase, already }.
 */
async function acquire(userId, designId) {
  const id = String(userId || '');
  if (!coins().isWallet(id) || id.startsWith('g')) throw new DesignError('Войдите через Discord.');
  const design = await get(designId);
  if (!design || design.status !== 'published') throw new DesignError('Этого дизайна нет в галерее.');
  const { DesignPurchase, Design, inTransaction } = db();
  const had = await DesignPurchase.findOne({ where: { designId: design.id, userId: id } });
  if (had) return { purchase: had, already: true };
  const offer = await offerFor(id, design);
  if (offer.via === 'coins' && design.authorId && (await coins().isFrozen(design.authorId))) throw new DesignError('Сейчас этот дизайн купить нельзя: автор недоступен.');
  try {
    const purchase = await inTransaction(async (t) => {
      if (offer.via === 'coins') {
        await coins().charge(id, offer.price, { kind: 'design', opKey: `design:${design.id}:${id}`, note: `Дизайн «${design.title}»` }, t);
        if (offer.authorShare > 0) await coins().move(design.authorId, offer.authorShare, { kind: 'designsale', opKey: `designsale:${design.id}:${id}`, note: `Продажа дизайна «${design.title}»` }, t);
      } else if (offer.via === 'plus' && offer.authorShare > 0 && design.authorId) {
        await coins().move(design.authorId, offer.authorShare, { kind: 'designplus', opKey: `designplus:${design.id}:${id}`, note: `Дизайн «${design.title}» взят с Support Pack+`, allowFrozen: false }, t);
      }
      const row = await DesignPurchase.create({ designId: design.id, userId: id, via: offer.via, price: offer.price, authorShare: offer.authorShare }, { transaction: t });
      await Design.increment('installs', { by: 1, where: { id: design.id }, transaction: t });
      return row;
    });
    return { purchase, already: false };
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message)) || err?.name === 'SequelizeUniqueConstraintError') {
      const row = await DesignPurchase.findOne({ where: { designId: design.id, userId: id } });
      if (row) return { purchase: row, already: true };
    }
    if (err instanceof coins().CoinError) throw new DesignError(/заморожен/.test(err.message) && offer.via !== 'coins' ? 'Сейчас этот дизайн взять нельзя: автор недоступен.' : err.message);
    throw err;
  }
}

// ---- making and moderating ----
/** A new design from its author; it waits for moderation. kind bot: `data` from fromServer; kind panel: the colours. */
async function submit(authorId, { kind, title, description, price, data }) {
  const id = String(authorId || '');
  if (!/^\d{15,25}$/.test(id)) throw new DesignError('Войдите через Discord.');
  if (!KINDS[kind]) throw new DesignError('Выберите, что это за дизайн.');
  const t = text(title, 60);
  if (t.length < 3) throw new DesignError('Название — от 3 до 60 символов.');
  const p = Math.trunc(Number(price) || 0);
  if (p < 0 || p > MAX_PRICE) throw new DesignError(`Цена — от 0 до ${MAX_PRICE} DARK Coins.`);
  let clean;
  if (kind === 'bot') clean = cleanBot(data);
  else {
    const r = cleanPanel(data);
    if (Object.keys(r.errors).length) { const e = new DesignError(Object.values(r.errors)[0]); e.fieldErrors = r.errors; throw e; }
    clean = r.data;
  }
  const waiting = await db().Design.count({ where: { authorId: id, status: 'pending' } });
  if (waiting >= MAX_PENDING) throw new DesignError(`На проверке уже ${MAX_PENDING} ваших дизайнов — дождитесь решения.`);
  return db().Design.create({ authorId: id, kind, title: t, description: text(description, 500) || null, price: p, data: JSON.stringify(clean), status: 'pending' });
}

/** The author takes their design out of the gallery (those who have it keep it). */
async function withdraw(authorId, designId) {
  const d = await get(designId);
  if (!d || String(d.authorId) !== String(authorId)) throw new DesignError('Это не ваш дизайн.');
  await d.update({ status: 'hidden', reason: 'Снят автором' });
  return d;
}

/** The platform decides: publish, reject (with a reason) or hide a published one. */
async function moderate(actorId, designId, decision, reason = '') {
  if (!coins().isPlatformOwner(actorId)) throw new DesignError('Это может только владелец платформы.');
  const d = await get(designId);
  if (!d || d.official) throw new DesignError('Нет такого дизайна.');
  const why = text(reason, 300) || null;
  if (decision === 'publish') await d.update({ status: 'published', reason: null, reviewedBy: String(actorId), reviewedAt: new Date() });
  else if (decision === 'reject' || decision === 'hide') {
    if (!why) throw new DesignError('Напишите причину — её увидит автор.');
    await d.update({ status: decision === 'reject' ? 'rejected' : 'hidden', reason: why, reviewedBy: String(actorId), reviewedAt: new Date() });
  } else throw new DesignError('Неизвестное решение.');
  return d;
}

const pending = () => db().Design.findAll({ where: { status: 'pending' }, order: [['id', 'ASC']], limit: 50 });
const mine = (authorId) => db().Design.findAll({ where: { authorId: String(authorId) }, order: [['id', 'DESC']], limit: 100 });

/** How much an author earned: sales and Support Pack+ shares. */
async function earnings(authorId) {
  const ids = (await db().Design.findAll({ where: { authorId: String(authorId) }, attributes: ['id'], raw: true })).map((r) => r.id);
  if (!ids.length) return { coins: 0, sales: 0, plus: 0 };
  const rows = await db().DesignPurchase.findAll({ where: { designId: ids }, attributes: ['via', 'authorShare'], raw: true });
  return { coins: rows.reduce((s, r) => s + (r.authorShare || 0), 0), sales: rows.filter((r) => r.via === 'coins').length, plus: rows.filter((r) => r.via === 'plus').length };
}

// ---- the personal panel theme ----
const panelCache = new Map(); // userId → { at, css }
/** The CSS of the person's panel theme, or '' (kept a minute; dropped when they change it). */
async function panelCssOf(userId) {
  const id = String(userId || '');
  if (!id) return '';
  const hit = panelCache.get(id);
  if (hit && Date.now() - hit.at < 60_000) return hit.css;
  let css = '';
  try {
    const pref = await db().UserPref.findByPk(id, { attributes: ['userId', 'panelDesignId'] });
    if (pref?.panelDesignId) {
      const d = await get(pref.panelDesignId);
      if (d && d.kind === 'panel' && d.status !== 'rejected' && (await owns(id, d))) css = panelCss(dataOf(d));
    }
  } catch { css = ''; }
  panelCache.set(id, { at: Date.now(), css });
  if (panelCache.size > 5000) panelCache.delete(panelCache.keys().next().value);
  return css;
}

/** Chooses the person's panel theme (null — the panel's own). They must have the design. */
async function setPanelTheme(userId, designId) {
  const id = String(userId);
  let value = null;
  if (designId) {
    const d = await get(designId);
    if (!d || d.kind !== 'panel' || !(await owns(id, d))) throw new DesignError('Сначала возьмите эту тему в галерее.');
    value = d.id;
  }
  await db().UserPref.upsert({ userId: id, panelDesignId: value });
  panelCache.delete(id);
  return value;
}

/** Puts a bot design the person has on a server (the caller checked their right to change the server's look). */
async function installOnServer(userId, designId, settings) {
  const d = await get(designId);
  if (!d || d.kind !== 'bot' || !(await owns(userId, d))) throw new DesignError('Сначала возьмите этот дизайн в галерее.');
  if (d.status === 'rejected') throw new DesignError('Этот дизайн не прошёл проверку.');
  applyToServer(settings, dataOf(d));
  await settings.save();
  ap().forget(settings.guildId);
  return d;
}

module.exports = {
  DesignError, KINDS, STATUS, MAX_PRICE, AUTHOR_SHARE, PLUS_SHARE, MAX_PENDING, PLUS_MONTHLY, PANEL_KEYS, PANEL_DEFAULT, OFFICIAL,
  cleanBot, fromServer, lookOf, applyToServer, cleanPanel, panelCss, ensureOfficial, dataOf, list, get, visibleTo, owns, library,
  offerFor, acquire, submit, withdraw, moderate, pending, mine, earnings, panelCssOf, setPanelTheme, installOnServer
};
