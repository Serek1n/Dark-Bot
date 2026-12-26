// The built-in picture model of «Картинки (ИИ)», in its own thread so the bot never waits for it.
// NSFWJS (MobileNetV2, the copy bundled with the nsfwjs package, works offline). It runs on ONNX Runtime
// (bot/utils/onnx.js: native when installed, else WebAssembly) from bot/assets/models/nsfwjs-mobilenetv2.onnx.gz —
// the same network with the same weights, converted by scripts/nsfwjs-to-onnx.py. Measured on 3300 views of 660
// pictures: the answers differ by at most 0.0001, no verdict changes; 77 ms a look → 9 ms native, 44 ms WebAssembly.
// When that file is missing or does not load, or with IMAGE_MOD_NSFW_ONNX=off, it runs as before on TensorFlow.js.
// In: { id, w, h, rgb } (RGB bytes of a 224×224 picture). Out: { id, result: { Drawing, Hentai, Neutral, Porn, Sexy } } or { id, error }.
const { parentPort, isMainThread } = require('worker_threads');
const path = require('path');

// TensorFlow.js and NSFWJS greet on the console; the bot's log stays clean (in the model's own thread only)
if (!isMainThread && parentPort) {
  const quiet = () => {};
  console.log = quiet; console.info = quiet; console.warn = quiet;
}

const CLASSES = ['Drawing', 'Hentai', 'Neutral', 'Porn', 'Sexy']; // the network's outputs, in order (nsfwjs NSFW_CLASSES)
const ONNX_FILE = path.join(__dirname, '..', 'assets', 'models', 'nsfwjs-mobilenetv2.onnx.gz');
const onnxAllowed = () => String(process.env.IMAGE_MOD_NSFW_ONNX || '').trim().toLowerCase() !== 'off';

let model = null;
async function loadOnnx() {
  const bytes = require('zlib').gunzipSync(require('fs').readFileSync(ONNX_FILE));
  const onnx = require('../utils/onnx');
  const s = await onnx.session(bytes);
  return {
    kind: 'onnx',
    backend: onnx.runtime().native ? 'native' : 'wasm',
    async classify(w, h, rgb) {
      const x = new Float32Array(rgb.length); // NSFWJS: v / 255, channels last, as TensorFlow.js gives it
      for (let i = 0; i < rgb.length; i++) x[i] = rgb[i] / 255;
      const r = await s.run({ [s.inputNames[0]]: new (onnx.runtime().ort.Tensor)('float32', x, [1, h, w, 3]) });
      const out = r[s.outputNames[0]].data;
      return Object.fromEntries(CLASSES.map((c, i) => [c, out[i]]));
    }
  };
}
async function loadTfjs() {
  const tf = require('@tensorflow/tfjs');
  require('@tensorflow/tfjs-backend-wasm');
  tf.enableProdMode();
  try { await tf.setBackend('wasm'); } catch { await tf.setBackend('cpu'); }
  await tf.ready();
  const net = await require('nsfwjs').load('MobileNetV2');
  return {
    kind: 'tfjs',
    backend: 'tfjs',
    async classify(w, h, rgb) {
      const img = tf.tensor3d(rgb, [h, w, 3], 'int32');
      let preds;
      try { preds = await net.classify(img, 5); } finally { img.dispose(); }
      const probs = {};
      for (const p of preds) probs[p.className] = p.probability;
      return probs;
    }
  };
}
async function load() {
  if (model) return model;
  if (onnxAllowed()) {
    try { model = await loadOnnx(); return model; } catch { /* the file is missing or ONNX Runtime does not load: as before */ }
  }
  model = await loadTfjs();
  return model;
}

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, w, h, rgb }) => {
  try {
    const m = await load();
    const scores = await m.classify(w, h, new Uint8Array(rgb));
    parentPort.postMessage({ id, result: { scores, backend: m.backend } });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});

module.exports = { _test: { load, loadOnnx, loadTfjs, CLASSES, ONNX_FILE } };
