// The CLIP picture model of «Картинки (ИИ)» → «Нацистская символика», in its own thread (bot/utils/modelThread.js).
// ONNX Runtime with WebAssembly, one thread. workerData: { modelPath }.
// In: { id, pixels } (Float32 CLIP input 3×224×224, already normalised). Out: { id, result: [512 numbers, length 1] }.
const { parentPort, isMainThread, workerData } = require('worker_threads');

let session = null;
async function load() {
  if (session) return session;
  const ort = require('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  session = await ort.InferenceSession.create(require('fs').readFileSync(workerData.modelPath), { graphOptimizationLevel: 'all', enableCpuMemArena: false });
  return session;
}

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, pixels }) => {
  try {
    const s = await load();
    const ort = require('onnxruntime-web');
    const r = await s.run({ pixel_values: new ort.Tensor('float32', new Float32Array(pixels), [1, 3, 224, 224]) });
    const e = Array.from((r.image_embeds || r[s.outputNames[0]]).data);
    const n = Math.hypot(...e) || 1;
    parentPort.postMessage({ id, result: e.map((v) => v / n) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
