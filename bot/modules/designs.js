// The design gallery (/designs): people make a look and share it — free or for DARK Coins — after the platform's moderation.
// Two kinds:
//   bot   — the look of the bot on a server: the theme and its colours, the style of the picture cards (corners, avatar, XP
//           line, a background picture), the headlines of the cards and their formats, the colours of moderation cases.
//           It is taken from a server the author set up in «Оформление» and put on a server in one click; the switches of
//           what each message is made of (card / text / frame) stay the server's own.
//   panel — a personal colour theme of the panel and the platform's pages, seen only by the person who chose it.
// A design is data: colours #rrggbb, known choices, an https picture (fetched later through safeImage, like any card
// background), a file uploaded to the gallery (a picture, a GIF, a video kept as GIF — bot/modules/designMedia.js; a
// design may use only its author's own files), the cards made in the constructor (bot/modules/cardLayout.js — data too).
// Never code. The one text that is not a choice is the own CSS of a panel theme (cleanCss): only rules for the look — no
// imports, no fonts or addresses from outside (url() only of the gallery's own files), no generated text, no escapes — it
// is shown to moderation as it is, applies only to the person who chose the theme, and never on the pages where a theme
// is chosen and turned off (/designs, /me) or with ?theme=off, so a theme can never lock its owner out.
// Money (DARK Coins, bot/modules/darkCoins.js): the buyer pays the price, the author gets AUTHOR_SHARE of it, the rest stays
// with the platform. Support Pack+ takes any design free; the platform then pays the author PLUS_SHARE of the price, once
// per person and design (the purchase row is unique, the coin operations have their own keys).
const { Op } = require('sequelize');
const db = () => require('../../db');
const ap = () => require('./appearance');
const SHAPE = require('../../shared/panelShape');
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
  const welcomeBg = A.imageUrl(raw.welcomeBg); // the welcome card's own background (over the card's one)
  const layouts = require('./cardLayout').cleanAll(raw.layouts); // cards made in the constructor
  return { theme: look.theme, accent: look.accent, palette: look.palette, card: look.card, headlines, formats, modColors: mod, ...(welcomeBg ? { welcomeBg } : {}), ...(Object.keys(layouts).length ? { layouts } : {}) };
}

/** The pictures a design uses (links and gallery files): for the ownership check and for moderation. */
function mediaOf(kind, data = {}) {
  const list = kind === 'bot' ? [data.card?.bgImageUrl, data.card?.decorUrl, data.welcomeBg, ...require('./cardLayout').mediaOf(data.layouts)] : [data.media?.bg, data.media?.top];
  return [...new Set(list.filter(Boolean))];
}

/** The bot design of a server as it is now (the author made it in «Оформление»). */
function fromServer(settings) {
  const look = ap().read(settings);
  const headlines = {}; const formats = {};
  for (const k of HEADLINE_KEYS()) if (look.targets[k]?.headline) headlines[k] = look.targets[k].headline;
  for (const k of FORMAT_KEYS()) if (look.targets[k]?.format) formats[k] = look.targets[k].format;
  return cleanBot({ theme: look.theme, accent: look.accent, palette: look.palette, card: look.card, headlines, formats, modColors: look.targets.mod?.colors, welcomeBg: look.targets.welcome?.bgImageUrl, layouts: look.layouts });
}

/** The look of the bot with this design on top of a server's settings (or the defaults): for previews. */
function lookOf(data, settings = null) {
  const d = cleanBot(data);
  const look = ap().read(settings);
  look.theme = d.theme; look.accent = d.accent; look.palette = { ...d.palette }; look.card = { ...d.card };
  for (const k of HEADLINE_KEYS()) if (look.targets[k]) look.targets[k] = { ...look.targets[k], headline: d.headlines[k] || null };
  for (const k of FORMAT_KEYS()) if (look.targets[k] && d.formats[k]) look.targets[k] = { ...look.targets[k], format: d.formats[k] };
  if (d.welcomeBg && look.targets.welcome) look.targets.welcome = { ...look.targets.welcome, bgImageUrl: d.welcomeBg };
  look.layouts = d.layouts || {};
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
  // the welcome card's own background comes with a design that has one; without it the server's own stays
  if (d.welcomeBg) raw.targets.welcome = { ...cur.targets.welcome, ...(raw.targets.welcome || {}), bgImageUrl: d.welcomeBg };
  raw.layouts = d.layouts || {}; // the design's own cards; a design without them gives the built-in cards back
  settings.appearance = JSON.stringify(raw);
  return settings;
}

// ---- a panel theme: the colours of the panel's dark theme (web/styles/00-tokens.css) ----
const PANEL_KEYS = { ink: 'Фон страницы', rail: 'Меню', panel: 'Карточки', raised: 'Поднятые блоки', hairline: 'Линии', paper: 'Текст', fog: 'Второстепенный текст', ember: 'Акцент' };
const PANEL_DEFAULT = { ink: '#0e1016', rail: '#12151d', panel: '#161922', raised: '#1d2130', hairline: '#272b38', paper: '#eceef5', fog: '#a0a6ba', ember: '#9a93ff' };

// what else a panel theme may set (all optional — an older theme without them stays as it was):
//   the colours of states (success / warning / danger), a light theme of its own (the same eight colours), the corners and
//   the font of the whole panel. Only choices from these lists and checked colours: never a size or a font name typed in.
const PANEL_STATES = { success: 'Успех', warning: 'Предупреждение', danger: 'Ошибка' };
const PANEL_STATES_DEFAULT = { success: '#5cb98a', warning: '#e3a857', danger: '#ff8d93' };
const LIGHT_DEFAULT = { ink: '#f4f5f8', rail: '#ffffff', panel: '#ffffff', raised: '#eef0f5', hairline: '#dfe2ea', paper: '#16181d', fog: '#565b6b', ember: '#4338ca' };
const RADII = {
  default: { title: 'Как в панели', v: null },
  sharp: { title: 'Строгие', v: [3, 4, 6] },
  soft: { title: 'Мягкие', v: [12, 16, 20] },
  round: { title: 'Круглые', v: [18, 22, 26] }
};
const FONTS = {
  manrope: { title: 'Manrope — как в панели', css: null },
  system: { title: 'Системный', css: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif" },
  serif: { title: 'С засечками', css: "Georgia, 'Times New Roman', Times, serif" },
  mono: { title: 'Моноширинный', css: "ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, Consolas, monospace" }
};
// … and the free fonts the cards use (shared/cardFonts.js, files of the panel itself): the key of the font there in `face`
for (const [k, f] of Object.entries(require('../../shared/cardFonts').FONTS)) {
  if (f.builtin) continue;
  FONTS[k === 'mono' ? 'jetbrains' : k] = { title: f.title, css: `${f.css}, 'Manrope', sans-serif`, face: k };
}

// ---- the own CSS of a panel theme ----
const CSS_MAX = 16000;
// the functions a rule may use (selectors and values); any other — image-set(), attr(), expression(), element()… — is refused
const CSS_FUNCS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color-mix', 'var', 'calc', 'min', 'max', 'clamp',
  'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient', 'repeating-conic-gradient',
  'translate', 'translatex', 'translatey', 'translate3d', 'rotate', 'rotatex', 'rotatey', 'rotatez', 'rotate3d', 'scale', 'scalex', 'scaley', 'scale3d',
  'skew', 'skewx', 'skewy', 'matrix', 'matrix3d', 'perspective', 'cubic-bezier', 'steps', 'blur', 'brightness', 'contrast', 'drop-shadow', 'grayscale',
  'hue-rotate', 'invert', 'opacity', 'saturate', 'sepia', 'minmax', 'repeat', 'fit-content', 'not', 'is', 'where', 'has', 'nth-child', 'nth-last-child',
  'nth-of-type', 'nth-last-of-type', 'url']);
const CSS_AT = new Set(['media', 'keyframes', '-webkit-keyframes', 'supports', 'container']);
/** The own CSS of a theme checked: { css } or { error } — the text of the first thing that is not allowed. */
function cleanCss(src) {
  let css = String(src ?? '').replace(/\r\n?/g, '\n');
  if (!css.trim()) return { css: '' };
  if (css.length > CSS_MAX) return { error: `Свой CSS — не длиннее ${CSS_MAX} знаков` };
  css = css.replace(/\/\*[\s\S]*?(\*\/|$)/g, ' '); // comments out
  if (/[<\\\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(css)) return { error: 'В CSS нельзя знаки < и \\ и управляющие символы' };
  if (/javascript:|expression\s*\(|behavior\s*:|-moz-binding|@import|@font-face|@namespace|@charset/i.test(css)) return { error: 'В CSS нельзя @import, @font-face, expression, behavior и javascript:' };
  for (const m of css.matchAll(/@([a-z-]+)/gi)) if (!CSS_AT.has(m[1].toLowerCase())) return { error: `Правило @${m[1]} не поддерживается — можно @media, @supports, @container и @keyframes` };
  // a function is a name with «(» right after it (with a space between it is a name and a group, as in «and (…)»)
  for (const m of css.matchAll(/(?<![\w-])(-?[a-z][a-z0-9-]*)\(/gi)) if (!CSS_FUNCS.has(m[1].toLowerCase())) return { error: `Функция ${m[1]}() не поддерживается` };
  // url(): only the files of the design gallery, written as they are
  for (const m of css.matchAll(/url\(([^)]*)\)/gi)) {
    const u = m[1].trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!require('./designMedia').isLocal(u)) return { error: 'url() — только файлы, загруженные в «Мои файлы» галереи' };
  }
  // generated text could pretend to be the panel's own words: content only empty
  for (const m of css.matchAll(/(^|[;{\s])content\s*:\s*([^;}]*)/gi)) {
    if (!/^(""|''|none|normal)(\s*!important)?$/i.test(m[2].trim())) return { error: 'content: можно только пустым — свой текст CSS не добавляет' };
  }
  let depth = 0;
  for (const ch of css.replace(/"[^"]*"|'[^']*'/g, '')) {
    if (ch === '{') depth += 1;
    if (ch === '}') { depth -= 1; if (depth < 0) return { error: 'В CSS лишняя закрывающая скобка }' }; }
  }
  if (depth !== 0) return { error: 'В CSS не закрыта скобка {' };
  return { css: css.replace(/\n{3,}/g, '\n\n').trim() };
}

/** The checks of one set of eight colours; `dark` — a dark theme (the page must be dark) or a light one. Errors by key. */
function checkSet(c, dark, prefix = '') {
  const C = ap().contrast; const errors = {};
  if (C(c.paper, c.panel) < 7 || C(c.paper, c.ink) < 7) errors[prefix + 'paper'] = 'Текст плохо читается на фоне: нужна контрастность не меньше 7:1';
  if (C(c.fog, c.panel) < 4.5) errors[prefix + 'fog'] = 'Второстепенный текст плохо читается на карточках: нужно не меньше 4,5:1';
  if (C(c.ember, c.panel) < 3) errors[prefix + 'ember'] = 'Акцент почти не виден на карточках: нужно не меньше 3:1';
  if (dark && C(c.ink, '#000000') > 3.5) errors[prefix + 'ink'] = 'Тема панели — тёмная: фон страницы должен быть тёмным';
  if (!dark && C(c.ink, '#ffffff') > 1.6) errors[prefix + 'ink'] = 'Светлая тема: фон страницы должен быть светлым';
  return errors;
}

/** A panel theme with every value checked; errors by field when a colour is missing or a text would not read. */
function cleanPanel(raw = {}) {
  const out = {}; let errors = {};
  for (const k of Object.keys(PANEL_KEYS)) { const c = hex(raw[k]); if (c) out[k] = c; else errors[k] = 'Цвет в виде #rrggbb'; }
  if (!Object.keys(errors).length) errors = checkSet(out, true);
  const C = ap().contrast;
  for (const k of Object.keys(PANEL_STATES)) {
    if (raw[k] === undefined || raw[k] === null || raw[k] === '') continue;
    const c = hex(raw[k]);
    if (!c) { errors[k] = 'Цвет в виде #rrggbb'; continue; }
    out[k] = c;
    if (out.panel && C(c, out.panel) < 3) errors[k] = 'Цвет почти не виден на карточках: нужно не меньше 3:1';
  }
  if (raw.radius && RADII[raw.radius] && raw.radius !== 'default') out.radius = raw.radius;
  if (raw.font && FONTS[raw.font] && raw.font !== 'manrope') out.font = raw.font;
  if (raw.fontHead && FONTS[raw.fontHead] && raw.fontHead !== (out.font || 'manrope')) out.fontHead = raw.fontHead; // headings in a font of their own
  // «Устройство панели»: the menu, the cards, the buttons, the headings, the size, the pattern (shared/panelShape.js)
  const shape = SHAPE.clean(raw.shape); if (shape) out.shape = shape;
  if (raw.ember2 !== undefined && raw.ember2 !== null && raw.ember2 !== '') { // the second accent: gradients and the glow
    const c = hex(raw.ember2);
    if (!c) errors.ember2 = 'Цвет в виде #rrggbb';
    else {
      out.ember2 = c;
      if (out.panel && C(c, out.panel) < 3) errors.ember2 = 'Цвет почти не виден на карточках: нужно не меньше 3:1';
      else if (out.ember && shape && shape.buttons === 'gradient' && C(onEmberOf(out.ember), c) < 3) errors.ember2 = 'Текст кнопок плохо читается на втором акценте: выберите цвет ближе к первому';
    }
  }
  if (raw.css !== undefined && raw.css !== null) { const c = cleanCss(raw.css); if (c.error) errors.css = c.error; else if (c.css) out.css = c.css; }
  if (raw.media && typeof raw.media === 'object') { // pictures of the panel: gallery files only (the page allows its own pictures)
    const M = require('./designMedia'); const m = {};
    const n = (v, max, def) => { const x = Math.round(Number(v)); return Number.isFinite(x) && v !== '' && v !== null ? Math.max(0, Math.min(max, x)) : def; };
    for (const k of ['bg', 'top']) {
      const u = String(raw.media[k] || '').trim();
      if (!u) continue;
      if (M.isLocal(u)) m[k] = u; else errors['media_' + k] = 'Выберите файл из загруженных';
    }
    if (m.bg) { m.dim = n(raw.media.dim, 90, 55); m.blur = n(raw.media.blur, 24, 0); m.glass = n(raw.media.glass, 60, 20); }
    if (m.top) m.topDim = n(raw.media.topDim, 90, 60);
    if (m.bg || m.top) out.media = m;
  }
  if (raw.light && typeof raw.light === 'object') {
    const l = {}; const le = {};
    for (const k of Object.keys(PANEL_KEYS)) { const c = hex(raw.light[k]); if (c) l[k] = c; else le['l_' + k] = 'Цвет в виде #rrggbb'; }
    Object.assign(errors, Object.keys(le).length ? le : checkSet(l, false, 'l_'));
    out.light = l;
  }
  return { data: out, errors };
}

const onEmberOf = (ember) => (ap().contrast('#0e1016', ember) >= ap().contrast('#ffffff', ember) ? '#0e1016' : '#ffffff');
const rgba = (c, a) => `rgba(${parseInt(c.slice(1, 3), 16)}, ${parseInt(c.slice(3, 5), 16)}, ${parseInt(c.slice(5, 7), 16)}, ${a})`;
/** The panel's colour variables for one set of eight colours (the names of web/styles/00-tokens.css). */
function setVars(d, dark) {
  const { mix, contrast } = ap();
  const onEmber = contrast('#0e1016', d.ember) >= contrast('#ffffff', d.ember) ? '#0e1016' : '#ffffff';
  return {
    '--ink': d.ink, '--rail': d.rail, '--panel': d.panel, '--panel-raised': d.raised, '--hairline': d.hairline,
    '--hairline-soft': mix(d.hairline, d.panel, 0.45), '--field-border': mix(d.fog, d.panel, dark ? 0.4 : 0.1), '--paper': d.paper, '--fog': d.fog,
    '--fog-dim': mix(d.fog, d.panel, dark ? 0.18 : 0.08), '--ember': d.ember, '--ember-hover': mix(d.ember, dark ? '#ffffff' : '#000000', 0.14),
    '--ember-tint': rgba(d.ember, dark ? 0.16 : 0.12), '--ember-tint-strong': rgba(d.ember, dark ? 0.26 : 0.2), '--on-ember': onEmber, '--bg-input': dark ? d.ink : d.panel
  };
}
/** Everything a theme sets, by where it applies: dark, light (when the theme has its own) and both (corners, font). */
function panelVars(data) {
  const { data: d, errors } = cleanPanel(data);
  if (Object.keys(errors).length) return null;
  const dark = setVars(d, true);
  for (const k of Object.keys(PANEL_STATES)) if (d[k]) { dark['--' + k] = d[k]; dark[`--${k}-tint`] = rgba(d[k], 0.14); }
  const both = {};
  if (d.radius) { const [a, b, c] = RADII[d.radius].v; Object.assign(both, { '--r-control': a + 'px', '--r-container': b + 'px', '--r-modal': c + 'px' }); }
  if (d.font) Object.assign(both, { '--font-ui': FONTS[d.font].css, '--font-display': FONTS[d.font].css });
  if (d.fontHead) both['--font-display'] = FONTS[d.fontHead].css;
  if (d.ember2) both['--ember-2'] = d.ember2;
  const faceKeys = [d.font, d.fontHead].filter((k) => k && FONTS[k].face).map((k) => FONTS[k].face);
  const faces = faceKeys.length ? require('../../shared/cardFonts').fontFaceCss([...new Set(faceKeys)]) : '';
  // the shape: fixed pieces; headings of the cards follow the font of the headings when it has one
  const shape = SHAPE.css(d.shape) + (d.fontHead ? `${SHAPE.SCOPE} .card h2{font-family:var(--font-display)}` : '');
  return { dark, light: d.light ? setVars(d.light, false) : null, both, media: d.media || null, faces, shape, css: d.css || '' };
}
// The pictures of a panel theme as CSS: the address is a checked gallery path (hex and fixed characters only), the numbers
// are clamped — nothing typed by a person gets into the CSS. The page background is fixed behind everything, darkened by
// the page colour (dim %) and blurred; cards become see-through (glass %); the top bar and the side menu get their picture.
function mediaCss(m) {
  if (!m) return '';
  const M = require('./designMedia');
  const url = (u) => (M.isLocal(u) ? `url("${u}")` : null);
  let css = '';
  const shade = (v, k) => `color-mix(in srgb, var(${v}) ${k}%, transparent)`;
  if (url(m.bg)) {
    const b = m.blur || 0;
    css += 'html:root body{background:transparent}';
    css += `html:root body::before{content:"";position:fixed;inset:${-b * 2}px;z-index:-1;pointer-events:none;background:linear-gradient(${shade('--ink', m.dim)},${shade('--ink', m.dim)}),${url(m.bg)} center/cover no-repeat${b ? `;filter:blur(${b}px)` : ''}}`;
    if (m.glass) css += `html:root .card{background-color:${shade('--panel', 100 - m.glass)};-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}`;
  }
  if (url(m.top)) css += `html:root .topbar,html:root :is(.nd-panel,.with-nav>.nav-drawer .nd-panel){background-image:linear-gradient(${shade('--rail', m.topDim)},${shade('--rail', m.topDim)}),${url(m.top)};background-size:cover;background-position:center}`;
  return css;
}
const block = (sel, v) => (v && Object.keys(v).length ? `${sel}{${Object.entries(v).map(([k, c]) => `${k}:${c}`).join(';')}}` : '');
/** The CSS of a panel theme: only the panel's variables, built from checked values (nothing else can get in). */
function panelCss(data, { custom = true } = {}) {
  const v = panelVars(data);
  if (!v) return '';
  return v.faces + block('html[data-theme="dark"]:root', v.dark) + block('html[data-theme="light"]:root', v.light) + block('html:root', v.both) + v.shape + mediaCss(v.media) + (custom && v.css ? `\n${v.css}` : '');
}

// ---- a bot design from the fields of the form (web/views/designs/new.ejs) and back ----
const on = (v) => v === true || v === '1' || v === 'on' || (Array.isArray(v) && v.includes('1'));
function botFromForm(f = {}) {
  const raw = { theme: f.theme, accent: hex(f.accent), palette: {}, headlines: {}, formats: {}, modColors: {} };
  for (const k of ['bg', 'panel', 'paper', 'fog']) { const c = hex(f['p_' + k]); if (c) raw.palette[k] = c; }
  raw.card = { radius: f.card_radius, avatarShape: f.card_avatarShape, barStyle: f.card_barStyle, bgImageUrl: String(f.card_bgImageUrl || '').trim() || null, bgDim: f.card_bgDim, bgBlur: f.card_bgBlur, watermark: on(f.card_watermark), decorUrl: String(f.card_decorUrl || '').trim() || null, decorOpacity: f.card_decorOpacity, decorKey: on(f.card_decorKey) };
  raw.welcomeBg = String(f.welcomeBg || '').trim() || null;
  try { raw.layouts = JSON.parse(String(f.layouts || '{}')); } catch { raw.layouts = {}; } // the constructor's cards: one JSON field
  for (const k of HEADLINE_KEYS()) raw.headlines[k] = f['h_' + k];
  for (const k of FORMAT_KEYS()) raw.formats[k] = f['f_' + k];
  for (const k of ['warn', 'mute', 'ban']) raw.modColors[k] = f['m_' + k];
  return cleanBot(raw);
}
/** The fields of the form for a bot design (to start from a server, a design or the defaults). */
function botToForm(data) {
  const d = cleanBot(data); const f = { theme: d.theme, accent: d.accent || '' };
  for (const k of ['bg', 'panel', 'paper', 'fog']) f['p_' + k] = d.palette[k] || '';
  for (const [k, v] of Object.entries(d.card)) f['card_' + k] = v === null || v === undefined ? '' : v;
  for (const k of HEADLINE_KEYS()) f['h_' + k] = d.headlines[k] || '';
  for (const k of FORMAT_KEYS()) f['f_' + k] = d.formats[k] || '';
  for (const k of ['warn', 'mute', 'ban']) f['m_' + k] = d.modColors[k] || '';
  f.welcomeBg = d.welcomeBg || '';
  f.layouts = JSON.stringify(d.layouts || {});
  return f;
}
/** The fields of the form for a panel theme. */
function panelToForm(data) {
  const d = { ...PANEL_DEFAULT, ...(data || {}) }; const f = {};
  for (const k of Object.keys(PANEL_KEYS)) f['c_' + k] = d[k];
  for (const k of Object.keys(PANEL_STATES)) f['c_' + k] = d[k] || '';
  f.radius = d.radius || 'default'; f.font = d.font || 'manrope'; f.css = d.css || '';
  f.font_head = d.fontHead || ''; f.c_ember2 = d.ember2 || '';
  for (const k of SHAPE.KEYS) f['s_' + k] = (d.shape && d.shape[k]) || SHAPE.DEFAULTS[k];
  f.light_on = d.light ? '1' : '';
  for (const k of Object.keys(PANEL_KEYS)) f['l_' + k] = (d.light || LIGHT_DEFAULT)[k];
  const m = d.media || {};
  Object.assign(f, { media_bg: m.bg || '', media_dim: m.dim ?? 55, media_blur: m.blur ?? 0, media_glass: m.glass ?? 20, media_top: m.top || '', media_topDim: m.topDim ?? 60 });
  return f;
}
function panelFromForm(f = {}) {
  const data = {};
  for (const k of Object.keys(PANEL_KEYS)) data[k] = f['c_' + k];
  for (const k of Object.keys(PANEL_STATES)) if (String(f['c_' + k] || '').trim()) data[k] = String(f['c_' + k]).trim();
  data.radius = f.radius; data.font = f.font; data.css = String(f.css || '');
  if (String(f.font_head || '').trim()) data.fontHead = String(f.font_head).trim();
  if (String(f.c_ember2 || '').trim()) data.ember2 = String(f.c_ember2).trim();
  data.shape = {}; for (const k of SHAPE.KEYS) data.shape[k] = f['s_' + k];
  if (on(f.light_on)) { data.light = {}; for (const k of Object.keys(PANEL_KEYS)) data.light[k] = f['l_' + k]; }
  data.media = { bg: f.media_bg, dim: f.media_dim, blur: f.media_blur, glass: f.media_glass, top: f.media_top, topDim: f.media_topDim };
  return data;
}

// Two themes in one: the fields of the form split into parts, and a part can be taken from another theme («Оформление →
// Тема панели» → «Взять из другой темы»). Both are forms of panelToForm, so the result is checked by cleanPanel on saving.
const PANEL_PARTS = {
  colors: { title: 'Цвета и углы', test: (k) => /^c_/.test(k) || k === 'radius' },
  light: { title: 'Светлая тема', test: (k) => k === 'light_on' || /^l_/.test(k) },
  shape: { title: 'Устройство и плитки', test: (k) => /^s_/.test(k) },
  fonts: { title: 'Шрифты', test: (k) => k === 'font' || k === 'font_head' },
  media: { title: 'Картинки', test: (k) => /^media_/.test(k) },
  css: { title: 'Свой CSS', test: (k) => k === 'css' }
};
/** The form `base` with the parts `take` (keys of PANEL_PARTS) of the form `other`. */
function mixPanelForm(base, other, take) {
  const parts = [].concat(take || []).map(String).filter((t) => PANEL_PARTS[t]);
  const out = { ...base };
  for (const k of Object.keys(other || {})) if (parts.some((t) => PANEL_PARTS[t].test(k))) out[k] = other[k];
  return out;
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
    data: { ink: '#100d0b', rail: '#15110e', panel: '#1b1612', raised: '#241d18', hairline: '#352a22', paper: '#f4ece4', fog: '#b9a99b', ember: '#f0a35e' } },
  // examples with pictures and animation (assets/designs, drawn by scripts/design-assets.js)
  { slug: 'dark-aurora', kind: 'bot', title: 'Северное сияние', description: 'Живое сияние переливается за карточками — они приходят в Discord анимированными. Мятный акцент и круглые аватары.',
    data: { theme: 'ocean', accent: '#5ce0b8', palette: {}, card: { radius: 'soft', avatarShape: 'circle', barStyle: 'gradient', bgImageUrl: 'asset:aurora.gif', bgDim: 30, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'НОВАЯ ВЫСОТА', welcome: 'ПОД СЕВЕРНЫМ НЕБОМ', leave: 'ДО НОВЫХ СИЯНИЙ' }, formats: { levelUp: 'classic', welcome: 'classic' }, modColors: {} } },
  { slug: 'dark-synthwave', kind: 'bot', title: 'Синтвейв', description: 'Неоновая сетка бежит к полосатому солнцу. Анимированные широкие карточки — для игровых и музыкальных серверов.',
    data: { theme: 'neon', accent: '#ff5fae', palette: {}, card: { radius: 'sharp', avatarShape: 'hexagon', barStyle: 'segmented', bgImageUrl: 'asset:synth.gif', bgDim: 25, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'LEVEL UP', welcome: 'НОВЫЙ ИГРОК', leave: 'GAME OVER' }, formats: { levelUp: 'wide', welcome: 'wide', leave: 'compact' }, modColors: { warn: '#ffcf5c', mute: '#3fd4c4', ban: '#ff4d6d' } } },
  { slug: 'dark-cosmos', kind: 'bot', title: 'Космос', description: 'Мерцающие звёзды и туманность за карточками. Капсулы, круглые аватары, сиреневый акцент.',
    data: { theme: 'violet', accent: '#b59cff', palette: {}, card: { radius: 'pill', avatarShape: 'circle', barStyle: 'gradient', bgImageUrl: 'asset:cosmos.gif', bgDim: 25, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'ЕЩЁ ОДНА ОРБИТА', welcome: 'НОВАЯ ЗВЕЗДА', leave: 'УЛЕТЕЛ К ДРУГИМ ЗВЁЗДАМ' }, formats: { levelUp: 'classic', welcome: 'classic' }, modColors: {} } },
  { slug: 'dark-snowfall', kind: 'bot', title: 'Снегопад', description: 'Морозные узоры на фоне и снег, который идёт поверх карточки — пример декорации с «убрать чёрный фон».',
    data: { theme: 'ocean', accent: '#9fd8ff', palette: {}, card: { radius: 'soft', avatarShape: 'rounded', barStyle: 'solid', bgImageUrl: 'asset:frost.webp', bgDim: 35, bgBlur: 0, watermark: false, decorUrl: 'asset:snow.gif', decorOpacity: 90, decorKey: true },
      headlines: { levelUp: 'НОВЫЙ УРОВЕНЬ', welcome: 'ЗАХОДИ ГРЕТЬСЯ', leave: 'ДО ВЕСНЫ' }, formats: { levelUp: 'classic', welcome: 'classic' }, modColors: {} } },
  { slug: 'dark-campfire', kind: 'bot', title: 'Костёр', description: 'Искры поднимаются над тёмной карточкой. Тёплый оранжевый акцент — для уютных и ламповых серверов.',
    data: { theme: 'crimson', accent: '#ff8a3d', palette: {}, card: { radius: 'soft', avatarShape: 'rounded', barStyle: 'gradient', bgDim: 45, bgBlur: 0, watermark: false, decorUrl: 'asset:embers.gif', decorOpacity: 100, decorKey: true },
      headlines: { levelUp: 'РАЗГОРАЕТСЯ!', welcome: 'К КОСТРУ!', leave: 'ОГОНЁК ПОГАС' }, formats: { levelUp: 'classic', welcome: 'compact', leave: 'compact' }, modColors: { warn: '#ffb347', mute: '#c9a0ff', ban: '#ff5a4f' } } },
  { slug: 'dark-panel-cosmos', kind: 'panel', title: 'Космос', description: 'Вся панель — на фоне мерцающих звёзд, карточки полупрозрачные. В верхней панели и меню — тоже космос.',
    data: { ink: '#07061a', rail: '#0d0b24', panel: '#13102e', raised: '#1b1740', hairline: '#2a2552', paper: '#eeeaff', fog: '#aaa3d0', ember: '#b59cff',
      media: { bg: 'asset:cosmos.gif', dim: 35, blur: 0, glass: 30, top: 'asset:cosmos.gif', topDim: 55 } } },
  { slug: 'dark-panel-aurora', kind: 'panel', title: 'Северное сияние', description: 'Сияние переливается за панелью, слегка размытое; стеклянные карточки и мятный акцент.',
    data: { ink: '#06101a', rail: '#0a1722', panel: '#0f1e2b', raised: '#15293a', hairline: '#21384b', paper: '#e8f4f6', fog: '#9db8c2', ember: '#5ce0b8',
      media: { bg: 'asset:aurora.gif', dim: 45, blur: 2, glass: 35 } } },
  { slug: 'dark-panel-dusk', kind: 'panel', title: 'Сумерки', description: 'Закат над холмами за панелью и в меню. Тёплый персиковый акцент, спокойная картинка без анимации.',
    data: { ink: '#120a14', rail: '#180e1b', panel: '#1f1322', raised: '#2a1a2e', hairline: '#3a2640', paper: '#f7ece8', fog: '#c3a9b4', ember: '#ff9c6b',
      media: { bg: 'asset:dusk.webp', dim: 40, blur: 0, glass: 30, top: 'asset:dusk.webp', topDim: 60 } } },
  // examples made with the constructor of cards and with «Устройство панели» (bot/modules/designExamples.js)
  ...require('./designExamples').BOT,
  ...require('./designExamples').PANEL
];

// 'asset:<file>' in the data of an official design: a picture of assets/designs, put into the gallery's storage
async function withAssets(v) {
  if (typeof v === 'string' && v.startsWith('asset:')) return require('./designMedia').importAsset(v.slice(6));
  if (Array.isArray(v)) return Promise.all(v.map(withAssets));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = await withAssets(x); return o; }
  return v;
}

let seeded = null;
/** Makes sure the designs of Dark are in the table (once per process; a changed one in the code is updated). */
function ensureOfficial() {
  seeded = seeded || (async () => {
    const { Design } = db();
    for (const o of OFFICIAL) {
      const raw = await withAssets(o.data);
      const data = JSON.stringify(o.kind === 'bot' ? cleanBot(raw) : cleanPanel(raw).data);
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
  // a gallery file in a design must be the author's own upload or a picture of Dark's designs (not one from a design they took)
  const M = require('./designMedia');
  for (const u of mediaOf(kind, clean)) if (M.isLocal(u) && !(await M.owns(id, u)) && !(await M.isDark(u))) throw new DesignError('В дизайне можно использовать только свои загруженные файлы или картинки дизайнов Dark.');
  const { Design, inTransaction } = db();
  return inTransaction(async (transaction) => {
    const waiting = await Design.count({ where: { authorId: id, status: 'pending' }, transaction });
    if (waiting >= MAX_PENDING) throw new DesignError(`На проверке уже ${MAX_PENDING} ваших дизайнов — дождитесь решения.`);
    return Design.create({ authorId: id, kind, title: t, description: text(description, 500) || null, price: p, data: JSON.stringify(clean), status: 'pending' }, { transaction });
  });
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
async function panelCssOf(userId, { custom = true } = {}) {
  const id = String(userId || '');
  if (!id) return '';
  let hit = panelCache.get(id);
  if (!hit || Date.now() - hit.at >= 60_000) {
    let data = null;
    try {
      const pref = await db().UserPref.findByPk(id, { attributes: ['userId', 'panelDesignId', 'panelTheme'] });
      if (pref?.panelDesignId) { // a theme of the gallery the person chose
        const d = await get(pref.panelDesignId);
        if (d && d.kind === 'panel' && d.status !== 'rejected' && (await owns(id, d))) data = dataOf(d);
      }
      if (!data) { const own = ownOf(pref); if (own.on) data = own.data; } // else their own theme of «Оформление»
    } catch { data = null; }
    hit = { at: Date.now(), css: data ? panelCss(data) : '', base: data ? panelCss(data, { custom: false }) : '' };
    panelCache.set(id, hit);
    if (panelCache.size > 5000) panelCache.delete(panelCache.keys().next().value);
  }
  return custom ? hit.css : hit.base;
}

// ---- the person's own panel theme, made in «Оформление → Тема панели»: no gallery, no moderation — only they see it ----
function ownOf(pref) {
  let v = null; try { v = JSON.parse(pref?.panelTheme || 'null'); } catch { v = null; }
  if (!v || typeof v !== 'object' || !v.data) return { on: false, data: null };
  const { data, errors } = cleanPanel(v.data);
  return Object.keys(errors).length ? { on: false, data: null } : { on: v.on === true, data };
}
/** The own theme of a person: { on, data } (data null when they have none). */
async function ownPanel(userId) {
  const pref = await db().UserPref.findByPk(String(userId), { attributes: ['userId', 'panelDesignId', 'panelTheme'] });
  return { ...ownOf(pref), designId: pref?.panelDesignId || null };
}
/** Saves and turns on the own theme (a gallery theme chosen before steps aside). Throws with fieldErrors when a value is wrong. */
async function saveOwnPanel(userId, raw) {
  const { data, errors } = cleanPanel(raw);
  if (Object.keys(errors).length) { const e = new DesignError('Проверьте отмеченные поля темы.'); e.fieldErrors = errors; throw e; }
  const id = String(userId);
  await db().UserPref.upsert({ userId: id, panelTheme: JSON.stringify({ on: true, data }), panelDesignId: null });
  panelCache.delete(id);
  return data;
}
/** Turns the own theme off (it stays kept, to turn on again) or removes it. */
async function ownPanelOff(userId, { remove = false } = {}) {
  const id = String(userId);
  const own = await ownPanel(id);
  await db().UserPref.upsert({ userId: id, panelTheme: remove || !own.data ? null : JSON.stringify({ on: false, data: own.data }) });
  panelCache.delete(id);
}

/** Chooses the person's panel theme (null — the panel's own). They must have the design. */
async function setPanelTheme(userId, designId) {
  const id = String(userId);
  let value = null;
  if (designId) {
    const d = await get(designId);
    if (!d || d.kind !== 'panel' || !(await owns(id, d))) throw new DesignError('Сначала возьмите эту тему в галерее.');
    value = d.id;
    await noteUse(id, d);
  }
  await db().UserPref.upsert({ userId: id, panelDesignId: value });
  // «Вернуть обычную тему» means the panel's own look: an own theme of «Оформление» is turned off too (it stays kept)
  if (!value) { const own = await ownPanel(id); if (own.on) await db().UserPref.upsert({ userId: id, panelTheme: JSON.stringify({ on: false, data: own.data }) }); }
  panelCache.delete(id);
  return value;
}

/**
 * A design of Dark is the person's without «Взять» (owns() says so), so the counter «взяли» counted none of them: the first time
 * a person puts one on a server or on their panel, they are written down once (via free) and the counter grows by one.
 */
async function noteUse(userId, d) {
  const id = String(userId || '');
  if (!d?.official || !/^\d{15,25}$/.test(id)) return;
  const { DesignPurchase, Design, inTransaction } = db();
  if (await DesignPurchase.findOne({ where: { designId: d.id, userId: id }, attributes: ['id'] })) return;
  await inTransaction(async (t) => {
    await DesignPurchase.create({ designId: d.id, userId: id, via: 'free', price: 0, authorShare: 0 }, { transaction: t });
    await Design.increment('installs', { by: 1, where: { id: d.id }, transaction: t });
  }).catch((err) => { if (!(/UNIQUE/i.test(String(err?.message)) || err?.name === 'SequelizeUniqueConstraintError')) throw err; });
}

/** Puts a bot design the person has on a server (the caller checked their right to change the server's look). */
async function installOnServer(userId, designId, settings) {
  const d = await get(designId);
  if (!d || d.kind !== 'bot' || !(await owns(userId, d))) throw new DesignError('Сначала возьмите этот дизайн в галерее.');
  if (d.status === 'rejected') throw new DesignError('Этот дизайн не прошёл проверку.');
  applyToServer(settings, dataOf(d));
  await settings.save();
  ap().forget(settings.guildId);
  await noteUse(userId, d);
  return d;
}

module.exports = {
  DesignError, KINDS, STATUS, MAX_PRICE, AUTHOR_SHARE, PLUS_SHARE, MAX_PENDING, PLUS_MONTHLY, PANEL_KEYS, PANEL_DEFAULT, OFFICIAL,
  cleanBot, fromServer, lookOf, applyToServer, cleanPanel, cleanCss, CSS_MAX, panelCss, panelVars, mediaOf, mediaCss, botFromForm, botToForm, panelToForm, panelFromForm, PANEL_PARTS, mixPanelForm, PANEL_STATES, PANEL_STATES_DEFAULT, SHAPE, LIGHT_DEFAULT, RADII, FONTS, ensureOfficial, dataOf, list, get, visibleTo, owns, library,
  offerFor, acquire, submit, withdraw, moderate, pending, mine, earnings, panelCssOf, setPanelTheme, installOnServer, noteUse, ownPanel, saveOwnPanel, ownPanelOff
};
