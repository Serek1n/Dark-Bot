// The ViT NSFW model of «Картинки (ИИ)» (imageVit.js), in its own thread (bot/utils/modelThread.js).
// ONNX Runtime: native when installed, else WebAssembly (bot/utils/onnx.js). workerData: { modelPath }.
// In: { id, rgb } (RGB bytes of a 384×384 picture, 448×448 for kind large). Out: { id, result: 0…1 } (the share of «nsfw») or { id, error }.
const { parentPort, isMainThread, workerData } = require('worker_threads');

// workerData.kind 'large': Freepik's EVA-02 — 448×448, CLIP's mean and spread, four levels (neutral, low, medium, high)
const LARGE = workerData?.kind === 'large';
const SIDE = LARGE ? 448 : 384;
const MEAN = LARGE ? [0.48145466, 0.4578275, 0.40821073] : [0.5, 0.5, 0.5];
const STD = LARGE ? [0.26862954, 0.26130258, 0.27577711] : [0.5, 0.5, 0.5];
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
    const x = new Float32Array(3 * n); // (v / 255 − mean) / spread, channels first
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = (px[i * 3 + c] / 255 - MEAN[c]) / STD[c];
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, SIDE, SIDE]) });
    if (LARGE) { // softmax of the four levels; everything but «neutral» agrees (the base one calls «sexy» nsfw too)
      const l = Array.from(r[s.outputNames[0]].data, Number); const m = Math.max(...l); const e = l.map((v) => Math.exp(v - m));
      parentPort.postMessage({ id, result: 1 - e[0] / e.reduce((a, b) => a + b, 0) });
      return;
    }
    const [sfw, nsfw] = r[s.outputNames[0]].data;
    parentPort.postMessage({ id, result: 1 / (1 + Math.exp(sfw - nsfw)) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
