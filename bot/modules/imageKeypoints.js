// «Ban picture», the second check: copies the perceptual hashes (imageBans.js) miss — a cut-out part of the banned
// picture, the picture turned a little, or put into a screenshot. ORB keypoints (OpenCV, imageKeypointsWorker.js) of the
// posted picture are matched to the banned one's; when enough agree on one placement, the banned picture is laid over
// the posted one there and the two must look alike where they overlap. The second step is what keeps two different
// Discord screenshots apart: their sidebars match, the rest does not.
// Measured on 55 banned pictures (photos, memes, gore, screenshots): a 60 % cut 52/55 caught (the hashes: 6), a corner
// 50 % 44/55 (0), turned 8° 55/55 (4), put into a screenshot 50/55 (0); 17 180 pairs of different pictures, no match
// (the most alike pair reached 0.385 of the 0.6 needed).
// The banned picture's keypoints are made once, when it is banned (~50 KB a ban). ~40 ms a posted picture plus ~7 ms
// for each banned one (at most MAX_BANS, the newest); in its own thread. IMAGE_BAN_KEYPOINTS=off forbids it.
const path = require('path');

const SIDE = 640;
const MAX_BANS = 200;

const allowed = () => String(process.env.IMAGE_BAN_KEYPOINTS || '').trim().toLowerCase() !== 'off';
let installedCache = null;
const installed = () => { if (installedCache === null) { try { require.resolve('@techstark/opencv-js'); installedCache = true; } catch { installedCache = false; } } return installedCache; };
const usable = () => allowed() && installed();

const thread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageKeypointsWorker.js'), memoryMb: 128, jobMs: 30_000,
  error: (msg) => Object.assign(new Error(`ключевые точки: ${msg}`), { code: 'ELOCAL' })
});
let sent = new Set(); // the bans the thread has been given (it forgets them when it stops)
let wasRunning = false;
function run(job, transfer) {
  if (!thread.running && wasRunning) sent = new Set();
  wasRunning = true;
  return thread.run(job, transfer);
}

/** The picture in grey at most 640 px on a side: { g: ArrayBuffer, w, h } or null. */
async function grayOf(buf) {
  const { createCanvas } = require('@napi-rs/canvas');
  let img;
  try { img = await require('../utils/decoded').decode(buf); } catch { return null; }
  if (!img.width || !img.height) return null;
  const k = Math.min(1, SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)); const h = Math.max(1, Math.round(img.height * k));
  const c = createCanvas(w, h); const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data; const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
  return { g: g.buffer, w, h };
}

const b64 = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
const u8 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
function pack(f) { return JSON.stringify({ v: 1, rows: f.rows, qw: f.qw, qh: f.qh, d: b64(new Uint8Array(f.des)), p: b64(new Uint8Array(new Float32Array(f.pts).buffer)), q: b64(new Uint8Array(f.q)) }); }
function unpack(s) {
  try {
    const o = JSON.parse(s); if (o?.v !== 1) return null;
    const p = u8(o.p);
    return { rows: o.rows, qw: o.qw, qh: o.qh, des: u8(o.d), pts: new Float32Array(p.buffer, p.byteOffset, p.byteLength / 4).slice(), q: u8(o.q) };
  } catch { return null; }
}

/** The keypoints of a picture being banned, as text for the database; null when it cannot be done here. */
async function featuresOf(buf) {
  if (!usable()) return null;
  const img = await grayOf(buf);
  if (!img) return null;
  try { return pack(await run({ op: 'features', ...img }, [img.g])); } catch { return null; }
}

/**
 * The id of the banned picture this one is a copy of, by keypoints, or null. bans: [{ id }] with keypoints, oldest
 * first (the newest MAX_BANS are looked at); load(ids) → Map id → keypoints text, asked only for the bans the thread
 * has not been given yet — the keypoints stay in the thread, not in the bot's memory.
 */
async function match(buf, bans, load) {
  if (!usable()) return null;
  const list = bans.slice(-MAX_BANS);
  if (!list.length) return null;
  const img = await grayOf(buf);
  if (!img) return null;
  const job = async (all) => {
    const need = list.filter((b) => all || !sent.has(b.id)).map((b) => b.id);
    const orb = need.length ? await load(need) : new Map();
    return { op: 'match', w: img.w, h: img.h, g: img.g.slice(0), bans: list.map((b) => ({ id: b.id, f: orb.has(b.id) ? unpack(orb.get(b.id)) : undefined })).filter((b) => b.f || sent.has(b.id) || !all) };
  };
  let r = await run(await job(false));
  if (r?.missing) { sent = new Set(); r = await run(await job(true)); } // the thread restarted: everything again
  for (const b of list) sent.add(b.id);
  return r?.hit ?? null;
}

module.exports = { featuresOf, match, usable, MAX_BANS, _test: { grayOf, pack, unpack, stop: () => thread.stop() } };
