// «Оформление»: how the bot's messages look on a server. One theme for everything (the colours of the picture cards and of
// the frames of messages) and, for each kind of message, what it is made of: a picture card, a text, or both — these are
// independent switches, not "one or the other" — plus whether the text sits in a frame and the headline of the card.
// Stored as JSON in GuildSettings.appearance; the panel page is web/views/dashboard/appearance.ejs.

// The themes: the colours of a picture card. accent is the main colour (bars, frames, highlights, the frame of a message).
const THEMES = {
  dark: { title: 'DARK', desc: 'Тёмный с золотом — как было', accent: '#e3a857', bg: '#14161b', panel: '#1a1c22', raised: '#1f2229', hairline: '#2a2d35', paper: '#ece8e0', fog: '#9498a0' },
  violet: { title: 'Фиалка', desc: 'Тёмно-синий с сиреневым', accent: '#9a93ff', bg: '#12121b', panel: '#191925', raised: '#20202e', hairline: '#2c2b3e', paper: '#ecebf5', fog: '#9997ad' },
  neon: { title: 'Неон', desc: 'Ночной закат: розовый и бирюза', accent: '#ff5fae', bg: '#140a22', panel: '#1d1030', raised: '#28163f', hairline: '#3b2457', paper: '#fbeefc', fog: '#c3a6d2' },
  ocean: { title: 'Океан', desc: 'Глубокий синий с бирюзой', accent: '#3fc6d8', bg: '#0b141a', panel: '#101c24', raised: '#15242e', hairline: '#203440', paper: '#e6f2f5', fog: '#8fa6b0' },
  forest: { title: 'Лес', desc: 'Тёмно-зелёный с мятным', accent: '#5cc98f', bg: '#0e1511', panel: '#141d17', raised: '#1a251e', hairline: '#25352b', paper: '#e8f1ea', fog: '#93a69a' },
  crimson: { title: 'Рубин', desc: 'Почти чёрный с красным', accent: '#ef5b5b', bg: '#150d0e', panel: '#1d1314', raised: '#26191a', hairline: '#382325', paper: '#f5e9e9', fog: '#ad9597' },
  graphite: { title: 'Графит', desc: 'Строгий серый без цвета', accent: '#d4d7de', bg: '#111214', panel: '#18191c', raised: '#1e2023', hairline: '#2b2d31', paper: '#eeeff1', fog: '#94979e' },
  light: { title: 'Светлая', desc: 'Белая карточка с тёплым акцентом', accent: '#c2671f', bg: '#f6f3ee', panel: '#ffffff', raised: '#f0ebe3', hairline: '#e2dacd', paper: '#1d1b18', fog: '#6b655c' }
};

// The kinds of messages a server can shape. card / text: what is on by default; frame: the text sits in a frame (embed);
// headline: the big line of the picture (null: the card has none to change); parts: false — the kind has no picture /
// text switches (its options are its own). page: the tab of «Оформление» the kind is on.
const TARGETS = [
  { key: 'levelUp', page: 'levels', module: 'leveling', title: 'Новый уровень', desc: 'Поздравление, когда участник поднимает уровень', card: false, text: true, frame: true, headline: 'НОВЫЙ УРОВЕНЬ', cardLabel: 'Карточка уровня', textLabel: 'Текст поздравления', formats: { classic: '900 × 260', wide: '1140 × 302', compact: '900 × 170' } },
  { key: 'profile', page: 'levels', module: 'leveling', title: 'Профиль /profile', desc: 'Карточка участника: уровень, место, опыт, валюта', card: true, text: false, frame: true, headline: null, cardLabel: 'Карточка профиля', textLabel: 'Профиль текстом', metrics: true },
  { key: 'top', page: 'levels', module: 'leveling', title: 'Таблица лидеров /top', desc: 'Лучшие участники сервера по опыту, голосу и богатству', card: true, text: false, frame: true, headline: null, cardLabel: 'Таблица картинкой', textLabel: 'Список текстом' },
  { key: 'achievement', page: 'levels', module: 'achievements', title: 'Достижение открыто', desc: 'Сообщение, когда участник получает достижение', card: true, text: true, frame: true, headline: 'ДОСТИЖЕНИЕ РАЗБЛОКИРОВАНО!', cardLabel: 'Карточка достижения', textLabel: 'Текст с наградой', formats: { classic: '900 × 300', wide: '1140 × 302' } },
  { key: 'welcome', page: 'community', module: 'welcome', title: 'Приветствие', desc: 'Картинка к сообщению о новом участнике; текст задаётся в «Приветствие и прощание»', card: false, text: true, frame: true, headline: 'ДОБРО ПОЖАЛОВАТЬ', cardLabel: 'Карточка входа', parts: false, formats: { classic: '900 × 300', wide: '1140 × 302', compact: '900 × 170' }, bg: true },
  { key: 'leave', page: 'community', module: 'welcome', title: 'Прощание', desc: 'Картинка к сообщению об ушедшем участнике', card: false, text: true, frame: true, headline: 'ДО ВСТРЕЧИ', cardLabel: 'Карточка прощания', parts: false, formats: { classic: '900 × 300', wide: '1140 × 302', compact: '900 × 170' } },
  { key: 'voicePanel', page: 'community', module: 'tempVoice', title: 'Панель комнаты', desc: 'Сообщение с кнопками управления временной комнатой', card: true, text: true, frame: true, headline: 'Управление комнатой', cardLabel: 'Свои значки', textLabel: 'Подписи разделов', labels: false },
  { key: 'panels', page: 'community', module: 'interactive', title: 'Интерактивные панели', desc: 'Панели с кнопками ролей и действий', card: false, text: true, frame: true, headline: null, parts: false },
  { key: 'fun', page: 'fun', module: 'fun', title: 'Мини-игры', desc: 'Ответы /dice, /coinflip, /8ball и /rps', card: false, text: true, frame: true, headline: null, cardLabel: 'Картинка результата', textLabel: 'Текст результата' },
  { key: 'musicPanel', page: 'fun', module: 'music', title: 'Музыкальная панель', desc: 'Сообщение «Сейчас играет» с кнопками плеера', card: false, text: true, frame: true, headline: null, parts: false },
  { key: 'polls', page: 'fun', module: 'polls', title: 'Голосования', desc: 'Голосование /vote и его итоги', card: false, text: true, frame: true, headline: null, parts: false },
  { key: 'giveaways', page: 'fun', module: 'giveaways', title: 'Розыгрыши', desc: 'Сообщение розыгрыша и его итог', card: false, text: true, frame: true, headline: null, parts: false },
  { key: 'mod', page: 'mod', module: 'moderation', title: 'Модерация', desc: 'Дела в журнале модерации и личные сообщения о наказаниях', card: false, text: true, frame: true, headline: null, parts: false }
];
const BY_KEY = new Map(TARGETS.map((t) => [t.key, t]));
// the tabs of «Оформление»: page → its kinds of messages
const PAGES = { palette: [], levels: ['levelUp', 'profile', 'top', 'achievement'], community: ['welcome', 'leave', 'voicePanel', 'panels'], fun: ['fun', 'musicPanel', 'polls', 'giveaways'], mod: ['mod'] };

// The shapes of a picture card (for the kinds that have `formats`). «Широкий» follows MEE6's banner: 1140 × 302 with empty
// space around the plate — 16 px at the top and left (5.3 % of the height, 1.4 % of the width), 31 px at the bottom and
// right (1.9375 times more, room for the shadow): about 3.77 : 1 with the space and 4.29 : 1 for the plate itself.
// «Компактный» — a low strip: the avatar, the name and one line, for busy channels.
const FORMATS = {
  classic: { title: 'Классический', desc: 'карточка во всю картинку' },
  wide: { title: 'Широкий', desc: 'плашка с тенью и прозрачными полями' },
  compact: { title: 'Компактный', desc: 'низкая полоса: аватар, имя и строка' }
};
const formatsOf = (key) => Object.keys(BY_KEY.get(key)?.formats || {});

// The style of every picture card. radius: the corners; avatarShape; barStyle: the XP line; bgImageUrl: a picture behind
// the card (https, fetched through safeImage), darkened by bgDim % and blurred by bgBlur px; watermark: the server's name.
// decorUrl: a picture over the card (a frame, stickers; a file of the design gallery — a GIF makes the card animated), seen
// at decorOpacity %; decorKey: its black is see-through (effects on a black background: snow, sparks, light).
const CARD_DEFAULTS = { radius: 'soft', avatarShape: 'rounded', barStyle: 'gradient', bgImageUrl: null, bgDim: 45, bgBlur: 0, watermark: false, decorUrl: null, decorOpacity: 100, decorKey: false };
const CARD_ENUMS = { radius: ['sharp', 'soft', 'pill'], avatarShape: ['circle', 'rounded', 'hexagon'], barStyle: ['solid', 'segmented', 'gradient'] };
const CARD_TITLES = {
  radius: { sharp: 'Строгие', soft: 'Мягкие', pill: 'Капсула' },
  avatarShape: { circle: 'Круг', rounded: 'Скруглённый квадрат', hexagon: 'Шестиугольник' },
  barStyle: { solid: 'Сплошная', segmented: 'Сегментированная', gradient: 'Градиентная' }
};
// the corners in pixels: [card, tile, avatar share of its size]
const RADIUS_PX = { sharp: [8, 6, 0.08], soft: [24, 16, 0.2], pill: [44, 26, 0.32] };
const SEVERITY_DEFAULTS = { warn: '#e3a858', mute: '#8b7cf6', ban: '#e5686c' };
const MUSIC_STYLES = { classic: 'Полная карточка', v2_compact: 'Компактная' }; // both on Components V2
const PALETTE_KEYS = ['bg', 'panel', 'paper', 'fog'];

const HEX = /^#[0-9a-f]{6}$/i;
const parse = (raw) => { if (raw && typeof raw === 'object') return raw; try { const v = JSON.parse(raw || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const clean = (s, max) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const int = (v, min, max, def) => { const n = Number(v); return v !== '' && v !== null && v !== undefined && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def; };
const hexOr = (v, def = null) => (HEX.test(v || '') ? String(v).toLowerCase() : def);
const bool = (v, def) => (typeof v === 'boolean' ? v : def);
/**
 * A link to a background picture: https only, no spaces, at most 500 characters (the address is checked again when it is
 * fetched) — or a file of the design gallery (/designs/media/<hash>.webp|gif, bot/modules/designMedia.js).
 */
const imageUrl = (v) => {
  const s = String(v || '').trim();
  if (require('./designMedia').isLocal(s)) return s;
  if (!/^https:\/\/[^\s"'<>]{1,490}$/i.test(s)) return null;
  try { const u = new URL(s); return u.protocol === 'https:' && u.hostname ? u.href : null; } catch { return null; }
};
/** A decoration over the card: only a file of the design gallery (moderated with its design). */
const decorUrl = (v) => (require('./designMedia').isLocal(String(v || '').trim()) ? String(v).trim() : null);
// an older stage-0 shape: radius in pixels, «square» avatars, «rounded» / «flat» bars, background / dim / blur
const legacyRadius = (n) => (n <= 8 ? 'sharp' : n >= 30 ? 'pill' : 'soft');

/** The style of the picture cards, every field filled in. */
function cardStyleOf(raw) {
  const cs = raw.cardStyle || {};
  const radius = typeof cs.radius === 'number' ? legacyRadius(cs.radius) : cs.radius === 'rounded' ? 'soft' : cs.radius === 'pill-card' ? 'pill' : cs.radius;
  const avatar = cs.avatarShape === 'square' ? 'rounded' : cs.avatarShape === 'hex' ? 'hexagon' : cs.avatarShape;
  const bar = cs.barStyle === 'rounded' ? 'gradient' : cs.barStyle === 'flat' ? 'solid' : cs.barStyle;
  return {
    radius: CARD_ENUMS.radius.includes(radius) ? radius : CARD_DEFAULTS.radius,
    avatarShape: CARD_ENUMS.avatarShape.includes(avatar) ? avatar : CARD_DEFAULTS.avatarShape,
    barStyle: CARD_ENUMS.barStyle.includes(bar) ? bar : CARD_DEFAULTS.barStyle,
    bgImageUrl: imageUrl(cs.bgImageUrl ?? cs.background),
    bgDim: int(cs.bgDim ?? cs.dim, 0, 85, CARD_DEFAULTS.bgDim),
    bgBlur: int(cs.bgBlur ?? cs.blur, 0, 12, CARD_DEFAULTS.bgBlur),
    watermark: bool(cs.watermark, CARD_DEFAULTS.watermark),
    decorUrl: decorUrl(cs.decorUrl),
    decorOpacity: int(cs.decorOpacity, 10, 100, CARD_DEFAULTS.decorOpacity),
    decorKey: bool(cs.decorKey, CARD_DEFAULTS.decorKey)
  };
}

/** The server's look, every field filled in. */
function read(settings) {
  const raw = parse(settings?.appearance);
  const theme = THEMES[raw.theme] ? raw.theme : 'dark';
  const accent = hexOr(raw.accent ?? raw.palette?.accent);
  const pal = {};
  for (const k of PALETTE_KEYS) pal[k] = hexOr(raw.palette?.[k]);
  const targets = {};
  for (const t of TARGETS) {
    const r = raw.targets?.[t.key] || {};
    let card = typeof r.card === 'boolean' ? r.card : t.card;
    let text = typeof r.text === 'boolean' ? r.text : t.text;
    if (t.parts !== false && !card && !text) text = true; // a message can't be made of nothing
    const o = {
      card, text,
      // the frame of the level-up message is the same switch as «В рамке» on the «Уровни» page
      frame: t.key === 'levelUp' && settings && settings.levelUpEmbed !== undefined && settings.levelUpEmbed !== null ? settings.levelUpEmbed !== false : bool(r.frame, t.frame),
      headline: t.headline === null ? null : clean(r.headline, 60) || null,
      ...(t.formats ? { format: t.formats[r.format] ? r.format : 'classic' } : {})
    };
    if (t.key === 'voicePanel') { o.labels = bool(r.labels, false); o.intro = clean(r.intro, 300) || null; }
    if (t.metrics) o.metrics = { voice: bool(r.metrics?.voice, true), coins: bool(r.metrics?.coins, true), crystals: bool(r.metrics?.crystals, true), rank: bool(r.metrics?.rank, true) };
    if (t.key === 'welcome') { o.card = settings && settings.welcomeCard !== undefined && settings.welcomeCard !== null ? Boolean(settings.welcomeCard) : bool(r.card, false); o.bgImageUrl = imageUrl(r.bgImageUrl); }
    if (t.key === 'panels') o.themeColor = bool(r.themeColor, false);
    if (t.key === 'fun') o.pvpAvatars = bool(r.pvpAvatars, true);
    if (t.key === 'musicPanel') Object.assign(o, { style: MUSIC_STYLES[r.style] ? r.style : 'classic', showQueueCount: int(r.showQueueCount, 0, 10, 4), showRequester: bool(r.showRequester, true), showCover: bool(r.showCover, true), themeColor: bool(r.themeColor, false) });
    if (t.key === 'giveaways') o.color = hexOr(r.color);
    if (t.key === 'mod') Object.assign(o, { colors: { warn: hexOr(r.colors?.warn), mute: hexOr(r.colors?.mute), ban: hexOr(r.colors?.ban) }, caseStyle: r.caseStyle === 'compact' ? 'compact' : 'detailed', dmStyle: r.dmStyle === 'embed' ? 'embed' : 'text' });
    targets[t.key] = o;
  }
  // cards made in the constructor (bot/modules/cardLayout.js): { profile, levelUp, welcome, leave } — only those that have one
  const layouts = require('./cardLayout').cleanAll(raw.layouts);
  return { theme, accent, palette: pal, card: cardStyleOf(raw), preferV2: bool(raw.messageStyle?.preferV2, false), targets, layouts };
}

/**
 * Saves a form of the panel into the settings (not saved to the database here). The theme and the card style change only
 * when the form has them; `keys` limits the kinds of messages this form is about (each tab of the page has its own), the
 * rest stay as they are. What lives in other columns is written there too (the adapter): «В рамке» of the level-up →
 * levelUpEmbed, the welcome card → welcomeCard, the colours and marks of replies → brandConfig, the look of polls → pollConfig.
 * Returns { look, errors } — errors by field (a colour that is not #rrggbb, a link that is not https).
 */
function applyForm(settings, body = {}, keys = null) {
  const cur = read(settings);
  const raw = parse(settings.appearance);
  const errors = {};
  const out = { version: 2, theme: cur.theme, accent: cur.accent, palette: { ...cur.palette }, cardStyle: { ...cur.card }, messageStyle: { preferV2: cur.preferV2 }, targets: {}, layouts: cur.layouts };
  // the constructor sends its cards as one JSON field; a form without it keeps them
  if ('layouts' in body) {
    let v = {}; try { v = JSON.parse(String(body.layouts || '{}')); } catch { errors.layouts = 'Макет карточки не прочитался — обновите страницу.'; v = cur.layouts; }
    out.layouts = require('./cardLayout').cleanAll(v);
  }
  if ('theme' in body) {
    out.theme = THEMES[body.theme] ? body.theme : 'dark';
    out.accent = body.accentOn === 'on' && HEX.test(String(body.accent || '')) ? String(body.accent).toLowerCase() : null;
    // own colours of the card on top of the theme («Своя тема»); an empty field — the theme's colour
    for (const k of PALETTE_KEYS) {
      const v = String(body[`pal_${k}`] ?? '').trim();
      if (body.paletteOn !== 'on' || !v) { out.palette[k] = null; continue; }
      if (HEX.test(v)) out.palette[k] = v.toLowerCase(); else { errors[`pal_${k}`] = 'Цвет в виде #rrggbb'; out.palette[k] = cur.palette[k]; }
    }
  }
  if ('card_radius' in body) {
    const url = String(body.card_bgImageUrl || '').trim();
    if (url && !imageUrl(url)) errors.card_bgImageUrl = 'Ссылка на картинку должна начинаться с https://';
    out.cardStyle = cardStyleOf({ cardStyle: { radius: body.card_radius, avatarShape: body.card_avatarShape, barStyle: body.card_barStyle, bgImageUrl: body.card_bg === 'image' ? url : null, bgDim: body.card_bgDim, bgBlur: body.card_bgBlur, watermark: body.card_watermark === 'on', decorUrl: 'card_decorUrl' in body ? body.card_decorUrl : cur.card.decorUrl, decorOpacity: cur.card.decorOpacity, decorKey: cur.card.decorKey } });
    out.messageStyle.preferV2 = body.preferV2 === 'on';
  }
  for (const t of TARGETS) {
    if (keys && !keys.includes(t.key)) { out.targets[t.key] = raw.targets?.[t.key] || cur.targets[t.key]; continue; }
    const p = (k) => body[`${t.key}_${k}`];
    const on = (k) => p(k) === 'on';
    const card = on('card'); let text = on('text');
    if (t.parts !== false && !card && !text) text = true;
    const o = { card, text, frame: on('frame') };
    if (t.headline !== null) o.headline = clean(p('headline'), 60) || null;
    if (t.formats) o.format = t.formats[p('format')] ? p('format') : 'classic';
    if (t.key === 'voicePanel') { o.labels = on('labels'); o.intro = clean(p('intro'), 300) || null; }
    if (t.metrics) o.metrics = { voice: on('m_voice'), coins: on('m_coins'), crystals: on('m_crystals'), rank: on('m_rank') };
    if (t.key === 'welcome') {
      const url = String(p('bgImageUrl') || '').trim();
      if (url && !imageUrl(url)) errors.welcome_bgImageUrl = 'Ссылка на картинку должна начинаться с https://';
      o.bgImageUrl = imageUrl(url);
    }
    if (t.key === 'panels') o.themeColor = on('themeColor');
    if (t.key === 'fun') o.pvpAvatars = on('pvpAvatars');
    if (t.key === 'musicPanel') Object.assign(o, { style: MUSIC_STYLES[p('style')] ? p('style') : 'classic', showQueueCount: int(p('showQueueCount'), 0, 10, 4), showRequester: on('showRequester'), showCover: on('showCover'), themeColor: on('themeColor') });
    if (t.key === 'giveaways') { const c = String(p('color') || '').trim(); if (c && !HEX.test(c)) errors.giveaways_color = 'Цвет в виде #rrggbb'; o.color = hexOr(c); }
    if (t.key === 'mod') {
      o.colors = {};
      for (const k of ['warn', 'mute', 'ban']) { const c = String(p(`color_${k}`) || '').trim(); if (c && !HEX.test(c)) errors[`mod_color_${k}`] = 'Цвет в виде #rrggbb'; o.colors[k] = hexOr(c); }
      o.caseStyle = p('caseStyle') === 'compact' ? 'compact' : 'detailed';
      o.dmStyle = p('dmStyle') === 'embed' ? 'embed' : 'text';
    }
    out.targets[t.key] = o;
  }
  settings.appearance = JSON.stringify(out);
  // ---- the adapter: the same switches that other pages and the bot read from their own columns ----
  if (!keys || keys.includes('levelUp')) settings.levelUpEmbed = out.targets.levelUp.frame; // «В рамке» on the «Уровни» page
  if (keys && keys.includes('welcome')) settings.welcomeCard = Boolean(out.targets.welcome.card); // «Картинка» in «Приветствие»
  const mc = require('../utils/moduleConfig');
  if ('status_success' in body || 'msg_footer' in body) { // the colours and marks of the bot's replies: brandConfig
    const r = mc.fromForm('brand', { colorInfo: body.status_info, colorSuccess: body.status_success, colorWarning: body.status_warning, colorError: body.status_danger, colorMod: body.status_mod, emojiSuccess: body.msg_emojiSuccess, emojiError: body.msg_emojiError, footer: body.msg_footer, dateStyle: body.msg_dateStyle, _fields: 'colorInfo,colorSuccess,colorWarning,colorError,colorMod,emojiSuccess,emojiError,footer,dateStyle' });
    const names = { colorInfo: 'status_info', colorSuccess: 'status_success', colorWarning: 'status_warning', colorError: 'status_danger', colorMod: 'status_mod', emojiSuccess: 'msg_emojiSuccess', emojiError: 'msg_emojiError', footer: 'msg_footer', dateStyle: 'msg_dateStyle' };
    for (const [k, v] of Object.entries(r.fieldErrors)) errors[names[k] || k] = v;
    if (!Object.keys(r.fieldErrors).length) mc.write(settings, 'brand', r.values);
  }
  if (keys && keys.includes('polls') && 'polls_barFull' in body) { // the look of polls: pollConfig
    const r = mc.fromForm('polls', { color: body.polls_color, resultColor: body.polls_resultColor, barFull: body.polls_barFull, barEmpty: body.polls_barEmpty, footer: body.polls_footer, _fields: 'color,resultColor,barFull,barEmpty,footer' });
    const names = { color: 'polls_color', resultColor: 'polls_resultColor', barFull: 'polls_barFull', barEmpty: 'polls_barEmpty', footer: 'polls_footer' };
    for (const [k, v] of Object.entries(r.fieldErrors)) errors[names[k] || k] = v;
    if (!Object.keys(r.fieldErrors).length) mc.write(settings, 'polls', r.values);
  }
  return Object.assign(out, { errors });
}

// ---- colours ----
const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, k) => { const x = toRgb(a); const y = toRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * k)); };
const isLight = (hex) => { const [r, g, b] = toRgb(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150; };

// WCAG contrast of two colours (1…21): the panel warns when the text of a card would be hard to read on its own colours.
const lum = (hex) => { const c = toRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/**
 * The colours of a picture card in this look (the same keys as rankCard's COLORS), with the card's style in `style`
 * (corners, avatar, XP line, background picture, watermark). opts: { watermark: the server's name, bgImageUrl: a picture
 * for this one card (the welcome card's own background) }.
 */
function palette(look, opts = {}) {
  const th = THEMES[look?.theme] || THEMES.dark;
  const own = look?.palette || {};
  const bg = own.bg || th.bg;
  const light = isLight(bg);
  // only the background is own: the tiles take a step from it, so a light background never keeps a dark theme's tiles
  const panel = own.panel || (own.bg ? mix(bg, light ? '#000000' : '#ffffff', 0.05) : th.panel);
  // a panel colour of its own: the raised tiles and the edges follow it, as in the themes
  const raised = own.panel || own.bg ? mix(panel, light ? '#000000' : '#ffffff', 0.04) : th.raised;
  const hairline = own.panel || own.bg ? mix(panel, light ? '#000000' : '#ffffff', 0.1) : th.hairline;
  let paper = own.paper || th.paper; let fog = own.fog || th.fog;
  if (contrast(paper, bg) < 3) paper = light ? '#1d1b18' : '#f2f0ec'; // a text colour that would vanish on its background
  // a quiet colour that is too quiet: a step closer to the text colour until it reads (at most the text colour itself)
  for (let k = 0.42; contrast(fog, bg) < 3 && k >= 0; k -= 0.07) fog = mix(paper, bg, Math.max(0, k));
  const accent = look?.accent || th.accent;
  const card = look?.card || CARD_DEFAULTS;
  const [cardR, tileR, avatarK] = RADIUS_PX[card.radius] || RADIUS_PX.soft;
  return {
    bg, panel, raised, hairline, paper, fog,
    ember: accent, emberDeep: mix(accent, '#000000', 0.18), emberLight: light ? mix(accent, '#000000', 0.12) : mix(accent, '#ffffff', 0.28),
    track: light ? mix(raised, '#000000', 0.06) : mix(raised, '#ffffff', 0.03),
    silver: light ? '#8a8f99' : '#b9bcc4', bronze: '#c08a5b', light,
    style: {
      radius: cardR, tile: tileR, avatarK, avatarShape: card.avatarShape || 'rounded', barStyle: card.barStyle || 'gradient',
      bgImageUrl: opts.bgImageUrl || card.bgImageUrl || null, bgDim: card.bgDim ?? CARD_DEFAULTS.bgDim, bgBlur: card.bgBlur ?? 0,
      watermark: card.watermark && opts.watermark ? clean(opts.watermark, 60) : null, decorUrl: card.decorUrl || null, decorOpacity: card.decorOpacity ?? 100, decorKey: Boolean(card.decorKey)
    },
    layouts: look?.layouts || {} // the constructor's cards: the renderers draw these instead of their own
  };
}

/** The colour of the frame of a message (an embed's side line) in this look. */
const embedColor = (look) => parseInt((look?.accent || (THEMES[look?.theme] || THEMES.dark).accent).slice(1), 16);

/** One kind of message in this look: { card, text, frame, headline, ... }. */
const target = (look, key) => (look?.targets || read(null).targets)[key] || read(null).targets[key];

// The bot reads the look of a server often (every level-up, every /dice): kept for a minute, dropped when the panel saves.
const cache = new Map();
async function forGuild(guildId) {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < 60_000) return hit.look;
  const row = await require('../../db').GuildSettings.findOne({ where: { guildId }, attributes: ['guildId', 'appearance', 'levelUpEmbed', 'welcomeCard'] }).catch(() => null);
  const look = read(row);
  cache.set(guildId, { at: Date.now(), look });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return look;
}
const forget = (guildId) => cache.delete(guildId);
/** The look without waiting (a panel drawn synchronously): the remembered one, or the default while it is read. */
function peek(guildId) {
  const hit = cache.get(guildId);
  if (!hit || Date.now() - hit.at >= 60_000) forGuild(guildId).catch(() => {});
  return hit ? hit.look : read(null);
}

// ---- appearance v2 as one object (the shape of the master TZ): the look with the colours and marks of the replies from
// brandConfig and the look of polls from pollConfig — the columns that keep them for the bot.
const STATUS_DEFAULTS = { success: '#5cb98a', warning: '#e3a858', danger: '#e5686c', info: null, mod: null };
function v2(settings) {
  const look = read(settings);
  const mc = require('../utils/moduleConfig');
  const brand = mc.read(settings || {}, 'brand');
  const polls = mc.read(settings || {}, 'polls');
  const th = THEMES[look.theme];
  return {
    version: 2,
    theme: look.palette.bg || look.palette.panel || look.palette.paper || look.palette.fog ? 'custom' : look.theme,
    baseTheme: look.theme,
    palette: {
      accent: look.accent || th.accent, bg: look.palette.bg || th.bg, panel: look.palette.panel || th.panel, paper: look.palette.paper || th.paper, fog: look.palette.fog || th.fog,
      success: hexOr(brand.colorSuccess, STATUS_DEFAULTS.success), warning: hexOr(brand.colorWarning, STATUS_DEFAULTS.warning), danger: hexOr(brand.colorError, STATUS_DEFAULTS.danger),
      info: hexOr(brand.colorInfo), mod: hexOr(brand.colorMod)
    },
    cardStyle: { ...look.card },
    messageStyle: { footer: brand.footer || '', dateStyle: brand.dateStyle || '', emojiSuccess: brand.emojiSuccess, emojiError: brand.emojiError, preferV2: look.preferV2 },
    polls: { color: hexOr(polls.color), resultColor: hexOr(polls.resultColor), barFull: polls.barFull, barEmpty: polls.barEmpty, footer: polls.footer },
    targets: look.targets
  };
}

/** The colour of a moderation case or DM by its severity (the «Служебные и модерация» tab), as a number for an embed. */
function severityColor(look, action) {
  const kind = /warn/.test(action) ? 'warn' : /ban|kick/.test(action) ? 'ban' : /mute|quarantine|restrict/.test(action) ? 'mute' : null;
  if (!kind || /^un/.test(action)) return null;
  const own = look?.targets?.mod?.colors?.[kind];
  return parseInt((own || SEVERITY_DEFAULTS[kind]).slice(1), 16);
}

module.exports = { THEMES, TARGETS, BY_KEY, PAGES, FORMATS, CARD_TITLES, MUSIC_STYLES, SEVERITY_DEFAULTS, STATUS_DEFAULTS, formatsOf, read, applyForm, palette, embedColor, target, forGuild, forget, peek, mix, contrast, imageUrl, v2, severityColor, CARD_DEFAULTS, CARD_ENUMS, RADIUS_PX };
