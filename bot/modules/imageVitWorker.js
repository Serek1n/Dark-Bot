// The ViT NSFW model of «Картинки (ИИ)» (imageVit.js), in its own thread (bot/utils/modelThread.js).
// ONNX Runtime: native when installed, else WebAssembly (bot/utils/onnx.js). workerData: { modelPath }.
// In: { id, rgb } (RGB bytes of a 384×384 picture). Out: { id, result: 0…1 } (the share of «nsfw») or { id, error }.
const { parentPort, isMainThread, workerData } = require('worker_threads');

const SIDE = 384;
let session = null;
const onnx = require('../utils/onnx');
async function load() {
  if (!session) session = await onnx.session(workerData.modelPath);
  return session;
}

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, rgb }) => {
  try {
    const s = await load();
    const { ort } = onnx.runtime();
    const px = new Uint8Array(rgb); const n = SIDE * SIDE;
    const x = new Float32Array(3 * n); // ViT: (v / 255 − 0.5) / 0.5, channels first
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = px[i * 3 + c] / 127.5 - 1;
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, SIDE, SIDE]) });
    const [sfw, nsfw] = r[s.outputNames[0]].data;
    parentPort.postMessage({ id, result: 1 / (1 + Math.exp(sfw - nsfw)) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
