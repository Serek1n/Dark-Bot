// The card constructor: a picture card made by hand — any size, and on it the elements a person puts where they like:
// boxes, texts with variables, the avatar, the XP line, a ring, pictures of the design gallery. It replaces the built-in
// drawing of /profile, the level-up, the welcome and the farewell card when the server's look (or a design) has a layout
// for that card. The theme, its colours, the background picture (also animated), the decoration and the watermark of the
// look stay: the layout is drawn on the same plate (rankCard.paintCard) and finished the same way (rankCard.finish).
//
// A layout is data only, checked by clean(): known element types, numbers clamped, colours #rrggbb or a colour of the
// theme by name, fonts from shared/cardFonts.js by key, pictures only files of the design gallery. A text is drawn as a
// text — nothing in it is run or parsed except the {variables} of the list below.
const path = require('path');
const fs = require('fs');
const F = require('../../shared/cardFonts');

const KINDS = {
  profile: { title: 'Профиль /profile', w: 900, h: 420 },
  levelUp: { title: 'Новый уровень', w: 900, h: 260 },
  welcome: { title: 'Приветствие', w: 900, h: 300 },
  leave: { title: 'Прощание', w: 900, h: 300 }
};
const TYPES = { box: 'Фигура', text: 'Текст', avatar: 'Аватар', bar: 'Полоса опыта', ring: 'Кольцо опыта', image: 'Картинка' };
// the colours of the theme an element may name instead of a #rrggbb (so a layout follows the server's theme)
const TOKENS = { accent: 'Акцент', accentLight: 'Акцент светлый', accentDeep: 'Акцент тёмный', bg: 'Фон', panel: 'Плитки', raised: 'Поднятые плитки', hairline: 'Линии', paper: 'Текст', fog: 'Подписи', track: 'Дорожка полосы', white: 'Белый', black: 'Чёрный' };
// the variables of a text; a card that has no such figure shows an empty string
const VARS = {
  name: 'имя участника', server: 'название сервера', level: 'уровень', oldLevel: 'прошлый уровень (новый уровень)', xp: 'опыт на уровне',
  xpNeeded: 'опыта до уровня', percent: 'процент уровня', rank: 'место', members: 'участников на сервере', coins: 'монеты', coinName: 'название монет',
  crystals: 'кристаллы', crystalName: 'название кристаллов', messages: 'сообщений', voice: 'время в голосе', chatXp: 'опыт за чат', voiceXp: 'опыт за голос',
  reward: 'награда за уровень', headline: 'заголовок карточки из «Оформления»', badge: 'значок сезона'
};
const MAX_ITEMS = 60;
const HEX = /^#[0-9a-f]{6}$/i;

const int = (v, min, max, def) => { const n = Math.round(Number(v)); return v !== '' && v !== null && v !== undefined && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };
const color = (v, def = null) => { const s = String(v ?? '').trim(); if (HEX.test(s)) return s.toLowerCase(); return Object.prototype.hasOwnProperty.call(TOKENS, s) ? s : def; };
const pick = (v, list, def) => (list.includes(v) ? v : def);
const text = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').slice(0, max);

/** One element with every field checked, or null when it is not an element. */
function cleanItem(raw) {
  if (!raw || typeof raw !== 'object' || !TYPES[raw.type]) return null;
  const o = {
    type: raw.type,
    x: int(raw.x, -1500, 3000, 0), y: int(raw.y, -1500, 3000, 0), w: int(raw.w, 1, 3000, 100), h: int(raw.h, 1, 3000, 40),
    opacity: int(raw.opacity, 0, 100, 100)
  };
  const name = text(raw.name, 40).replace(/\n/g, ' ').trim(); if (name) o.name = name; // the label in the list of layers
  if (raw.hidden === true) o.hidden = true;
  switch (o.type) {
    case 'box':
      Object.assign(o, { fill: raw.fill === 'none' ? 'none' : color(raw.fill, 'panel'), fill2: color(raw.fill2), angle: int(raw.angle, 0, 360, 90), radius: int(raw.radius, 0, 1500, 16), stroke: color(raw.stroke), strokeW: int(raw.strokeW, 0, 60, 0), shadow: int(raw.shadow, 0, 80, 0) });
      break;
    case 'text':
      Object.assign(o, { text: text(raw.text, 400), font: F.isFont(raw.font) ? raw.font : 'manropeBold', size: int(raw.size, 6, 300, 32), color: color(raw.color, 'paper'), align: pick(raw.align, ['left', 'center', 'right'], 'left'), valign: pick(raw.valign, ['top', 'middle', 'bottom'], 'top'), upper: raw.upper === true, spacing: int(raw.spacing, -10, 60, 0), lineHeight: int(raw.lineHeight, 80, 250, 120), shadow: int(raw.shadow, 0, 60, 0), shadowColor: color(raw.shadowColor, 'black') });
      break;
    case 'avatar':
      Object.assign(o, { shape: pick(raw.shape, ['circle', 'rounded', 'square', 'hexagon', 'theme'], 'theme'), radius: int(raw.radius, 0, 1500, 28), ring: color(raw.ring), ringW: int(raw.ringW, 0, 60, 0) });
      break;
    case 'bar':
      Object.assign(o, { value: pick(raw.value, ['xp', 'fixed'], 'xp'), fixed: int(raw.fixed, 0, 100, 60), fill: color(raw.fill, 'accent'), fill2: color(raw.fill2), track: color(raw.track, 'track'), radius: int(raw.radius, 0, 1500, 8), segments: int(raw.segments, 0, 80, 0), gap: int(raw.gap, 0, 40, 4) });
      break;
    case 'ring':
      Object.assign(o, { value: pick(raw.value, ['xp', 'fixed'], 'xp'), fixed: int(raw.fixed, 0, 100, 60), fill: color(raw.fill, 'accent'), fill2: color(raw.fill2), track: color(raw.track, 'track'), width: int(raw.width, 1, 200, 10), start: int(raw.start, -360, 360, -90), glow: int(raw.glow, 0, 80, 0) });
      break;
    case 'image': {
      const M = require('./designMedia');
      const src = String(raw.src || '').trim();
      Object.assign(o, { src: M.isLocal(src) ? src : null, fit: pick(raw.fit, ['cover', 'contain', 'stretch'], 'cover'), radius: int(raw.radius, 0, 1500, 0) });
      break;
    }
    default: return null;
  }
  return o;
}

/** A layout with every field checked; null when it has no elements (the card is then drawn as before). */
function clean(raw, kind) {
  if (!raw || typeof raw !== 'object' || !KINDS[kind]) return null;
  const def = KINDS[kind];
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, MAX_ITEMS).map(cleanItem).filter(Boolean);
  if (!items.length) return null;
  return { w: int(raw.w, 200, 1400, def.w), h: int(raw.h, 80, 1000, def.h), items };
}
/** Every card's layout of a look: { profile, levelUp, welcome, leave } — only the ones that have one. */
function cleanAll(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of Object.keys(KINDS)) { const l = clean(raw[k], k); if (l) out[k] = l; }
  return out;
}
/** The gallery files a layout uses (for the ownership check and for moderation). */
function mediaOf(layouts = {}) {
  const out = [];
  for (const l of Object.values(layouts || {})) for (const it of l?.items || []) if (it.type === 'image' && it.src) out.push(it.src);
  return out;
}

// ---- drawing ----
let fontsDone = false;
function ensureLayoutFonts() {
  if (fontsDone) return;
  const { GlobalFonts } = require('@napi-rs/canvas');
  const dir = path.join(__dirname, '..', '..', 'web', 'public', 'fonts', 'extra');
  for (const k of F.KEYS.filter(F.extra)) {
    for (const sub of ['latin', 'cyrillic']) {
      const file = path.join(dir, `${k}-${sub}.woff2`);
      if (fs.existsSync(file)) GlobalFonts.registerFromPath(file, `DX_${k}_${sub}`);
    }
  }
  fontsDone = true;
}
/** The canvas font of a key (the extra fonts are two files: Latin and Cyrillic; DejaVu draws whatever they lack). */
function fontOf(key, px) {
  const f = F.FONTS[key] || F.FONTS.manropeBold;
  if (f.builtin) return `${px}px ${f.builtin}, ${f.weight > 500 ? 'CardFallbackBold' : 'CardFallback'}`;
  return `${px}px DX_${key}_latin, DX_${key}_cyrillic, ${f.weight > 500 ? 'CardFallbackBold' : 'CardFallback'}`;
}
function paint(C, c) {
  if (!c) return null;
  if (HEX.test(c)) return c;
  return { accent: C.ember, accentLight: C.emberLight, accentDeep: C.emberDeep, bg: C.bg, panel: C.panel, raised: C.raised, hairline: C.hairline, paper: C.paper, fog: C.fog, track: C.track, white: '#ffffff', black: '#000000' }[c] || null;
}
const alpha = (hex, a) => `${hex}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')}`;

/** {name}, {level}… → the card's figures; an unknown or missing one is left out. */
function fill(tpl, vars) {
  return String(tpl || '').replace(/\{([a-zA-Z]{2,16})\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(VARS, k) ? String(vars[k] ?? '') : ''));
}
/** The lines of a text in a box: its own line breaks, then words wrapped to the width (a word too long is cut). */
function wrap(ctx, str, width) {
  const out = [];
  for (const para of String(str).split('\n')) {
    const words = para.split(/(\s+)/); let line = '';
    for (const w of words) {
      const next = line + w;
      if (line && ctx.measureText(next.trimEnd()).width > width) { out.push(line.trimEnd()); line = w.trimStart(); } else line = next;
    }
    out.push(line.trimEnd());
    if (out.length > 60) break;
  }
  return out;
}
function gradient(ctx, x, y, w, h, angle, a, b) {
  const rad = (angle - 90) * Math.PI / 180; const cx = x + w / 2; const cy = y + h / 2;
  const len = (Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))) / 2;
  const g = ctx.createLinearGradient(cx - Math.cos(rad) * len, cy - Math.sin(rad) * len, cx + Math.cos(rad) * len, cy + Math.sin(rad) * len);
  g.addColorStop(0, a); g.addColorStop(1, b);
  return g;
}

const imgCache = new Map(); // a gallery file → its image (the first frame of a GIF), ten minutes
async function galleryImage(url) {
  const hit = imgCache.get(url);
  if (hit && hit.exp > Date.now()) return hit.p;
  const M = require('./designMedia');
  const p = fs.promises.readFile(M.fileOf(url)).then((b) => require('@napi-rs/canvas').loadImage(b)).catch(() => null);
  imgCache.set(url, { p, exp: Date.now() + 10 * 60_000 });
  if (imgCache.size > 200) imgCache.delete(imgCache.keys().next().value);
  return p;
}

async function drawItem(ctx, it, vars, C, kit) {
  const { roundRect, shapePath, loadAvatar } = kit;
  const { x, y, w, h } = it;
  ctx.save();
  ctx.globalAlpha = it.opacity / 100;
  const r = (rad) => Math.max(0, Math.min(rad, w / 2, h / 2));
  if (it.type === 'box') {
    if (it.shadow) { ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = it.shadow; ctx.shadowOffsetY = Math.round(it.shadow / 4); }
    if (it.fill !== 'none') {
      const a = paint(C, it.fill) || C.panel; const b = paint(C, it.fill2);
      ctx.fillStyle = b ? gradient(ctx, x, y, w, h, it.angle, a, b) : a;
      roundRect(ctx, x, y, w, h, r(it.radius)); ctx.fill();
    }
    ctx.shadowColor = 'transparent';
    if (it.stroke && it.strokeW) { ctx.strokeStyle = paint(C, it.stroke); ctx.lineWidth = it.strokeW; roundRect(ctx, x + it.strokeW / 2, y + it.strokeW / 2, w - it.strokeW, h - it.strokeW, Math.max(0, r(it.radius) - it.strokeW / 2)); ctx.stroke(); }
  } else if (it.type === 'text') {
    let str = fill(it.text, vars); if (it.upper) str = str.toUpperCase();
    if (str.trim()) {
      ctx.letterSpacing = `${it.spacing}px`;
      let px = it.size; let lines;
      for (;;) { // smaller until the lines fit the box, in height and a word too long in width (never below 6 px)
        ctx.font = fontOf(it.font, px); lines = wrap(ctx, str, w);
        const fits = lines.length * px * it.lineHeight / 100 <= h + px * 0.25 && lines.every((ln) => ctx.measureText(ln).width <= w + 2);
        if (fits || px <= 6) break;
        px = Math.max(6, Math.floor(px * 0.92));
      }
      const lh = px * it.lineHeight / 100; const total = lines.length * lh;
      let ty = it.valign === 'middle' ? y + (h - total) / 2 : it.valign === 'bottom' ? y + h - total : y;
      ctx.textBaseline = 'top'; ctx.fillStyle = paint(C, it.color) || C.paper;
      ctx.textAlign = it.align; const tx = it.align === 'center' ? x + w / 2 : it.align === 'right' ? x + w : x;
      if (it.shadow) { ctx.shadowColor = alpha(paint(C, it.shadowColor) || '#000000', 0.7); ctx.shadowBlur = it.shadow; }
      ctx.beginPath(); ctx.rect(x - 4, y - px, w + 8, h + px * 2); ctx.clip(); // a text stays near its box
      for (const line of lines) { ctx.fillText(kit.truncateToWidth(ctx, line, w + 2), tx, ty + (lh - px) / 2); ty += lh; }
    }
  } else if (it.type === 'avatar') {
    const size = Math.min(w, h); const ax = x + (w - size) / 2; const ay = y + (h - size) / 2;
    const shape = it.shape === 'theme' ? ((C.style && C.style.avatarShape) || 'rounded') : it.shape;
    const rad = shape === 'square' ? 0 : it.shape === 'theme' && C.style && Number.isFinite(C.style.avatarK) ? Math.round(size * C.style.avatarK) : it.radius;
    const sh = shape === 'square' ? 'rounded' : shape;
    if (it.ring && it.ringW) { ctx.fillStyle = paint(C, it.ring); shapePath(ctx, sh, ax - it.ringW, ay - it.ringW, size + it.ringW * 2, rad + it.ringW); ctx.fill(); }
    ctx.save(); shapePath(ctx, sh, ax, ay, size, Math.min(rad, size / 2)); ctx.clip();
    let img = null;
    if (vars.avatarURL) img = await loadAvatar(vars.avatarURL).catch(() => null);
    if (img) ctx.drawImage(img, ax, ay, size, size);
    else {
      ctx.fillStyle = C.raised; ctx.fillRect(ax, ay, size, size);
      ctx.fillStyle = C.ember; ctx.font = fontOf('manropeBold', Math.round(size * 0.48)); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText((String(vars.name || '?').trim()[0] || '?').toUpperCase(), ax + size / 2, ay + size / 2);
    }
    ctx.restore();
  } else if (it.type === 'bar') {
    const part = it.value === 'fixed' ? it.fixed / 100 : Math.max(0, Math.min(1, Number(vars.ratio) || 0));
    const a = paint(C, it.fill) || C.ember; const b = paint(C, it.fill2); const track = paint(C, it.track) || C.track;
    if (it.segments > 1) {
      const n = it.segments; const sw = (w - it.gap * (n - 1)) / n; const lit = Math.round(part * n);
      for (let i = 0; i < n; i++) { ctx.fillStyle = i < lit ? (b && i === lit - 1 ? b : a) : track; roundRect(ctx, x + i * (sw + it.gap), y, Math.max(1, sw), h, Math.min(it.radius, sw / 2, h / 2)); ctx.fill(); }
    } else {
      ctx.fillStyle = track; roundRect(ctx, x, y, w, h, r(it.radius)); ctx.fill();
      if (part > 0) {
        const fw = Math.max(Math.min(h, w), w * part);
        ctx.save(); roundRect(ctx, x, y, w, h, r(it.radius)); ctx.clip();
        ctx.fillStyle = b ? gradient(ctx, x, y, fw, h, 90, a, b) : a; roundRect(ctx, x, y, fw, h, r(it.radius)); ctx.fill();
        ctx.restore();
      }
    }
  } else if (it.type === 'ring') {
    const part = it.value === 'fixed' ? it.fixed / 100 : Math.max(0, Math.min(1, Number(vars.ratio) || 0));
    const cx = x + w / 2; const cy = y + h / 2; const rr = Math.max(1, Math.min(w, h) / 2 - it.width / 2);
    ctx.lineWidth = it.width; ctx.strokeStyle = paint(C, it.track) || C.track;
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke();
    if (part > 0) {
      const a = paint(C, it.fill) || C.ember; const b = paint(C, it.fill2);
      ctx.strokeStyle = b ? gradient(ctx, cx - rr, cy - rr, rr * 2, rr * 2, 90, a, b) : a; ctx.lineCap = 'round';
      if (it.glow) { ctx.shadowColor = alpha(a, 0.7); ctx.shadowBlur = it.glow; }
      const s = it.start * Math.PI / 180;
      // a whole turn is drawn as a circle (an arc of exactly 2π from the start draws nothing in Skia)
      if (part >= 0.999) { ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.closePath(); } else { ctx.beginPath(); ctx.arc(cx, cy, rr, s, s + Math.PI * 2 * part); }
      ctx.stroke();
    }
  } else if (it.type === 'image' && it.src) {
    const img = await galleryImage(it.src);
    if (img) {
      ctx.save(); roundRect(ctx, x, y, w, h, r(it.radius)); ctx.clip();
      if (it.fit === 'stretch') ctx.drawImage(img, x, y, w, h);
      else {
        const k = it.fit === 'cover' ? Math.max(w / img.width, h / img.height) : Math.min(w / img.width, h / img.height);
        const iw = img.width * k; const ih = img.height * k;
        ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

/** Draws a layout with the card's figures (vars: from varsOf) in the look's colours C → PNG or GIF (rankCard.finish);
 *  still: a PNG with the first frame of an animated background (the constructor's quick preview). */
async function render(layout, vars, C, { still = false } = {}) {
  const { cardKit } = require('./rankCard');
  const kit = cardKit;
  kit.ensureFonts(); ensureLayoutFonts();
  C = C || kit.COLORS;
  await kit.prepareStyle(C);
  const { canvas, ctx } = kit.makeCanvas(layout.w, layout.h);
  kit.paintCard(ctx, layout.w, layout.h, C);
  ctx.save();
  kit.roundRect(ctx, 0, 0, layout.w, layout.h, kit.cardRadius(C)); ctx.clip(); // nothing out of the plate's corners
  for (const it of layout.items) if (!it.hidden) await drawItem(ctx, it, vars, C, kit);
  ctx.restore();
  kit.paintWatermark(ctx, layout.w, layout.h, C);
  return kit.finish(canvas, C, { still });
}

/** The figures of a card for its texts, from the data each card is drawn with. */
function varsOf(kind, d = {}) {
  const { fmt } = require('./rankCard').cardKit;
  const n = (v) => (v === undefined || v === null || v === '' ? '' : fmt(v));
  const secs = Math.max(0, Math.floor(Number(d.voiceSeconds) || 0));
  const voice = secs >= 3600 ? `${Math.floor(secs / 3600)} ч ${Math.floor((secs % 3600) / 60)} мин` : `${Math.floor(secs / 60)} мин`;
  const ratio = d.xpNeeded > 0 ? Math.max(0, Math.min(1, d.xpIntoLevel / d.xpNeeded)) : kind === 'levelUp' ? 1 : 0;
  return {
    name: d.username || '', avatarURL: d.avatarURL || null, server: d.serverName || d.server || '', level: n(d.level),
    oldLevel: n(Number.isFinite(Number(d.oldLevel)) ? d.oldLevel : (d.level ? d.level - 1 : '')), xp: n(d.xpIntoLevel), xpNeeded: n(d.xpNeeded),
    percent: d.xpNeeded > 0 ? String(Math.round(ratio * 100)) : '', rank: n(d.rank), members: n(d.memberCount ?? d.totalMembers),
    coins: n(d.balance), coinName: d.currencyName || '', crystals: n(d.crystals), crystalName: d.crystalName || '', messages: n(d.messageCount),
    voice: d.voiceSeconds !== undefined ? voice : '', chatXp: n(d.chatXp), voiceXp: n(d.voiceXp), reward: d.reward || '', headline: d.headline || '', badge: d.badge || '',
    ratio
  };
}

// the figures of the constructor's preview (the panel draws a card being made with them)
const SAMPLE = { level: 12, oldLevel: 11, xpIntoLevel: 340, xpNeeded: 900, balance: 1520, crystals: 7, messageCount: 812, voiceSeconds: 41000, chatXp: 5040, voiceXp: 3010, rank: 3, totalMembers: 120, memberCount: 128 };
const HEADLINES = { levelUp: 'НОВЫЙ УРОВЕНЬ', welcome: 'ДОБРО ПОЖАЛОВАТЬ', leave: 'ДО ВСТРЕЧИ' };
/** A layout drawn with sample figures, still (the preview of the constructor); who: the name, the avatar, the server… */
function sketch(kind, layout, C, who = {}) {
  const d = { ...SAMPLE, username: 'Участник', serverName: 'Ваш сервер', currencyName: 'монеты', crystalName: 'кристаллы', reward: '+3 кристаллы · роль Актив', ...who };
  if (kind === 'leave') d.memberCount = Math.max(0, d.memberCount - 1);
  d.headline = who.headline || HEADLINES[kind] || '';
  return render(layout, varsOf(kind, d), C, { still: true });
}

// ---- starting points: the built-in cards as layouts, to change rather than to begin from nothing ----
const T = (o) => ({ type: 'text', font: 'manropeBold', size: 32, color: 'paper', align: 'left', ...o });
function tile(x, y, w, h, value, label) {
  return [
    { type: 'box', name: 'Плитка', x, y, w, h, fill: 'panel', radius: 16, stroke: 'hairline', strokeW: 1 },
    T({ name: 'Число', x: x + 22, y: y + 16, w: w - 44, h: 48, size: 44, text: value }),
    { type: 'box', name: 'Черта', x: x + 22, y: y + 70, w: 4, h: 22, fill: 'accent', radius: 2 },
    T({ name: 'Подпись', x: x + 34, y: y + 69, w: w - 56, h: 26, size: 22, font: 'manrope', color: 'fog', text: label })
  ];
}
const STARTS = {
  profile: () => {
    const tw = 266; const xs = [34, 34 + tw + 14, 34 + (tw + 14) * 2];
    return { w: 900, h: 420, items: [
      { type: 'avatar', name: 'Аватар', x: 34, y: 34, w: 148, h: 148, shape: 'theme', ring: 'accent', ringW: 5 },
      T({ name: 'Имя', x: 210, y: 34, w: 656, h: 60, size: 48, text: '{name}' }),
      T({ name: 'Уровень и место', x: 210, y: 104, w: 380, h: 34, size: 28, font: 'manrope', text: '{level} уровень · #{rank} из {members}', opacity: 85 }),
      T({ name: 'Опыт', x: 596, y: 106, w: 270, h: 30, size: 26, color: 'accentLight', align: 'right', text: '{xp} / {xpNeeded} XP' }),
      { type: 'bar', name: 'Полоса опыта', x: 210, y: 152, w: 656, h: 16, fill: 'accentDeep', fill2: 'accentLight', radius: 8 },
      ...tile(xs[0], 206, tw, 88, '{coins}', '{coinName}'), ...tile(xs[1], 206, tw, 88, '{crystals}', '{crystalName}'), ...tile(xs[2], 206, tw, 88, '{messages}', 'сообщений'),
      ...tile(xs[0], 306, tw, 88, '{voice}', 'в голосе'), ...tile(xs[1], 306, tw, 88, '{chatXp}', 'XP за чат'), ...tile(xs[2], 306, tw, 88, '{voiceXp}', 'XP за голос')
    ] };
  },
  levelUp: () => ({ w: 900, h: 260, items: [
    { type: 'avatar', name: 'Аватар', x: 44, y: 55, w: 150, h: 150, shape: 'theme', ring: 'accent', ringW: 4 },
    T({ name: 'Заголовок', x: 232, y: 50, w: 420, h: 26, size: 20, color: 'accent', text: '{headline}', upper: true, spacing: 1 }),
    T({ name: 'Имя', x: 232, y: 82, w: 420, h: 58, size: 48, text: '{name}' }),
    T({ name: 'Уровни', x: 232, y: 146, w: 420, h: 32, size: 26, font: 'manrope', color: 'fog', text: 'Уровень {oldLevel} → {level}' }),
    T({ name: 'Награда', x: 232, y: 188, w: 420, h: 28, size: 21, color: 'accentLight', text: '{reward}' }),
    { type: 'ring', name: 'Кольцо', x: 682, y: 52, w: 156, h: 156, width: 10, fill: 'accentDeep', fill2: 'accentLight', glow: 18, value: 'fixed', fixed: 100 },
    T({ name: 'Уровень', x: 682, y: 90, w: 156, h: 60, size: 58, align: 'center', text: '{level}' }),
    T({ name: 'Подпись кольца', x: 682, y: 152, w: 156, h: 24, size: 19, color: 'fog', align: 'center', text: 'УРОВЕНЬ' })
  ] }),
  welcome: (leave = false) => ({ w: 900, h: 300, items: [
    { type: 'avatar', name: 'Аватар', x: 48, y: 64, w: 172, h: 172, shape: 'theme', ring: 'accent', ringW: 4 },
    T({ name: 'Заголовок', x: 268, y: 62, w: 588, h: 26, size: 20, color: 'accent', text: '{headline}', upper: true, spacing: 1 }),
    T({ name: 'Имя', x: 268, y: 94, w: 588, h: 58, size: 48, text: '{name}' }),
    T({ name: 'Строка', x: 268, y: 156, w: 588, h: 32, size: 26, font: 'manrope', color: 'fog', text: leave ? 'покинул(а) сервер {server}' : 'на сервер {server}' }),
    { type: 'box', name: 'Плашка', x: 268, y: 200, w: 330, h: 42, fill: 'raised', radius: 21 },
    T({ name: 'Счётчик', x: 286, y: 200, w: 300, h: 42, size: 21, color: 'accentLight', valign: 'middle', text: leave ? 'Нас осталось: {members}' : 'Вы наш участник № {members}' })
  ] })
};
// ---- ready templates: a whole different look of a card in one click (then changed like any layout) ----
// the lines of each card: a big one, a second one, a small one, and what the XP part shows
const LINES = {
  profile: { title: '{name}', sub: '{level} уровень · #{rank} из {members}', small: '{coins} {coinName} · {messages} сообщений · {voice} в голосе', meter: '{xp} / {xpNeeded} XP', bar: 'xp' },
  levelUp: { title: '{name}', sub: 'Уровень {oldLevel} → {level}', small: '{reward}', meter: '{headline}', bar: 'fixed' },
  welcome: { title: '{name}', sub: '{headline}', small: 'Вы наш участник № {members}', meter: '{server}', bar: null },
  leave: { title: '{name}', sub: '{headline}', small: 'Нас осталось: {members}', meter: '{server}', bar: null }
};
const TEMPLATES = {
  neon: { title: 'Неон', make: (k, w, h, t) => [
    { type: 'box', name: 'Затемнение', x: 0, y: 0, w, h, fill: 'black', opacity: 55, radius: 0 },
    { type: 'box', name: 'Неоновая рамка', x: 14, y: 14, w: w - 28, h: h - 28, fill: 'none', stroke: 'accent', strokeW: 3, radius: 26, shadow: 24 },
    { type: 'avatar', name: 'Аватар', x: 48, y: Math.round(h / 2 - 75), w: 150, h: 150, shape: 'circle', ring: 'accent', ringW: 5 },
    T({ name: 'Имя', x: 230, y: Math.round(h / 2 - 78), w: w - 280, h: 64, size: 54, font: 'russo', color: 'white', text: t.title, shadow: 22, shadowColor: 'accent' }),
    T({ name: 'Вторая строка', x: 230, y: Math.round(h / 2 - 6), w: w - 280, h: 34, size: 26, font: 'unbounded', color: 'accentLight', text: t.sub, upper: true, spacing: 1 }),
    ...(t.bar ? [{ type: 'bar', name: 'Полоса', x: 230, y: Math.round(h / 2 + 40), w: w - 280, h: 14, value: t.bar, fixed: 100, fill: 'accent', fill2: 'accentLight', radius: 7, segments: 24, gap: 4 }] : []),
    T({ name: 'Строка снизу', x: 230, y: Math.round(h / 2 + (t.bar ? 64 : 42)), w: w - 280, h: 28, size: 20, font: 'mono', color: 'fog', text: t.bar === 'xp' ? `${t.meter} · ${t.small}` : t.small })
  ] },
  minimal: { title: 'Минимализм', make: (k, w, h, t) => [
    { type: 'avatar', name: 'Аватар', x: 56, y: 56, w: 96, h: 96, shape: 'rounded', radius: 20 },
    T({ name: 'Имя', x: 180, y: 58, w: w - 236, h: 52, size: 44, font: 'manropeBold', text: t.title }),
    T({ name: 'Вторая строка', x: 180, y: 116, w: w - 236, h: 30, size: 22, font: 'manrope', color: 'fog', text: t.sub }),
    { type: 'box', name: 'Черта', x: 56, y: h - 86, w: 48, h: 4, fill: 'accent', radius: 2 },
    T({ name: 'Строка снизу', x: 56, y: h - 70, w: w - 112, h: 30, size: 20, font: 'manrope', color: 'fog', text: t.small }),
    ...(t.bar ? [{ type: 'bar', name: 'Полоса', x: 180, y: 156, w: w - 236, h: 4, value: t.bar, fixed: 100, fill: 'paper', track: 'hairline', radius: 2 }] : [])
  ] },
  poster: { title: 'Плакат', make: (k, w, h, t) => [
    { type: 'box', name: 'Цветная половина', x: 0, y: 0, w: Math.round(w * 0.62), h, fill: 'accent', fill2: 'accentDeep', angle: 135, radius: 0 },
    T({ name: 'Заголовок', x: 40, y: 34, w: Math.round(w * 0.62) - 70, h: Math.round(h * 0.42), size: 72, font: 'unbounded', color: 'white', text: k === 'profile' || k === 'levelUp' ? '{level}' : t.sub, upper: true, lineHeight: 95, valign: 'top' }),
    T({ name: 'Имя', x: 40, y: h - 112, w: Math.round(w * 0.62) - 70, h: 48, size: 40, font: 'oswald', color: 'white', text: t.title, upper: true, spacing: 2 }),
    T({ name: 'Строка снизу', x: 40, y: h - 58, w: Math.round(w * 0.62) - 70, h: 28, size: 20, font: 'manropeBold', color: 'white', opacity: 80, text: k === 'profile' ? t.meter : k === 'levelUp' ? '{headline} · {reward}' : t.small }),
    { type: 'avatar', name: 'Аватар', x: Math.round(w * 0.62) + Math.round((w * 0.38 - 190) / 2), y: Math.round(h / 2 - 95), w: 190, h: 190, shape: 'hexagon', ring: 'paper', ringW: 4 },
    ...(k === 'profile' ? [T({ name: 'Строка у аватара', x: Math.round(w * 0.62) + 20, y: h - 50, w: Math.round(w * 0.38) - 40, h: 26, size: 18, color: 'fog', align: 'center', text: '#{rank} из {members}' })] : [])
  ] }
};
/** A ready template of a card (null when there is no such template or card). */
function template(name, kind) {
  const tp = TEMPLATES[name]; const def = KINDS[kind];
  if (!tp || !def) return null;
  const h = kind === 'profile' ? 360 : def.h;
  return clean({ w: def.w, h, items: tp.make(kind, def.w, h, LINES[kind]) }, kind);
}

/** The built-in card of a kind as a layout (checked like any other). */
function starter(kind) {
  const raw = kind === 'leave' ? STARTS.welcome(true) : STARTS[kind] ? STARTS[kind]() : null;
  return raw ? clean(raw, kind) : null;
}

module.exports = { KINDS, TYPES, TOKENS, VARS, MAX_ITEMS, TEMPLATES, clean, cleanAll, cleanItem, mediaOf, render, sketch, varsOf, starter, template, fill, fontOf, ensureLayoutFonts };
