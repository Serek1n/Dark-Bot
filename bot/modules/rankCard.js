const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const fs = require('fs');

// Fonts are bundled in the repo (not relying on whatever happens to be installed on the host) so cards
// render identically on any VPS. Manrope draws everything — text and figures; it covers Latin, Cyrillic
// (with the extended letters), Greek and Vietnamese. DejaVu Sans stays as the fallback for whatever
// Manrope has no glyph for (symbols, rarer scripts in nicknames), so those don't turn into boxes.
const FONTS_DIR = path.join(__dirname, '..', 'assets', 'fonts');
let fontsRegistered = false;
function ensureFonts() {
  if (fontsRegistered) return;
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, 'Manrope-Regular.ttf'), 'CardSans');
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, 'Manrope-ExtraBold.ttf'), 'CardSansBold');
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, 'Manrope-ExtraBold.ttf'), 'CardMonoBold'); // figures
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, 'DejaVuSans.ttf'), 'CardFallback');
  GlobalFonts.registerFromPath(path.join(FONTS_DIR, 'DejaVuSans-Bold.ttf'), 'CardFallbackBold');
  fontsRegistered = true;
}

const COLORS = {
  bg: '#14161b',
  panel: '#1a1c22',
  raised: '#1f2229',
  hairline: '#2a2d35',
  paper: '#ece8e0',
  fog: '#9498a0',
  ember: '#e3a857',
  emberDeep: '#c98a3f',
  emberLight: '#f0c078',
  track: '#232630',
  silver: '#b9bcc4',
  bronze: '#c08a5b'
};

const SCALE = 2; // render at 2x so the card stays sharp on HiDPI screens

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncateToWidth(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let result = str;
  while (result.length > 1 && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
}

// 12345 -> "12 345" (thin, language-neutral grouping)
function fmt(n) {
  return Math.trunc(Number(n) || 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

// Avatars are downloaded for every /profile and /top. Keep decoded images for a few minutes (and share
// a download that is already in flight); a slow or dead CDN gives up after 4 s instead of hanging the
// command, and a failure is remembered briefly so the same broken link is not retried at once.
const AVATAR_TTL_MS = 10 * 60 * 1000;
const AVATAR_FAIL_TTL_MS = 30 * 1000;
const avatarCache = new Map(); // url -> { promise, expires }
function loadAvatar(url) {
  const hit = avatarCache.get(url);
  if (hit && hit.expires > Date.now()) return hit.promise;
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('avatar timeout')), 4000); });
  const entry = { expires: Date.now() + AVATAR_TTL_MS };
  entry.promise = Promise.race([loadImage(url), timeout])
    .finally(() => clearTimeout(timer))
    .catch((err) => { entry.expires = Date.now() + AVATAR_FAIL_TTL_MS; throw err; });
  if (avatarCache.size >= 300) avatarCache.delete(avatarCache.keys().next().value);
  avatarCache.set(url, entry);
  return entry.promise;
}

function makeCanvas(w, h) {
  const canvas = createCanvas(w * SCALE, h * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  return { canvas, ctx };
}

// ---- the card's style (appearance.js → palette().style): a background picture, the corners, the avatar, the XP line ----
// A background picture is fetched once through safeImage (https only, never an internal address, at most 8 MB) and kept
// for ten minutes; a link that fails gives the plain colour, the card is still drawn.
const BG_TTL_MS = 10 * 60 * 1000;
const bgCache = new Map(); // url -> { promise, expires }
function loadBackground(url) {
  const hit = bgCache.get(url);
  if (hit && hit.expires > Date.now()) return hit.promise;
  const entry = { expires: Date.now() + BG_TTL_MS };
  const media = require('./designMedia');
  // a file of the design gallery is read from the disk (a GIF gives its first frame here; cardMotion animates it)
  const get = media.isLocal(url) ? fs.promises.readFile(media.fileOf(url)).then((b) => loadImage(b)) : require('../utils/safeImage').fetchAvatar(url).then((uri) => loadImage(uri));
  entry.promise = get.catch(() => { entry.expires = Date.now() + AVATAR_FAIL_TTL_MS; return null; });
  if (bgCache.size >= 100) bgCache.delete(bgCache.keys().next().value);
  bgCache.set(url, entry);
  return entry.promise;
}
/** Loads what the style needs before drawing (the background picture); the colours object then carries it. */
// what prepareStyle adds to a style is not part of a cache key (not enumerable)
const hidden = (o, k, value) => Object.defineProperty(o, k, { value, enumerable: false, configurable: true, writable: true });
async function prepareStyle(C) {
  const st = C && C.style;
  if (!st || st.img !== undefined) return C;
  const media = require('./designMedia');
  const [img, decor] = await Promise.all([st.bgImageUrl ? loadBackground(st.bgImageUrl) : null, st.decorUrl ? loadBackground(st.decorUrl) : null]);
  hidden(st, 'img', img);
  hidden(st, 'decor', decor);
  // a GIF of the gallery: the card goes out animated (cardMotion.js), the plate stays transparent under the scrim
  const animFile = (u) => (u && media.isAnimated(u) && fs.existsSync(media.fileOf(u)) ? media.fileOf(u) : null);
  hidden(st, 'animBg', img ? animFile(st.bgImageUrl) : null);
  hidden(st, 'animDecor', decor ? animFile(st.decorUrl) : null);
  return C;
}
/** How strongly a background picture is covered by the card's colour: never less than 30 %, so the text stays readable. */
const scrimOf = (dim) => 0.58 + 0.4 * Math.max(0, Math.min(85, Number(dim) || 0)) / 85;
const cardRadius = (C, def = 24) => (C && C.style && Number.isFinite(C.style.radius) ? C.style.radius : def);

/** The card itself: a flat rounded surface (or the server's picture under a scrim) with a 1px inner edge. */
function paintCard(ctx, W, H, C = COLORS) {
  const r = cardRadius(C);
  const st = C.style || {};
  if (C.style) { // the plate on the canvas, in its pixels: where finish() puts the decoration and cardMotion the GIF
    const m = ctx.getTransform();
    hidden(C.style, 'hole', { x: m.e, y: m.f, w: W * m.a, h: H * m.d, r: r * m.a });
  }
  if (st.animBg) { // an animated background: only the scrim here, the frames go under it later
    ctx.save();
    roundRect(ctx, 0, 0, W, H, r); ctx.clip();
    ctx.globalAlpha = scrimOf(st.bgDim);
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  } else {
    ctx.fillStyle = C.bg;
    roundRect(ctx, 0, 0, W, H, r);
    ctx.fill();
  }
  if (st.img && !st.animBg) {
    ctx.save();
    roundRect(ctx, 0, 0, W, H, r); ctx.clip();
    const k = Math.max(W / st.img.width, H / st.img.height); // cover
    const w = st.img.width * k; const h = st.img.height * k;
    const blur = Math.max(0, Math.min(12, Number(st.bgBlur) || 0));
    if (blur) ctx.filter = `blur(${blur}px)`;
    const pad = blur * 2; // the blurred edge would show the colour under it
    ctx.drawImage(st.img, (W - w) / 2 - pad, (H - h) / 2 - pad, w + pad * 2, h + pad * 2);
    ctx.filter = 'none';
    ctx.globalAlpha = scrimOf(st.bgDim);
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.restore();
  }
  ctx.strokeStyle = C.light ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  roundRect(ctx, 0.5, 0.5, W - 1, H - 1, Math.max(0, r - 0.5));
  ctx.stroke();
}

/** Draws a picture over the plate as «cover», cut to its rounded shape (in the canvas's own pixels). */
function coverInto(ctx, img, hole, filter = null, { alpha = 1, key = false } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  if (key) ctx.globalCompositeOperation = 'screen'; // black adds nothing: an effect on black lies over the card
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  roundRect(ctx, hole.x, hole.y, hole.w, hole.h, hole.r); ctx.clip();
  const k = Math.max(hole.w / img.width, hole.h / img.height);
  const w = img.width * k; const h = img.height * k;
  if (filter) ctx.filter = filter;
  ctx.drawImage(img, hole.x + (hole.w - w) / 2, hole.y + (hole.h - h) / 2, w, h);
  ctx.restore();
}

/**
 * The end of every card: the decoration on top, then the picture — a PNG, or a GIF when the style has an animated
 * background or decoration (cardMotion.js). If the GIF can't be made (or `still` asks for a picture at once), the still
 * card with the first frame under it.
 */
async function finish(canvas, C = COLORS, { still = false } = {}) {
  const st = (C && C.style) || {};
  const hole = st.hole;
  const ctx = canvas.getContext('2d');
  const decorLook = { alpha: (Number(st.decorOpacity) || 100) / 100, key: Boolean(st.decorKey) };
  if (hole && st.decor && !st.animDecor) coverInto(ctx, st.decor, hole, null, decorLook);
  const png = await canvas.encode('png');
  if (!hole || (!st.animBg && !st.animDecor)) return png;
  try {
    if (still) throw new Error('a still card');
    return await require('./cardMotion').compose(png, { width: canvas.width, height: canvas.height, scale: SCALE, hole, bg: st.animBg, decor: st.animDecor, blur: st.bgBlur, decorOpacity: st.decorOpacity, decorKey: st.decorKey });
  } catch {
    // the still card: the first frame of the background under it (and of the decoration on top)
    const still = createCanvas(canvas.width, canvas.height);
    const sc = still.getContext('2d');
    if (st.img && st.animBg) coverInto(sc, st.img, hole, st.bgBlur ? `blur(${Math.round(st.bgBlur * SCALE)}px)` : null);
    sc.drawImage(await loadImage(png), 0, 0);
    if (st.decor && st.animDecor) coverInto(sc, st.decor, hole, null, decorLook);
    return still.encode('png');
  }
}

/** The server's name in the bottom right corner, quiet, when the style asks for it. Drawn last. */
function paintWatermark(ctx, W, H, C = COLORS) {
  const text = C.style && C.style.watermark;
  if (!text) return;
  ctx.save();
  ctx.font = '12px CardSansBold, CardFallbackBold';
  ctx.fillStyle = C.fog; ctx.globalAlpha = 0.6;
  ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(truncateToWidth(ctx, text, W * 0.4), W - Math.max(16, cardRadius(C) * 0.6), H - 10);
  ctx.restore();
}

/** A tile on the card: the panel colour with a hairline edge (or a coloured one). r: null — the style's corners. */
function paintTile(ctx, x, y, w, h, r = null, edge = null, C = COLORS) {
  if (r === null || r === undefined) r = C.style && Number.isFinite(C.style.tile) ? C.style.tile : 16;
  edge = edge || C.hairline;
  ctx.fillStyle = C.panel;
  if (C.style && C.style.img) ctx.globalAlpha = 0.82; // the picture shows through a little
  roundRect(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.stroke();
}

/** A progress line in the style's look: gradient with a soft glow at its head, one solid colour, or segments. */
function paintBar(ctx, x, y, w, h, ratio, from = null, to = null, glow = true, C = COLORS) {
  from = from || C.emberDeep; to = to || C.emberLight;
  const style = (C.style && C.style.barStyle) || 'gradient';
  const part = Math.max(0, Math.min(1, Number(ratio) || 0));
  if (style === 'segmented') {
    const n = Math.max(8, Math.min(30, Math.round(w / 26))); const gap = Math.max(2, Math.round(h * 0.4));
    const sw = (w - gap * (n - 1)) / n; const lit = Math.round(part * n);
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = i < lit ? (i === lit - 1 ? to : from) : C.track;
      roundRect(ctx, x + i * (sw + gap), y, sw, h, Math.min(h / 2, 3)); ctx.fill();
    }
    return;
  }
  ctx.fillStyle = C.track;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  if (!(part > 0)) return;
  const fw = Math.max(h, w * part);
  if (style === 'solid') {
    ctx.fillStyle = to;
    roundRect(ctx, x, y, fw, h, h / 2);
    ctx.fill();
    return;
  }
  const g = ctx.createLinearGradient(x, 0, x + fw, 0);
  g.addColorStop(0, from);
  g.addColorStop(1, to);
  ctx.fillStyle = g;
  roundRect(ctx, x, y, fw, h, h / 2);
  ctx.fill();
  if (!glow) return;
  ctx.save();
  ctx.shadowColor = `${to}cc`;
  ctx.shadowBlur = 12;
  ctx.fillStyle = to;
  ctx.beginPath();
  ctx.arc(x + fw - h / 2, y + h / 2, h / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** The outline of an avatar: a circle, a rounded square or a hexagon (pointy top), size × size at x, y. */
function shapePath(ctx, shape, x, y, size, radius) {
  if (shape === 'circle') { ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); ctx.closePath(); return; }
  if (shape === 'hexagon') {
    const cx = x + size / 2; const cy = y + size / 2; const r = size / 2;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i - Math.PI / 2; const px = cx + r * Math.cos(a); const py = cy + r * Math.sin(a); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
    ctx.closePath(); return;
  }
  roundRect(ctx, x, y, size, size, radius);
}

// A big figure in a column of fixed width: the full number, made smaller when it is long, and shortened
// ("12,3 млн") only when even the smallest size does not fit. Sets ctx.font and returns the text to draw.
function shortNumber(n) {
  const v = Math.trunc(Number(n) || 0);
  const part = (base) => {
    const x = v / base;
    return (x >= 100 ? Math.trunc(x) : Math.trunc(x * 10) / 10).toString().replace('.', ',');
  };
  if (Math.abs(v) >= 1e9) return `${part(1e9)} млрд`;
  if (Math.abs(v) >= 1e6) return `${part(1e6)} млн`;
  if (Math.abs(v) >= 1e3) return `${part(1e3)} тыс`;
  return String(v);
}
function fitNumber(ctx, n, maxWidth, size, minSize) {
  const full = fmt(n);
  for (let px = size; px >= minSize; px -= 2) {
    ctx.font = `${px}px CardMonoBold, CardFallbackBold`;
    if (ctx.measureText(full).width <= maxWidth) return full;
  }
  const short = shortNumber(n);
  for (let px = size; px >= minSize; px -= 2) {
    ctx.font = `${px}px CardMonoBold, CardFallbackBold`;
    if (ctx.measureText(short).width <= maxWidth) return short;
  }
  return truncateToWidth(ctx, short, maxWidth);
}

// Voice time as a figure and a caption: whole hours once there is at least one, minutes before that.
function voiceStat(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  return h ? [h, 'ч в голосе'] : [Math.floor(s / 60), 'мин в голосе'];
}

/** The avatar in an accent frame, in the style's shape; a letter badge when the picture can't be loaded. */
async function drawSquareAvatar(ctx, url, name, x, y, size, radius, frame = undefined, fw = 4, C = COLORS) {
  if (frame === undefined) frame = C.ember;
  const shape = (C.style && C.style.avatarShape) || 'rounded';
  if (C.style && Number.isFinite(C.style.avatarK) && shape === 'rounded') radius = Math.round(size * C.style.avatarK);
  if (frame) {
    ctx.fillStyle = frame;
    shapePath(ctx, shape, x - fw, y - fw, size + fw * 2, radius + fw);
    ctx.fill();
  }
  ctx.save();
  shapePath(ctx, shape, x, y, size, radius);
  ctx.clip();
  try {
    if (!url) throw new Error('no avatar');
    const img = await loadAvatar(url);
    ctx.drawImage(img, x, y, size, size);
  } catch {
    const grad = ctx.createLinearGradient(x, y, x + size, y + size);
    grad.addColorStop(0, C.raised);
    grad.addColorStop(1, C.panel);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = C.ember;
    ctx.font = `${Math.round(size * 0.48)}px CardSansBold, CardFallbackBold`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((String(name || '?').trim()[0] || '?').toUpperCase(), x + size / 2, y + size / 2 + size * 0.02);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
}

/**
 * The profile card as a PNG buffer: a framed square avatar with the name, level, place and XP bar beside it, and the
 * figures below in a grid of tiles, one figure each (the metrics the server hides are left out).
 * @param {{ username: string, avatarURL?: string, level: number, xpIntoLevel: number, xpNeeded: number,
 *   balance: number, currencyName: string, crystals?: number, crystalName?: string, messageCount: number,
 *   voiceSeconds?: number, chatXp?: number, voiceXp?: number, rank?: number, totalMembers?: number, badge?: string }} data
 * @returns {Promise<Buffer>}
 */
async function drawRankCard(data) {
  const C = data.colors || COLORS; // the server's theme (bot/modules/appearance.js)
  if (C.layouts && C.layouts.profile) { const L = require('./cardLayout'); return L.render(C.layouts.profile, L.varsOf('profile', data), C); } // made in the constructor
  ensureFonts();
  await prepareStyle(C);
  const show = { voice: true, coins: true, crystals: true, rank: true, ...(data.show || {}) }; // the metrics the server shows
  // Discord on a phone shows the card about a third of its size: every caption is big enough to be read there, and each
  // tile holds one figure (a 3 × 2 grid) instead of three groups of two small ones.
  const metrics = [
    show.coins && [data.balance, data.currencyName || 'монеты'],
    show.crystals && [data.crystals || 0, data.crystalName || 'кристаллы'],
    [data.messageCount, 'сообщений'],
    show.voice && voiceStat(data.voiceSeconds),
    [data.chatXp ?? 0, 'XP за чат'],
    show.voice && [data.voiceXp ?? 0, 'XP за голос']
  ].filter(Boolean);
  const cols = metrics.length === 4 ? 2 : 3; // four figures: two rows of two, not three and one
  const rows = Math.ceil(metrics.length / cols);
  const W = 900;
  const gy = 212; // the grid starts under the header
  const th = 128; // a tile's height
  const gap = 14;
  const H = gy + rows * th + (rows - 1) * gap + 34;
  // a Support Pack frame (bot/modules/spCosmetics.js): a gradient edge of the card and the avatar's frame in its colour
  const frame = data.frame && /^#[0-9a-f]{6}$/i.test(data.frame.from) && /^#[0-9a-f]{6}$/i.test(data.frame.to) ? data.frame : null;
  // Discord rounds the corners of a picture more than the card does and trims its edge on a phone: a framed card gets a
  // clear margin around it, so the frame is never cut
  const M = frame ? 14 : 0;
  const { canvas, ctx } = makeCanvas(W + M * 2, H + M * 2);
  ctx.translate(M, M);

  paintCard(ctx, W, H, C);
  if (frame) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, frame.from); g.addColorStop(1, frame.to);
    ctx.save();
    ctx.strokeStyle = g; ctx.lineWidth = 8;
    roundRect(ctx, 4, 4, W - 8, H - 8, Math.max(0, cardRadius(C) - 4));
    ctx.stroke();
    ctx.restore();
  }

  await drawSquareAvatar(ctx, data.avatarURL, data.username, 34, 34, 148, 28, frame ? frame.from : undefined, 5, C);

  const left = 210;
  const right = W - 34;
  ctx.textBaseline = 'alphabetic';

  // a season badge ("Сезон 3 · #1") as a pill at the top right; the name leaves room for it
  let badgeW = 0;
  if (data.badge) {
    ctx.font = '20px CardSansBold, CardFallbackBold';
    badgeW = ctx.measureText(data.badge).width + 32;
    ctx.strokeStyle = C.ember; ctx.lineWidth = 2;
    roundRect(ctx, right - badgeW, 38, badgeW, 36, 18); ctx.stroke();
    ctx.fillStyle = C.emberLight; ctx.textAlign = 'right';
    ctx.fillText(data.badge, right - 16, 63); ctx.textAlign = 'left';
  }
  ctx.fillStyle = C.paper;
  ctx.font = '48px CardSansBold, CardFallbackBold';
  ctx.fillText(truncateToWidth(ctx, data.username, right - left - (badgeW ? badgeW + 16 : 0)), left, 86);

  // the level and the place on the left, the XP on the right, the bar under them
  let place = '';
  if (show.rank && data.rank && data.totalMembers) place = `  ·  #${fmt(data.rank)} из ${fmt(data.totalMembers)}`;
  else if (show.rank && data.rank) place = `  ·  #${fmt(data.rank)}`;
  const xpText = `${fmt(data.xpIntoLevel)} / ${fmt(data.xpNeeded)} XP`;
  ctx.font = '26px CardMonoBold, CardFallbackBold';
  const xpW = ctx.measureText(xpText).width;
  ctx.textAlign = 'right'; ctx.fillStyle = C.emberLight;
  ctx.fillText(xpText, right, 134);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.paper; ctx.globalAlpha = 0.85;
  ctx.font = '28px CardSans, CardFallback';
  ctx.fillText(truncateToWidth(ctx, `${fmt(data.level)} уровень${place}`, right - left - xpW - 20), left, 134);
  ctx.globalAlpha = 1;

  const ratio = data.xpNeeded > 0 ? Math.max(0, Math.min(1, data.xpIntoLevel / data.xpNeeded)) : 0;
  paintBar(ctx, left, 156, right - left, 16, ratio, null, null, true, C);

  // the grid of figures
  const gx0 = 34;
  const tw = (W - gx0 * 2 - gap * (cols - 1)) / cols;
  metrics.forEach(([value, label], i) => {
    const tx = gx0 + (i % cols) * (tw + gap);
    const ty = gy + Math.floor(i / cols) * (th + gap);
    paintTile(ctx, tx, ty, tw, th, null, null, C);
    ctx.fillStyle = C.paper;
    ctx.fillText(fitNumber(ctx, value, tw - 44, 52, 30), tx + 22, ty + 66);
    ctx.fillStyle = C.ember;
    roundRect(ctx, tx + 22, ty + 86, 4, 24, 2);
    ctx.fill();
    ctx.fillStyle = C.fog;
    ctx.font = '24px CardSans, CardFallback';
    ctx.fillText(truncateToWidth(ctx, label, tw - 56), tx + 36, ty + 106);
  });

  paintWatermark(ctx, W, H, C);
  return finish(canvas, C);
}

/**
 * Renders the server leaderboard as a PNG buffer.
 * @param {{ title: string, rows: Array<{ rank: number, name: string, avatarURL?: string, level: number, xp: number }> }} data
 */
// The same card is asked for again and again (people look at their own profile, others look at it too). The finished picture is kept for a minute,
// keyed by everything that is drawn on it; the voice time is counted in whole minutes so it does not make every request different.
const CARD_TTL_MS = 60_000;
const CARD_MAX = 100;
const cardCache = new Map(); // key -> { promise, expires }

function renderRankCard(data) {
  const key = JSON.stringify({ ...data, voiceSeconds: Math.floor((Number(data.voiceSeconds) || 0) / 60) });
  const hit = cardCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;
  const promise = drawRankCard(data);
  cardCache.set(key, { promise, expires: Date.now() + CARD_TTL_MS });
  promise.catch(() => cardCache.delete(key)); // a failed drawing is not remembered
  if (cardCache.size > CARD_MAX) for (const [k, v] of cardCache) if (v.expires < Date.now() || cardCache.size > CARD_MAX) cardCache.delete(k);
  return promise;
}

// The leaderboard in the profile card's style: a heading with an ember mark, then one tile per member —
// place, framed square avatar, name with a progress line, and the level (or voice time) on the right.
async function renderLeaderboard(data) {
  const C = data.colors || COLORS; // the server's theme (bot/modules/appearance.js)
  ensureFonts();
  await prepareStyle(C);
  const rows = data.rows.slice(0, 10);
  const W = 900;
  // sizes for a phone too: Discord shows the picture about a third of its width there
  const HEADER = 128;
  const ROW = 92;
  const TILE = 80;
  const PAD_BOTTOM = 26;
  const H = HEADER + rows.length * ROW - (ROW - TILE) + PAD_BOTTOM;
  const { canvas, ctx } = makeCanvas(W, H);
  paintCard(ctx, W, H, C);

  const left = 36;
  const right = W - 36;
  ctx.textBaseline = 'alphabetic';

  // Page counter first, so the title beside it knows how much room it has
  let pillW = 0;
  if (data.pages > 1) {
    const text = `стр. ${data.page} / ${data.pages}`;
    ctx.font = '20px CardSansBold, CardFallbackBold';
    pillW = ctx.measureText(text).width + 32;
    ctx.fillStyle = C.raised;
    roundRect(ctx, right - pillW, 36, pillW, 38, 19);
    ctx.fill();
    ctx.fillStyle = C.paper;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, right - pillW / 2, 55.5);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  const titleW = right - left - 20 - pillW - 20;
  ctx.fillStyle = C.ember;
  roundRect(ctx, left, 34, 6, 64, 3);
  ctx.fill();
  ctx.fillStyle = C.paper;
  ctx.font = '36px CardSansBold, CardFallbackBold';
  ctx.fillText(truncateToWidth(ctx, data.heading || 'Таблица лидеров', titleW), left + 22, 64);
  ctx.fillStyle = C.fog;
  ctx.font = '22px CardSans, CardFallback';
  ctx.fillText(truncateToWidth(ctx, data.title || '', titleW), left + 22, 96);

  const medal = [C.ember, C.silver, C.bronze];
  const maxXp = Math.max(1, Number(data.maxXp) || 0, ...rows.map((r) => Number(r.xp) || 0));
  // all avatars are fetched at once; drawing below then takes them from the cache
  await Promise.all(rows.map((r) => (r.avatarURL ? loadAvatar(r.avatarURL).catch(() => null) : null)));

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const y = HEADER + i * ROW;
    const mid = y + TILE / 2;
    const place = r.rank <= 3 ? medal[r.rank - 1] : null;
    paintTile(ctx, left, y, right - left, TILE, null, r.rank === 1 ? `${C.ember}73` : C.hairline, C);

    // Place: a filled badge for the first three, a plain number after them
    const bx = left + 16;
    if (place) {
      ctx.fillStyle = place;
      roundRect(ctx, bx, mid - 20, 40, 40, 12);
      ctx.fill();
    }
    ctx.fillStyle = place ? C.bg : C.fog;
    ctx.font = `${r.rank >= 100 ? 17 : 22}px CardSansBold, CardFallbackBold`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(r.rank), bx + 20, mid + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // Avatar: a square, framed in the medal colour for the first three
    const ax = left + 72;
    const as = 54;
    await drawSquareAvatar(ctx, r.avatarURL, r.name, ax, mid - as / 2, as, 14, place, 3, C);

    // Level (or voice time) and XP on the right; measured first so the name and the line stop before them
    const big = r.sub || `ур. ${r.level}`;
    const small = r.small || `${fmt(r.xp)} XP`;
    ctx.font = '30px CardSansBold, CardFallbackBold';
    const bigW = ctx.measureText(big).width;
    ctx.font = '20px CardSans, CardFallback';
    const smallW = ctx.measureText(small).width;
    const sideW = Math.max(130, bigW, smallW);
    ctx.textAlign = 'right';
    ctx.fillStyle = place || C.paper;
    ctx.font = '30px CardSansBold, CardFallbackBold';
    ctx.fillText(big, right - 20, mid + 4);
    ctx.fillStyle = C.fog;
    ctx.font = '20px CardSans, CardFallback';
    ctx.fillText(small, right - 20, mid + 28);
    ctx.textAlign = 'left';

    // Name and progress line
    const nx = ax + as + 22;
    const nw = right - 20 - sideW - 28 - nx;
    ctx.fillStyle = C.paper;
    ctx.font = '26px CardSansBold, CardFallbackBold';
    ctx.fillText(truncateToWidth(ctx, r.name, nw), nx, mid - 2);
    const from = place || C.emberDeep;
    const to = r.rank === 1 ? C.emberLight : place || C.ember;
    paintBar(ctx, nx, mid + 14, nw, 8, (Number(r.xp) || 0) / maxXp, from, to, r.rank === 1, C);
  }

  paintWatermark(ctx, W, H, C);
  return finish(canvas, C); // animated too: a tall card gets fewer frames (cardMotion's pixel budget)
}

const { limited } = require('../utils/renderQueue'); // at most a few pictures drawn at once
module.exports = { renderRankCard: limited(renderRankCard), renderLeaderboard: limited(renderLeaderboard), cardKit: { finish, ensureFonts, makeCanvas, paintCard, loadBackground, paintTile, paintBar, paintWatermark, prepareStyle, shapePath, cardRadius, scrimOf, drawSquareAvatar, truncateToWidth, roundRect, fmt, loadAvatar, COLORS } };
