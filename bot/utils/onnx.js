// ONNX Runtime for the picture models' threads (imageClipWorker.js, imageVitWorker.js, imageModWorker.js). The native build
// (onnxruntime-node, an optional dependency) runs the same model files with the same weights ~9× faster than the
// WebAssembly one — measured on this bot's models, one thread: ViT 2.35 s → 0.25 s a look, CLIP 0.165 s → 0.018 s, the
// answers the same (mean difference 0.004 of a share). It is used when it is installed and loads; otherwise, or with
// IMAGE_MOD_NATIVE=off, the WebAssembly build (onnxruntime-web, always installed) does the work, only slower.
// IMAGE_MOD_THREADS (1–8, default 1): threads each model may use — more answers faster but takes more of the CPU.
const nativeAllowed = () => String(process.env.IMAGE_MOD_NATIVE || '').trim().toLowerCase() !== 'off';
const threads = () => { const n = Number(process.env.IMAGE_MOD_THREADS); return Number.isInteger(n) && n >= 1 && n <= 8 ? n : 1; };

let picked = null;
/** { ort, native, options } — the runtime and the session options for it. */
function runtime() {
  if (picked) return picked;
  if (nativeAllowed()) {
    try {
      const ort = require('onnxruntime-node');
      picked = { ort, native: true, options: { graphOptimizationLevel: 'all', intraOpNumThreads: threads(), interOpNumThreads: 1, executionMode: 'sequential' } };
      return picked;
    } catch { /* not installed or its binary does not load here: the WebAssembly build */ }
  }
  const ort = require('onnxruntime-web');
  ort.env.wasm.numThreads = threads();
  ort.env.logLevel = 'error';
  picked = { ort, native: false, options: { graphOptimizationLevel: 'all', enableCpuMemArena: false } };
  return picked;
}

/** A session for a model file (its path, or its bytes). */
async function session(modelPath) {
  const bytes = Buffer.isBuffer(modelPath) ? modelPath : require('fs').readFileSync(modelPath);
  const { ort, native, options } = runtime();
  try { return await ort.InferenceSession.create(bytes, options); } catch (err) {
    if (!native) throw err;
    picked = null; process.env.IMAGE_MOD_NATIVE = 'off'; // the native build is broken here: WebAssembly from now on
    const web = runtime();
    return web.ort.InferenceSession.create(bytes, web.options);
  }
}

/** Is the native build there (for the panel)? Checked without loading it. */
function nativeInstalled() {
  if (!nativeAllowed()) return false;
  try { require.resolve('onnxruntime-node'); return true; } catch { return false; }
}

module.exports = { runtime, session, nativeInstalled, threads };
