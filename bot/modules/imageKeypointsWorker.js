// «Ban picture», the second check (imageKeypoints.js), in its own thread (bot/utils/modelThread.js): OpenCV (opencv.js,
// Apache-2.0, WebAssembly). Pictures come as grey bytes at most 640 px on a side.
// { op: 'features', g, w, h } → { des, pts, q, qw, qh } — 500 ORB keypoints and the picture at a quarter of its size.
// { op: 'match', g, w, h, bans: [{ id, f? }] } → the id of the banned picture this one is a copy of, or null; f is sent
//   only for a ban this thread has not seen yet (it keeps them), { missing: [ids] } when one is unknown after a restart.
const { parentPort, isMainThread } = require('worker_threads');

const KEYPOINTS = 500;
// and alike square by square: of the CELL-px squares (of the quarter-size picture) with detail in both, at least
// CELL_SHARE alike (copies measured: ≥ 0.56, most above 0.8)
const CELL = 12; const CELL_VAR = 30; const CELL_NCC = 0.5; const CELL_SHARE = 0.5; const MIN_CELLS = 4;
const RATIO = 0.75; // Lowe's test: the best match clearly better than the second
const MIN_INLIERS = 10; // keypoints that agree on one placement of the banned picture
const MIN_NCC = 0.6; // and the pictures themselves alike where they overlap (different pictures reached 0.385)

let cvp = null;
function cvReady() {
  if (!cvp) {
    cvp = (async () => {
      const quiet = () => {}; console.log = quiet; console.warn = quiet; // opencv.js greets on the console
      let cv = require('@techstark/opencv-js');
      if (cv instanceof Promise || typeof cv?.then === 'function') cv = await cv;
      else if (!cv.Mat) await new Promise((r) => { cv.onRuntimeInitialized = r; });
      return cv;
    })();
  }
  return cvp;
}

function matOf(cv, g, w, h) { const m = new cv.Mat(h, w, cv.CV_8UC1); m.data.set(new Uint8Array(g)); return m; }

function features(cv, gray) {
  const orb = new cv.ORB(KEYPOINTS); const kp = new cv.KeyPointVector(); const des = new cv.Mat(); const none = new cv.Mat();
  orb.detectAndCompute(gray, none, kp, des);
  const pts = new Float32Array(kp.size() * 2);
  for (let i = 0; i < kp.size(); i++) { const p = kp.get(i).pt; pts[2 * i] = p.x; pts[2 * i + 1] = p.y; }
  const out = { des: new Uint8Array(des.data), rows: des.rows, pts };
  kp.delete(); des.delete(); none.delete(); orb.delete();
  return out;
}
function quarter(cv, gray) {
  const q = new cv.Mat(); const qw = Math.max(8, gray.cols >> 2); const qh = Math.max(8, gray.rows >> 2);
  cv.resize(gray, q, new cv.Size(qw, qh), 0, 0, cv.INTER_AREA); cv.GaussianBlur(q, q, new cv.Size(3, 3), 0);
  const out = { q: new Uint8Array(q.data), qw, qh }; q.delete();
  return out;
}

// the banned pictures this thread has seen: id → { des: Mat, pts, q: Mat }, the most recently used last. At most MAX_KNOWN
// (~40 KB each): the oldest are dropped, and one needed again is asked for (the «missing» answer), so removed bans and
// servers that left do not stay in memory for ever.
const known = new Map();
const MAX_KNOWN = 2000;
function touch(id) { const v = known.get(id); if (v) { known.delete(id); known.set(id, v); } }
function trim() {
  while (known.size > MAX_KNOWN) {
    const [k, v] = known.entries().next().value;
    v.des.delete(); v.q.delete(); known.delete(k);
  }
}
function remember(cv, id, f) {
  const old = known.get(id); if (old) { old.des.delete(); old.q.delete(); }
  const des = new cv.Mat(f.rows, 32, cv.CV_8UC1); des.data.set(new Uint8Array(f.des));
  known.set(id, { des, pts: new Float32Array(f.pts), q: matOf(cv, f.q, f.qw, f.qh), qw: f.qw, qh: f.qh });
}

/** Is the posted picture (A) a copy of the banned one (B)? Keypoints agreeing on a placement, then the pictures compared. */
/**
 * Alike in detail, not only on the whole: the overlap in CELL-pixel squares, and of the squares with detail in both
 * pictures most must look alike. Two screenshots of one server share the dark frame and the sidebar's words, which
 * lifts the likeness of the whole; the picture in the middle differs, square by square.
 */
function cellsAgree(a, b, v, w, h) {
  let detailed = 0; let alike = 0;
  for (let y0 = 0; y0 + CELL <= h; y0 += CELL) {
    for (let x0 = 0; x0 + CELL <= w; x0 += CELL) {
      let sa = 0; let sb = 0; let saa = 0; let sbb = 0; let sab = 0; let k = 0;
      for (let y = y0; y < y0 + CELL; y++) {
        for (let i = y * w + x0, e = i + CELL; i < e; i++) { if (v[i] < 255) continue; const x = a[i]; const z = b[i]; sa += x; sb += z; saa += x * x; sbb += z * z; sab += x * z; k++; }
      }
      if (k < CELL * CELL * 0.75) continue;
      const ma = sa / k; const mb = sb / k; const va = saa / k - ma * ma; const vb = sbb / k - mb * mb;
      if (va < CELL_VAR || vb < CELL_VAR) continue; // a flat square: nothing to compare
      detailed++;
      if ((sab / k - ma * mb) / Math.sqrt(va * vb) >= CELL_NCC) alike++;
    }
  }
  return detailed >= MIN_CELLS && alike >= detailed * CELL_SHARE;
}

function isCopy(cv, A, B, bf) {
  if (A.rows < 8 || B.des.rows < 8) return false;
  const m = new cv.DMatchVectorVector(); bf.knnMatch(A.desMat, B.des, m, 2);
  const src = []; const dst = [];
  for (let i = 0; i < m.size(); i++) {
    const v = m.get(i); if (v.size() < 2) continue;
    const a = v.get(0); const b = v.get(1);
    if (a.distance < RATIO * b.distance && a.distance < 64) { src.push(A.pts[2 * a.queryIdx], A.pts[2 * a.queryIdx + 1]); dst.push(B.pts[2 * a.trainIdx], B.pts[2 * a.trainIdx + 1]); }
  }
  m.delete();
  if (src.length / 2 < MIN_INLIERS) return false;
  const sm = cv.matFromArray(src.length / 2, 1, cv.CV_32FC2, src); const dm = cv.matFromArray(dst.length / 2, 1, cv.CV_32FC2, dst); const mask = new cv.Mat();
  const H = cv.findHomography(sm, dm, cv.RANSAC, 5, mask);
  let n = 0; if (!H.empty()) for (let i = 0; i < mask.rows; i++) n += mask.data[i];
  let ok = false;
  if (n >= MIN_INLIERS) {
    // the banned picture put where the keypoints say, at a quarter of the size; the two compared where they overlap
    const S = cv.matFromArray(3, 3, cv.CV_64F, [0.25, 0, 0, 0, 0.25, 0, 0, 0, 1]); const Si = cv.matFromArray(3, 3, cv.CV_64F, [4, 0, 0, 0, 4, 0, 0, 0, 1]);
    const t = new cv.Mat(); const Hq = new cv.Mat(); const none = new cv.Mat();
    cv.gemm(S, H, 1, none, 0, t); cv.gemm(t, Si, 1, none, 0, Hq); // posted (quarter) → banned (quarter)
    const Hi = new cv.Mat(); cv.invert(Hq, Hi);
    const warped = new cv.Mat(); const ones = new cv.Mat(B.qh, B.qw, cv.CV_8UC1, new cv.Scalar(255)); const valid = new cv.Mat();
    const size = new cv.Size(A.qw, A.qh);
    cv.warpPerspective(B.q, warped, Hi, size); cv.warpPerspective(ones, valid, Hi, size, cv.INTER_NEAREST);
    let sa = 0; let sb = 0; let saa = 0; let sbb = 0; let sab = 0; let k = 0;
    const a = A.q; const b = warped.data; const v = valid.data;
    for (let i = 0; i < v.length; i++) { if (v[i] < 255) continue; const x = a[i]; const y = b[i]; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; k++; }
    if (k > 50) {
      const ma = sa / k; const mb = sb / k; const va = saa / k - ma * ma; const vb = sbb / k - mb * mb;
      ok = va > 1 && vb > 1 && (sab / k - ma * mb) / Math.sqrt(va * vb) >= MIN_NCC && cellsAgree(a, b, v, A.qw, A.qh);
    }
    [S, Si, t, Hq, none, Hi, warped, ones, valid].forEach((x) => x.delete());
  }
  sm.delete(); dm.delete(); mask.delete(); H.delete();
  return ok;
}

if (isMainThread) module.exports = { _known: known, _trim: trim, _touch: touch, MAX_KNOWN };
if (!isMainThread && parentPort) parentPort.on('message', async ({ id, op, g, w, h, bans }) => {
  try {
    const cv = await cvReady();
    const gray = matOf(cv, g, w, h);
    try {
      if (op === 'features') {
        const f = features(cv, gray); const q = quarter(cv, gray);
        parentPort.postMessage({ id, result: { des: f.des, rows: f.rows, pts: f.pts, q: q.q, qw: q.qw, qh: q.qh } });
        return;
      }
      const missing = [];
      for (const b of bans) { if (b.f) remember(cv, b.id, b.f); else if (!known.has(b.id)) missing.push(b.id); }
      for (const b of bans) touch(b.id); // the bans of this server are the newest: trimming never drops them
      trim();
      if (missing.length) { parentPort.postMessage({ id, result: { missing } }); return; }
      const f = features(cv, gray); const q = quarter(cv, gray);
      const desMat = new cv.Mat(f.rows, 32, cv.CV_8UC1); if (f.rows) desMat.data.set(f.des);
      const A = { desMat, rows: f.rows, pts: f.pts, q: q.q, qw: q.qw, qh: q.qh };
      const bf = new cv.BFMatcher(cv.NORM_HAMMING, false);
      let hit = null;
      try { for (const b of bans) if (isCopy(cv, A, known.get(b.id), bf)) { hit = b.id; break; } } finally { desMat.delete(); bf.delete(); }
      parentPort.postMessage({ id, result: { hit } });
    } finally { gray.delete(); }
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
