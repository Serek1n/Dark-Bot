// «Ban picture»: a moderator bans a picture once, and the bot removes its copies — the same picture saved again,
// resized, recompressed, a little cropped, mirrored, put on bars or with a caption. Pictures are compared by fingerprints: 64-bit
// perceptual hashes (DCT) of the picture, of its middle and, if it sits on plain bars, of it without them; a copy is
// close to the banned one in at least one pair (at most MAX_DISTANCE of the 64 bits differ; different pictures differ in
// ~28). Tried on screenshots: no different picture came closer than 14.
// Works with no network and no AI: cheap enough to run on every picture of a server that banned something.
const db = require('../../db');

const MAX_PER_GUILD = 500;
const MAX_DISTANCE = 10; // of 64 bits
const CACHE_MS = 10 * 60_000;

/** The perceptual hash (DCT) of a region of a picture: 64 bits as 16 hex digits. Steadier than dhash on flat pictures. */
const DCT = (() => { const N = 32; const t = []; for (let u = 0; u < 8; u++) { t.push([]); for (let x = 0; x < N; x++) t[u].push(Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N))); } return t; })();
function phash(img, [sx, sy, sw, sh], { mirror = false } = {}) {
  const { createCanvas } = require('@napi-rs/canvas');
  const N = 32;
  const c = createCanvas(N, N);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, N, N);
  if (mirror) { ctx.translate(N, 0); ctx.scale(-1, 1); }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data;
  const g = new Float64Array(N * N);
  for (let i = 0; i < N * N; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  const rows = []; // 8 low frequencies along x, for every row
  for (let y = 0; y < N; y++) { const r = []; for (let u = 0; u < 8; u++) { let v = 0; for (let x = 0; x < N; x++) v += g[y * N + x] * DCT[u][x]; r.push(v); } rows.push(r); }
  const f = [];
  for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < N; y++) s += rows[y][u] * DCT[v][y]; f.push(s); }
  const ac = f.slice(1); const med = [...ac].sort((a, b) => a - b)[Math.floor(ac.length / 2)];
  let bits = 0n;
  for (const x of f) bits = (bits << 1n) | (x > med ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}

/** The part of a picture inside plain bars (rows and columns of one colour at its edges): [x, y, w, h] or null. */
function content(img) {
  const { createCanvas } = require('@napi-rs/canvas');
  const W = img.width; const H = img.height;
  const k = Math.min(1, 160 / Math.max(W, H)); const w = Math.max(1, Math.round(W * k)); const h = Math.max(1, Math.round(H * k));
  const c = createCanvas(w, h); const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const px = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
  const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= 30;
  const plainRow = (y, bg) => { let n = 0; for (let x = 0; x < w; x++) if (!near(px(x, y), bg)) n++; return n <= w * 0.01; };
  const plainCol = (x, bg) => { let n = 0; for (let y = 0; y < h; y++) if (!near(px(x, y), bg)) n++; return n <= h * 0.01; };
  let top = 0; let bottom = h - 1; let left = 0; let right = w - 1;
  const bgTop = px(0, 0); while (top < bottom && plainRow(top, bgTop)) top++;
  const bgBottom = px(0, h - 1); while (bottom > top && plainRow(bottom, bgBottom)) bottom--;
  const bgLeft = px(0, top); while (left < right && plainCol(left, bgLeft)) left++;
  const bgRight = px(w - 1, top); while (right > left && plainCol(right, bgRight)) right--;
  const cw = right - left + 1; const ch = bottom - top + 1;
  if (cw * ch >= w * h * 0.94 || cw * ch < w * h * 0.25) return null; // nothing worth cutting, or it would cut the picture itself
  return [left / k, top / k, cw / k, ch / k];
}
const middle = ([x, y, w, h], part) => [x + (w * (1 - part)) / 2, y + (h * (1 - part)) / 2, w * part, h * part];

/**
 * Fingerprints of a picture (as it is and, if it sits on plain bars, without them), or null when it is not a picture.
 * Of a picture someone posts: the whole and its middle 80 %; of a banned one (all = true) also its middle 90 and 70 %,
 * so that a cropped copy still meets one of them.
 */
async function fingerprints(buf, { all = false } = {}) {
  const { loadImage } = require('@napi-rs/canvas');
  let img;
  try { img = await loadImage(buf); } catch { return null; }
  if (!img.width || !img.height) return null;
  const boxes = [[0, 0, img.width, img.height]];
  const inner = content(img);
  if (inner) boxes.push(inner);
  const parts = all ? [1, 0.8, 0.9, 0.7] : [1, 0.8];
  const out = boxes.flatMap((box) => parts.map((p) => phash(img, middle(box, p))));
  if (all) out.push(...mirrorsOf(img, boxes));
  return out;
}
function mirrorsOf(img, boxes = [[0, 0, img.width, img.height], ...[content(img)].filter(Boolean)]) {
  const out = [];
  {
    // the usual way around a ban: the picture mirrored (measured: 55 of 55 mirrored copies caught, 52 of 55 with a caption
    // added too; no new match between ~240 000 pairs of different pictures). Corner cuts were tried and left out: a
    // hash meets only a cut of the very same size, and each size added matches between different pictures.
    for (const box of boxes) out.push(phash(img, box, { mirror: true }), phash(img, middle(box, 0.8), { mirror: true }));
  }
  return out;
}

function distance(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b); let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/** Is one of these fingerprints close to one of those? (the whole to the whole, the middle to the middle, and across) */
function close(fa, fb, max = MAX_DISTANCE) {
  return fa.some((a) => fb.some((b) => distance(a, b) <= max));
}

async function thumbOf(buf) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  try {
    const img = await loadImage(buf);
    const k = Math.min(1, 96 / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k)); const h = Math.max(1, Math.round(img.height * k));
    const c = createCanvas(w, h); const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    return `data:image/jpeg;base64,${(await c.encode('jpeg', 70)).toString('base64')}`;
  } catch { return null; }
}

/**
 * A ban made before mirrored copies were caught has no mirrored fingerprints: they are made from its stored preview
 * (96 px is enough for a 32×32 hash) once, and saved. [] when there is no preview.
 */
async function addMirrors(row) {
  if (!row.thumb) return [];
  try {
    const { loadImage } = require('@napi-rs/canvas');
    const img = await loadImage(Buffer.from(String(row.thumb).split(',')[1] || '', 'base64'));
    const extra = mirrorsOf(img);
    await db.BannedImage.update({ hashes: [...String(row.hashes).split(':'), ...extra].join(':') }, { where: { id: row.id } });
    return extra;
  } catch { return []; }
}
const OLD_COUNTS = new Set([4, 8]); // whole + middles, with and without bars — and no mirrored ones

// ---- per server, the banned fingerprints in memory ----
const cache = new Map(); // guildId -> { at, list: [{ id, fp: [whole, middle] }] }
async function listOf(guildId) {
  const c = cache.get(guildId);
  if (c && Date.now() - c.at < CACHE_MS) return c.list;
  const rows = await db.BannedImage.findAll({ where: { guildId }, attributes: ['id', 'hashes', 'thumb'] });
  const list = [];
  for (const r of rows) {
    const fp = String(r.hashes).split(':');
    if (OLD_COUNTS.has(fp.length)) fp.push(...await addMirrors(r));
    list.push({ id: r.id, fp });
  }
  cache.set(guildId, { at: Date.now(), list });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return list;
}
const forget = (guildId) => cache.delete(guildId);

/** Does this server ban any picture? (cheap: from memory after the first look) */
async function any(guildId) { return (await listOf(guildId)).length > 0; }

/** The banned picture these fingerprints are a copy of: { id } or null. */
async function match(guildId, fp) {
  if (!fp) return null;
  for (const b of await listOf(guildId)) if (close(fp, b.fp)) return b;
  return null;
}

async function hit(id) { await db.BannedImage.increment('hits', { where: { id } }).catch(() => {}); }

/**
 * Bans a picture on a server. { ok, id, already } or { ok: false, why }.
 */
async function ban(guildId, buf, addedBy) {
  const fp = await fingerprints(buf, { all: true });
  if (!fp) return { ok: false, why: 'not-a-picture' };
  const same = await match(guildId, fp);
  if (same) return { ok: true, id: same.id, already: true };
  if ((await listOf(guildId)).length >= MAX_PER_GUILD) return { ok: false, why: 'full' };
  const row = await db.BannedImage.create({ guildId, hashes: fp.join(':'), thumb: await thumbOf(buf), addedBy: addedBy || null });
  forget(guildId);
  return { ok: true, id: row.id, already: false };
}

async function unban(guildId, id) {
  const n = await db.BannedImage.destroy({ where: { guildId, id } });
  forget(guildId);
  return n > 0;
}

async function list(guildId) {
  return db.BannedImage.findAll({ where: { guildId }, order: [['createdAt', 'DESC']] });
}

module.exports = { fingerprints, distance, close, any, match, hit, ban, unban, list, MAX_PER_GUILD, MAX_DISTANCE, _test: { cache, phash, content, middle, thumbOf, mirrorsOf } };
