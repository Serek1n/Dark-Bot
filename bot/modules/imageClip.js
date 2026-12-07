// «Картинки (ИИ)» → «Нацистская символика», «Жестокость и кровь», «Самоповреждение»: CLIP (ViT-B/32, a picture-and-text
// model, MIT; the int8 ONNX build of Xenova/clip-vit-base-patch32) compares a picture with descriptions — «a swastika»,
// «a bloody wound», «cuts on a wrist»… — and with ordinary ones («a video game screenshot», «ketchup on food»…); the share
// of each kind's descriptions is its score. One look at a picture gives all three.
// Not for politics: CLIP takes any screenshot with Cyrillic text for «a photo of Zelensky» (tried: 0.5–0.75 on chat
// screenshots), so politics is caught in text only (bot/utils/politics.js).
// The descriptions were turned into numbers once (bot/assets/clip-labels.json), so only the picture half runs here.
//
// Free and offline once the model is on disk: the file (~89 MB) is downloaded on first use from Hugging Face
// (IMAGE_MOD_CLIP_URL for a mirror) into data/models and checked by its SHA-256. Off unless a server turns one of its
// categories on; IMAGE_MOD_CLIP=off forbids it for the whole bot. ~0.02 s a look natively, ~0.17 s in WebAssembly (bot/utils/onnx.js), ~600 MB of memory while in use (its thread stops
// after 30 minutes without pictures). It does not get memes or hints — only what it can see.
const fs = require('fs');
const path = require('path');

const MODEL = {
  file: 'clip-vit-b32-vision-q8.onnx',
  sha256: '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299',
  bytes: 89117001,
  url: 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx'
};
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];
const SIDE = 224;
const TILE_FROM = 600; // a bigger picture is also looked at in four parts (a small symbol on a big screenshot)

const allowed = () => String(process.env.IMAGE_MOD_CLIP || '').trim().toLowerCase() !== 'off';
const installed = () => { try { require.resolve('onnxruntime-web'); return true; } catch { return false; } };
const modelFile = require('../utils/modelFile').create({ ...MODEL, name: 'CLIP', mirror: () => process.env.IMAGE_MOD_CLIP_URL });
const state = modelFile.state;
function status() {
  return { allowed: allowed(), installed: installed(), ...modelFile.status() };
}
const ensureModel = () => modelFile.ensure();

const thread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageClipWorker.js'), workerData: () => ({ modelPath: modelFile.file() }), memoryMb: 256,
  error: (msg) => Object.assign(new Error(`CLIP: ${msg}`), { code: 'ELOCAL' })
});

// ---- the descriptions ----
let labels = null;
function labelsOf() {
  if (labels) return labels;
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'clip-labels.json'), 'utf8'));
  labels = [];
  for (const [kind, vecs] of Object.entries(raw.vectors)) for (const v of vecs) labels.push({ kind, v });
  return labels;
}

/** The share of each kind of descriptions for an image embedding (softmax over all, CLIP's scale 100): { nazi, gore, … }. Pure. */
function sharesOf(embedding) {
  const ls = labelsOf();
  const logits = ls.map(({ v }) => { let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * embedding[i]; return 100 * s; });
  const m = Math.max(...logits);
  const ex = logits.map((l) => Math.exp(l - m));
  const z = ex.reduce((a, b) => a + b, 0);
  const out = {};
  ex.forEach((e, i) => { out[ls[i].kind] = (out[ls[i].kind] || 0) + e / z; });
  return out;
}
const shareOf = (embedding, kind = 'nazi') => sharesOf(embedding)[kind] || 0;
// the description kinds (bot/assets/clip-labels.json) → the categories of «Картинки (ИИ)»
const KINDS = { extremism: 'nazi', violence: 'gore', selfHarm: 'selfharm' };

/** CLIP's input for a region: resized so its short side is 224, the middle square, normalised. */
function inputOf(img, [sx, sy, sw, sh]) {
  const { createCanvas } = require('@napi-rs/canvas');
  const k = SIDE / Math.min(sw, sh); const w = sw * k; const h = sh * k;
  const c = createCanvas(SIDE, SIDE); const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, SIDE, SIDE);
  ctx.drawImage(img, sx, sy, sw, sh, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
  const d = ctx.getImageData(0, 0, SIDE, SIDE).data;
  const f = new Float32Array(3 * SIDE * SIDE);
  for (let i = 0; i < SIDE * SIDE; i++) for (let ch = 0; ch < 3; ch++) f[ch * SIDE * SIDE + i] = (d[i * 4 + ch] / 255 - MEAN[ch]) / STD[ch];
  return f;
}

let embed = (pixels) => thread.run({ pixels: pixels.buffer }, [pixels.buffer]);

/**
 * The scores of a picture (0…1), the highest of its views: { extremism, violence, selfHarm, at: { category: region } }. null: the model is not on disk yet (its download
 * starts in the background — the picture is let through rather than waiting for 89 MB), CLIP is off or not installed.
 */
async function score(buf) {
  if (!allowed() || !installed()) return null;
  if (!status().ready) { ensureModel().catch(() => {}); return null; }
  const { loadImage } = require('@napi-rs/canvas');
  let img;
  try { img = await loadImage(buf); } catch { return null; }
  const W = img.width; const H = img.height;
  if (!W || !H) return null;
  const regions = [[0, 0, W, H]];
  if (Math.max(W, H) >= TILE_FROM) {
    const w = Math.round(W * 0.6); const h = Math.round(H * 0.6);
    for (const [x, y] of [[0, 0], [W - w, 0], [0, H - h], [W - w, H - h]]) regions.push([x, y, w, h]);
  }
  const best = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]));
  best.at = {}; // the region of each category's highest score (0 the whole, 1–4 the corners)
  for (let i = 0; i < regions.length; i++) {
    const sh = sharesOf(await embed(inputOf(img, regions[i])));
    for (const [cat, kind] of Object.entries(KINDS)) if ((sh[kind] || 0) > best[cat]) { best[cat] = sh[kind]; best.at[cat] = i; }
  }
  return best;
}

/**
 * CLIP's numbers of the whole picture (512, normalised) — for «Память примеров» (imageLearn.js): two pictures with close
 * numbers look alike. null when CLIP can't run now (forbidden, not installed, the model not downloaded yet).
 */
async function embeddingOf(buf) {
  if (!allowed() || !installed() || !status().ready) return null;
  const { loadImage } = require('@napi-rs/canvas');
  let img;
  try { img = await loadImage(buf); } catch { return null; }
  if (!img.width || !img.height) return null;
  const e = Array.from(await embed(inputOf(img, [0, 0, img.width, img.height])));
  const n = Math.sqrt(e.reduce((s, x) => s + x * x, 0)) || 1;
  return e.map((x) => x / n);
}

module.exports = {
  score, embeddingOf, status, ensureModel, shareOf, sharesOf, KINDS, MODEL,
  _test: { inputOf, stop: () => thread.stop(), setEmbed: (fn) => { const old = embed; embed = fn; return old; }, state }
};
