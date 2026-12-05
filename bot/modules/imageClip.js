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
// categories on; IMAGE_MOD_CLIP=off forbids it for the whole bot. ~0.2 s a look, ~600 MB of memory while in use (its thread stops
// after 30 minutes without pictures). It does not get memes or hints — only what it can see.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../utils/logger');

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

const modelsDir = () => process.env.IMAGE_MOD_MODELS_DIR || path.join(__dirname, '..', '..', 'data', 'models');
const modelPath = () => path.join(modelsDir(), MODEL.file);
const allowed = () => String(process.env.IMAGE_MOD_CLIP || '').trim().toLowerCase() !== 'off';
const installed = () => { try { require.resolve('onnxruntime-web'); return true; } catch { return false; } };

const state = { download: null, lastError: null }; // download: null | 'running' | 'done'
function status() {
  let ready = false;
  try { ready = fs.statSync(modelPath()).size === MODEL.bytes; } catch { /* not there yet */ }
  return { allowed: allowed(), installed: installed(), ready, downloading: state.download === 'running', lastError: state.lastError };
}

// ---- the model file: downloaded once, checked by its hash ----
let downloading = null;
function ensureModel() {
  if (status().ready) return Promise.resolve(modelPath());
  if (downloading) return downloading;
  downloading = (async () => {
    state.download = 'running';
    const axios = require('axios');
    fs.mkdirSync(modelsDir(), { recursive: true });
    const part = modelPath() + '.part';
    try {
      const res = await axios.get(process.env.IMAGE_MOD_CLIP_URL || MODEL.url, { responseType: 'stream', timeout: 60_000, maxContentLength: MODEL.bytes + 1024, maxRedirects: 5 });
      const hash = crypto.createHash('sha256'); let size = 0;
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(part);
        res.data.on('data', (c) => { size += c.length; hash.update(c); if (size > MODEL.bytes) res.data.destroy(new Error('файл модели больше ожидаемого')); });
        res.data.on('error', reject); out.on('error', reject); out.on('finish', resolve);
        res.data.pipe(out);
      });
      const sum = hash.digest('hex');
      if (sum !== MODEL.sha256 || size !== MODEL.bytes) throw new Error('файл модели не совпал с ожидаемым (контрольная сумма)');
      fs.renameSync(part, modelPath());
      state.download = 'done'; state.lastError = null;
      logger.info('Image moderation: CLIP model downloaded');
      return modelPath();
    } catch (err) {
      fs.rmSync(part, { force: true });
      state.download = null;
      state.lastError = `не удалось скачать модель CLIP: ${err?.response?.status ? `ответ ${err.response.status}` : err.message}`;
      throw Object.assign(new Error(state.lastError), { code: 'ELOCAL' });
    } finally { downloading = null; }
  })();
  return downloading;
}

const thread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageClipWorker.js'), workerData: { modelPath: modelPath() }, memoryMb: 256,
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
 * The scores of a picture (0…1), the highest of its views: { extremism, violence, selfHarm }. null: the model is not on disk yet (its download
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
  for (const r of regions) {
    const sh = sharesOf(await embed(inputOf(img, r)));
    for (const [cat, kind] of Object.entries(KINDS)) best[cat] = Math.max(best[cat], sh[kind] || 0);
  }
  return best;
}

module.exports = {
  score, status, ensureModel, shareOf, sharesOf, KINDS, MODEL,
  _test: { inputOf, stop: () => thread.stop(), setEmbed: (fn) => { const old = embed; embed = fn; return old; }, state }
};
