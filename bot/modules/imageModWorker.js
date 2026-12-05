// The built-in picture model of «Картинки (ИИ)», in its own thread so the bot never waits for it.
// NSFWJS (MobileNetV2, bundled with the package, works offline) on TensorFlow.js with the WebAssembly backend.
// In: { id, w, h, rgb } (RGB bytes of a 224×224 picture). Out: { id, result: { Drawing, Hentai, Neutral, Porn, Sexy } } or { id, error }.
const { parentPort, isMainThread } = require('worker_threads');

// TensorFlow.js and NSFWJS greet on the console; the bot's log stays clean (in the model's own thread only)
if (!isMainThread && parentPort) {
  const quiet = () => {};
  console.log = quiet; console.info = quiet; console.warn = quiet;
}

let model = null;
async function load() {
  if (model) return model;
  const tf = require('@tensorflow/tfjs');
  require('@tensorflow/tfjs-backend-wasm');
  tf.enableProdMode();
  try { await tf.setBackend('wasm'); } catch { await tf.setBackend('cpu'); }
  await tf.ready();
  const nsfw = require('nsfwjs');
  model = { tf, net: await nsfw.load('MobileNetV2') };
  return model;
}

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, w, h, rgb }) => {
  try {
    const { tf, net } = await load();
    const img = tf.tensor3d(new Uint8Array(rgb), [h, w, 3], 'int32');
    let preds;
    try { preds = await net.classify(img, 5); } finally { img.dispose(); }
    const probs = {};
    for (const p of preds) probs[p.className] = p.probability;
    parentPort.postMessage({ id, result: probs });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
