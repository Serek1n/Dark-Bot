// The CLIP picture model of «Картинки (ИИ)» → «Нацистская символика», in its own thread (bot/utils/modelThread.js).
// ONNX Runtime: native when installed, else WebAssembly (bot/utils/onnx.js). workerData: { modelPath }.
// In: { id, pixels } (Float32 CLIP input 3×224×224, already normalised). Out: { id, result: [512 numbers, length 1] }.
const { parentPort, isMainThread, workerData } = require('worker_threads');

let session = null;
const onnx = require('../utils/onnx');
async function load() {
  if (!session) session = await onnx.session(workerData.modelPath);
  return session;
}

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, pixels }) => {
  try {
    const s = await load();
    const { ort } = onnx.runtime();
    const r = await s.run({ pixel_values: new ort.Tensor('float32', new Float32Array(pixels), [1, 3, 224, 224]) });
    const e = Array.from((r.image_embeds || r[s.outputNames[0]]).data);
    const n = Math.hypot(...e) || 1;
    parentPort.postMessage({ id, result: e.map((v) => v / n) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
