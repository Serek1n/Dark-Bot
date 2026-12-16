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
//
// «Расширенная» (a server whose owner has Support Pack or SP+ chooses it in the panel, images.clipModel 'large'): CLIP
// ViT-B/16 (MIT; Xenova/clip-vit-base-patch16, int8 ONNX, ~87 MB, IMAGE_MOD_CLIP_LARGE=off forbids it,
// IMAGE_MOD_CLIP_LARGE_URL for a mirror) — the same descriptions, its own numbers (bot/assets/clip-labels-b16.json).
// Measured with the bot's own regions on 726 ordinary pictures (photos, games, cartoons, screenshots, banners): «Жестокость»
// at its normal step 9 false alarms with B/32, 4 with B/16; «Нацистская символика» — both only on «HEIL HITLER» text
// pictures (2 and 4); 24 swastikas drawn on photos — B/32 found 23 at 0.9, B/16 all 24. ~3× slower (0.27 s a picture
// against 0.1 s). ViT-L/14 was tried too and rejected: 26 false alarms for «Жестокость» (a wine glass, a truck…).
// Real gore and self-harm pictures were not used for measuring, so how much more of them it finds is not known.
// «Память примеров» and a server's own categories (imageCustom.js) stay on B/32: their numbers are B/32's.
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
const LARGE = {
  file: 'clip-vit-b16-vision-q8.onnx',
  sha256: '44eece4fe5fe4e0359a88268a327adf758633a1aade3917690b952bef1501f96',
  bytes: 87461602,
  url: 'https://huggingface.co/Xenova/clip-vit-base-patch16/resolve/main/onnx/vision_model_quantized.onnx'
};
const MODELS = ['base', 'large'];

const allowed = () => String(process.env.IMAGE_MOD_CLIP || '').trim().toLowerCase() !== 'off';
const installed = () => { try { require.resolve('onnxruntime-web'); return true; } catch { return false; } };
const modelFile = require('../utils/modelFile').create({ ...MODEL, name: 'CLIP', mirror: () => process.env.IMAGE_MOD_CLIP_URL });
const state = modelFile.state;
function status() {
  return { allowed: allowed(), installed: installed(), ...modelFile.status(), large: { allowed: largeAllowed(), ...largeFile.status(), mb: 87 } };
}
const ensureModel = () => modelFile.ensure();

// ---- «Расширенная»: B/16, only for servers whose owner has Support Pack or SP+ ----
const largeAllowed = () => allowed() && String(process.env.IMAGE_MOD_CLIP_LARGE || '').trim().toLowerCase() !== 'off';
const largeFile = require('../utils/modelFile').create({ ...LARGE, name: 'CLIP B/16', mirror: () => process.env.IMAGE_MOD_CLIP_LARGE_URL });
/** Can the extended model look now; when allowed and not on disk yet, its download starts in the background. */
function largeUsable() {
  if (!largeAllowed() || !installed()) return false;
  if (largeFile.ready()) return true;
  largeFile.ensure().catch(() => {});
  return false;
}
/** 'large' when the server chose it, its owner has Support Pack or SP+ and the model is on disk; else 'base'. */
async function modelFor(guild, cfg) {
  if (cfg?.clipModel !== 'large' || !largeAllowed()) return 'base';
  if (!await require('./supportPack').ownerHasSp(guild?.ownerId).catch(() => false)) return 'base';
  return largeUsable() ? 'large' : 'base';
}

const threadOf = (file, kind) => require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageClipWorker.js'), workerData: () => ({ modelPath: file.file() }), memoryMb: 256,
  ...(kind === 'large' ? { idleMs: 15 * 60_000 } : {}),
  error: (msg) => Object.assign(new Error(`CLIP: ${msg}`), { code: 'ELOCAL' })
});
const thread = threadOf(modelFile, 'base');
const largeThread = threadOf(largeFile, 'large');

// ---- the descriptions ----
const labels = {};
const LABEL_FILES = { base: 'clip-labels.json', large: 'clip-labels-b16.json' };
function labelsOf(model = 'base') {
  const m = model === 'large' ? 'large' : 'base';
  if (labels[m]) return labels[m];
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', LABEL_FILES[m]), 'utf8'));
  labels[m] = [];
  for (const [kind, vecs] of Object.entries(raw.vectors)) for (const v of vecs) labels[m].push({ kind, v });
  return labels[m];
}

/** The share of each kind of descriptions for an image embedding (softmax over all, CLIP's scale 100): { nazi, gore, … }. Pure. */
function sharesOf(embedding, model = 'base') {
  const ls = labelsOf(model);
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

/**
 * CLIP's input for a region, normalised: fit 'model' — resized so its short side is 224, the middle square (as CLIP was
 * trained); fit 'pad' — the whole region inside the square, with fields of CLIP's mean colour (they read as nothing).
 */
const PAD_FILL = `rgb(${MEAN.map((m) => Math.round(m * 255)).join(',')})`;
function inputOf(img, [sx, sy, sw, sh], fit = 'model') {
  const { createCanvas } = require('@napi-rs/canvas');
  const k = fit === 'pad' ? SIDE / Math.max(sw, sh) : SIDE / Math.min(sw, sh); const w = sw * k; const h = sh * k;
  const c = createCanvas(SIDE, SIDE); const ctx = c.getContext('2d');
  ctx.fillStyle = fit === 'pad' ? PAD_FILL : '#ffffff'; ctx.fillRect(0, 0, SIDE, SIDE);
  ctx.drawImage(img, sx, sy, sw, sh, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
  const d = ctx.getImageData(0, 0, SIDE, SIDE).data;
  const f = new Float32Array(3 * SIDE * SIDE);
  for (let i = 0; i < SIDE * SIDE; i++) for (let ch = 0; ch < 3; ch++) f[ch * SIDE * SIDE + i] = (d[i * 4 + ch] / 255 - MEAN[ch]) / STD[ch];
  return f;
}

let embed = (pixels, model = 'base') => (model === 'large' ? largeThread : thread).run({ pixels: pixels.buffer }, [pixels.buffer]);
// CLIP's numbers of a whole picture, by its bytes: «Память примеров» and the check both need them — one run, not two
const wholeMemo = { base: new WeakMap(), large: new WeakMap() };
function wholeOf(buf, img, model = 'base') {
  const memo = wholeMemo[model === 'large' ? 'large' : 'base'];
  let p = memo.get(buf);
  if (!p) {
    p = embed(inputOf(img, [0, 0, img.width, img.height]), model);
    memo.set(buf, p);
    p.catch(() => memo.delete(buf));
  }
  return p;
}

/**
 * The scores of a picture (0…1), the highest of its views: { extremism, violence, selfHarm, at: { category: region } }. null: the model is not on disk yet (its download
 * starts in the background — the picture is let through rather than waiting for 89 MB), CLIP is off or not installed.
 * `model` 'large': B/16 (see modelFor); when it cannot look now, B/32 does.
 */
async function score(buf, model = 'base') {
  if (!allowed() || !installed()) return null;
  if (model === 'large' && !largeUsable()) model = 'base';
  if (model === 'base' && !status().ready) { ensureModel().catch(() => {}); return null; }
  let img;
  try { img = await require('../utils/decoded').decode(buf); } catch { return null; }
  const W = img.width; const H = img.height;
  if (!W || !H) return null;
  // the whole, the corners of a big picture, and for an elongated one the whole with fields and squares along it
  const regions = require('../utils/imageRegions').regionsOf(W, H, 'clip');
  const best = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]));
  best.at = {}; // where each category's highest score is (0 the whole, 1–4 the corners, a name for the others)
  for (let i = 0; i < regions.length; i++) {
    const g = regions[i];
    const sh = sharesOf(await (i === 0 ? wholeOf(buf, img, model) : embed(inputOf(img, g.r, g.fit), model)), model);
    for (const [cat, kind] of Object.entries(KINDS)) if ((sh[kind] || 0) > best[cat]) { best[cat] = sh[kind]; best.at[cat] = g.at; }
  }
  return best;
}

/**
 * CLIP's numbers of the whole picture (512, normalised) — for «Память примеров» (imageLearn.js): two pictures with close
 * numbers look alike. null when CLIP can't run now (forbidden, not installed, the model not downloaded yet).
 */
async function embeddingOf(buf) {
  if (!allowed() || !installed() || !status().ready) return null;
  let img;
  try { img = await require('../utils/decoded').decode(buf); } catch { return null; }
  if (!img.width || !img.height) return null;
  const e = Array.from(await wholeOf(buf, img));
  const n = Math.sqrt(e.reduce((s, x) => s + x * x, 0)) || 1;
  return e.map((x) => x / n);
}

module.exports = {
  score, embeddingOf, status, ensureModel, modelFor, largeUsable, shareOf, sharesOf, KINDS, MODEL, LARGE, MODELS, labels: labelsOf,
  _test: { inputOf, largeFile, stop: () => { thread.stop(); largeThread.stop(); }, setEmbed: (fn) => { const old = embed; embed = fn; return old; }, state }
};
