// «Картинки (ИИ)» → «Текст на картинках»: the text of a picture is read (OCR, Tesseract via tesseract.js, Russian and
// English, LSTM models from npm — no download, no network) and goes through the server's own text rules: its banned
// words, profanity, nazi codes and politics (bot/modules/automod.js). This is how political memes and screenshots are
// caught: a picture model cannot tell a politician's name, but the words on the picture can (CLIP took any Cyrillic
// screenshot for «a photo of Zelensky» — see imageClip.js).
// Tesseract runs in its own worker thread; ~0.1–1 s a picture, a few seconds for a full-screen screenshot; ~150 MB while
// in use, stopped after 30 minutes without pictures. IMAGE_MOD_OCR=off forbids it.
const fs = require('fs');
const path = require('path');
const { modelsDir } = require('../utils/modelFile');

const MAX_SIDE = 2000; // a bigger picture is made smaller first: the text stays readable, the work is bounded
const MIN_SIDE = 600; // a small one is made bigger: Tesseract reads small letters badly
const IDLE_MS = 30 * 60_000;
const LANGS = ['rus', 'eng'];

const allowed = () => String(process.env.IMAGE_MOD_OCR || '').trim().toLowerCase() !== 'off';
let installedCache = null;
function installed() {
  if (installedCache === null) {
    try { require.resolve('tesseract.js'); for (const l of LANGS) require.resolve(`@tesseract.js-data/${l}`); installedCache = true; } catch { installedCache = false; }
  }
  return installedCache;
}
const usable = () => allowed() && installed();
const status = () => ({ allowed: allowed(), installed: installed() });

/** The language files of both languages in one folder (Tesseract takes one): copied from the npm packages once. */
function langDir() {
  const dir = path.join(modelsDir(), 'tessdata');
  fs.mkdirSync(dir, { recursive: true });
  for (const l of LANGS) {
    const to = path.join(dir, `${l}.traineddata.gz`);
    const from = path.join(path.dirname(require.resolve(`@tesseract.js-data/${l}`)), '4.0.0_best_int', `${l}.traineddata.gz`);
    if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) fs.copyFileSync(from, to);
  }
  return dir;
}

let worker = null; let idle = null; let chain = Promise.resolve();
async function getWorker() {
  if (!worker) {
    const { createWorker } = require('tesseract.js');
    worker = createWorker(LANGS, 1, { langPath: langDir(), gzip: true, cacheMethod: 'none', errorHandler: () => {} })
      .catch((err) => { worker = null; throw Object.assign(new Error(`OCR: ${err?.message || err}`), { code: 'ELOCAL' }); });
  }
  return worker;
}
function stop() {
  if (idle) { clearTimeout(idle); idle = null; }
  const w = worker; worker = null;
  if (w) w.then((x) => x.terminate()).catch(() => {});
}

// Yellow letters (subtitles, captions without an outline). Measured on 40 phrases drawn over photos: 24 read before,
// 34 with this pass; on 550 ordinary pictures no new text-rule hits, and it runs on ~15 % of them (where yellow is).
const isYellow = (r, g, b) => Math.min(r, g) > 190 && (r + g) / 2 - b > 110 && Math.abs(r - g) < 60;

/**
 * The picture at a size Tesseract reads well, as PNGs: as it is; with only its near-white pixels kept, black on
 * white — the caption of a meme (white letters with a dark outline over a photo), which Tesseract cannot read over the
 * photo; and the same with its yellow pixels, when it has some. [] : not a picture.
 */
async function prepare(buf) {
  const { createCanvas } = require('@napi-rs/canvas');
  let img;
  try { img = await require('../utils/decoded').decode(buf); } catch { return []; }
  const W = img.width; const H = img.height;
  if (!W || !H) return [];
  const k = Math.max(W, H) > MAX_SIDE ? MAX_SIDE / Math.max(W, H) : Math.max(W, H) < MIN_SIDE ? Math.min(2, MIN_SIDE / Math.max(W, H)) : 1;
  const w = Math.max(1, Math.round(W * k)); const h = Math.max(1, Math.round(H * k));
  const c = createCanvas(w, h); const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const out = [c.toBuffer('image/png')];
  const d = ctx.getImageData(0, 0, w, h); const px = d.data;
  const y = ctx.createImageData(w, h); const py = y.data;
  let white = 0; let yellow = 0;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]; const g = px[i + 1]; const b = px[i + 2];
    const on = r > 215 && g > 215 && b > 215;
    const yl = isYellow(r, g, b);
    if (on) white++;
    if (yl) yellow++;
    px[i] = px[i + 1] = px[i + 2] = on ? 0 : 255;
    py[i] = py[i + 1] = py[i + 2] = yl ? 0 : 255; py[i + 3] = 255;
  }
  // a mostly white picture (a light screenshot, a document) is read well as it is: no second pass
  const some = (n) => n > 0.002 * w * h && n < 0.35 * w * h;
  if (some(white)) { ctx.putImageData(d, 0, 0); out.push(c.toBuffer('image/png')); }
  if (some(yellow)) { ctx.putImageData(y, 0, 0); out.push(c.toBuffer('image/png')); }
  return out;
}

let read = async (png) => {
  const w = await getWorker();
  const { data } = await w.recognize(png);
  return data.text || '';
};

/** The text of a picture, spaces folded ('' when there is none). One picture at a time. Throws { code: 'ELOCAL' }. */
function textOf(buf) {
  const run = async () => {
    const pngs = await prepare(buf);
    if (!pngs || !pngs.length) return '';
    try {
      const parts = [];
      for (const png of pngs) parts.push(await read(png));
      return parts.join('\n').replace(/\s+/g, ' ').trim().slice(0, 4000);
    } catch (err) {
      stop(); // a broken worker is not reused
      throw Object.assign(new Error(err?.message || String(err)), { code: 'ELOCAL' });
    } finally {
      if (idle) clearTimeout(idle);
      idle = setTimeout(stop, IDLE_MS); idle.unref?.();
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

module.exports = {
  textOf, usable, status,
  _test: { prepare, stop, setRead: (fn) => { const old = read; read = fn; return old; } }
};
