// «Картинки (ИИ)» → 18+ and «откровенные»: the second opinion. NSFWJS (imageModWorker.js) is quick but takes plenty of
// ordinary photos for 18+ (measured: ~8 % of 500 COCO photos in one of their views); this ViT model
// (AdamCodd/vit-base-nsfw-detector, Apache-2.0, int8 ONNX, 384×384; trained to call «sexy» pictures nsfw too) is slow
// (~0.25 s a look natively, ~2.4 s in WebAssembly — bot/utils/onnx.js) but rarely wrong — so it looks only at the views NSFWJS flagged, and a picture counts only when both
// agree. Measured: no COCO photo left flagged; the stream preview with deep cleavage still caught.
// Downloaded on first use (~89 MB) into data/models, checked by SHA-256 (IMAGE_MOD_VIT_URL for a mirror);
// IMAGE_MOD_VIT=off forbids it — then NSFWJS decides alone, by the whole picture only.
const path = require('path');

const MODEL = {
  file: 'vit-nsfw-detector-q8.onnx',
  sha256: '432763a6899ebc418c55f784b98f90565e5fc694c778d2ffcb0294b12f6a7404',
  bytes: 88500985,
  url: 'https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/main/onnx/model_quantized.onnx'
};
const SIDE = 384;
const AGREE = 0.5; // the ViT's share of «nsfw» from which it agrees

const allowed = () => String(process.env.IMAGE_MOD_VIT || '').trim().toLowerCase() !== 'off';
const installed = () => { try { require.resolve('onnxruntime-web'); return true; } catch { return false; } };
const modelFile = require('../utils/modelFile').create({ ...MODEL, name: 'ViT', mirror: () => process.env.IMAGE_MOD_VIT_URL });
const status = () => ({ allowed: allowed(), installed: installed(), ...modelFile.status() });
const ensureModel = () => modelFile.ensure();
/** Can it be asked right now? If it could be but is not downloaded yet, the download starts. */
function usable() {
  if (!allowed() || !installed()) return false;
  if (modelFile.ready()) return true;
  ensureModel().catch(() => {});
  return false;
}

const thread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageVitWorker.js'), workerData: () => ({ modelPath: modelFile.file() }), memoryMb: 256,
  error: (msg) => Object.assign(new Error(`ViT: ${msg}`), { code: 'ELOCAL' })
});
let look = (view) => thread.run({ rgb: view.rgb.buffer }, [view.rgb.buffer]);

/** The ViT's share of «nsfw» (0…1) for one view: { w: 384, h: 384, rgb } from imageMod's views(buf, 384). */
const nsfwOf = (view) => look(view);

module.exports = {
  nsfwOf, usable, status, ensureModel, MODEL, SIDE, AGREE,
  _test: { stop: () => thread.stop(), setLook: (fn) => { const old = look; look = fn; return old; } }
};
