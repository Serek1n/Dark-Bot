// «Картинки (ИИ)» → 18+ and «откровенные»: the second opinion. NSFWJS (imageModWorker.js) is quick but takes plenty of
// ordinary photos for 18+ (measured: ~8 % of 500 COCO photos in one of their views); this ViT model
// (AdamCodd/vit-base-nsfw-detector, Apache-2.0, int8 ONNX, 384×384; trained to call «sexy» pictures nsfw too) is slow
// (~0.25 s a look natively, ~2.4 s in WebAssembly — bot/utils/onnx.js) but rarely wrong — so it looks only at the views NSFWJS flagged, and a picture counts only when both
// agree. Measured: no COCO photo left flagged; the stream preview with deep cleavage still caught.
// Downloaded on first use (~89 MB) into data/models, checked by SHA-256 (IMAGE_MOD_VIT_URL for a mirror);
// IMAGE_MOD_VIT=off forbids it — then NSFWJS decides alone, by the whole picture only.
// The extended second opinion (images config nsfwModel: 'large'), only for servers whose owner has Support Pack or SP+:
// Freepik/nsfw_image_detector (EVA-02, MIT; the int8 ONNX build of sitatech, ~91 MB, 448×448), four levels — neutral,
// low, medium, high; its share of low + medium + high is the agreement, as the base one calls «sexy» nsfw too. Measured on
// 726 ordinary pictures (COCO photos, game screenshots, cartoons, memes): base 12 at 0.5, 8 of them plainly wrong
// (dressed people, soldiers in a game); extended 5, all near 0.5 (a hot dog, a banana) or truly revealing. ~0.53 s a look
// natively against ~0.17 s. The owner's Freepik benchmark: high 99.5 %, neutral 99.9 % (AdamCodd 98.6 %, 98.4 %).
// Without Support Pack, or when it cannot work (not downloaded yet, IMAGE_MOD_VIT_LARGE=off), the base one answers.
const path = require('path');

const MODEL = {
  file: 'vit-nsfw-detector-q8.onnx',
  sha256: '432763a6899ebc418c55f784b98f90565e5fc694c778d2ffcb0294b12f6a7404',
  bytes: 88500985,
  url: 'https://huggingface.co/AdamCodd/vit-base-nsfw-detector/resolve/main/onnx/model_quantized.onnx'
};
const LARGE = {
  file: 'freepik-nsfw-detector-q8.onnx',
  sha256: 'b0063a2e02ca65d11b09914841df4354a8140d80265a583e09e61ea2c826d29d',
  bytes: 90543085,
  url: 'https://huggingface.co/sitatech/freepik_nsfw_detector_onnx/resolve/main/onnx/model_quantized.onnx'
};
const SIDE = 384;
const LARGE_SIDE = 448;
const AGREE = 0.5; // the ViT's share of «nsfw» from which it agrees
const MODELS = ['base', 'large'];

const allowed = () => String(process.env.IMAGE_MOD_VIT || '').trim().toLowerCase() !== 'off';
const installed = () => { try { require.resolve('onnxruntime-web'); return true; } catch { return false; } };
const modelFile = require('../utils/modelFile').create({ ...MODEL, name: 'ViT', mirror: () => process.env.IMAGE_MOD_VIT_URL });
const largeAllowed = () => allowed() && String(process.env.IMAGE_MOD_VIT_LARGE || '').trim().toLowerCase() !== 'off';
const largeFile = require('../utils/modelFile').create({ ...LARGE, name: 'Freepik NSFW', mirror: () => process.env.IMAGE_MOD_VIT_LARGE_URL });
const status = () => ({ allowed: allowed(), installed: installed(), ...modelFile.status(), large: { allowed: largeAllowed(), ...largeFile.status(), mb: Math.round(LARGE.bytes / 1e6) } });
const ensureModel = () => modelFile.ensure();
/** Can the large one be asked right now? If it could be but is not downloaded yet, the download starts. */
function largeUsable() {
  if (!largeAllowed() || !installed()) return false;
  if (largeFile.ready()) return true;
  largeFile.ensure().catch(() => {});
  return false;
}
/** Can it be asked right now? If it could be but is not downloaded yet, the download starts. */
function usable(model = 'base') {
  if (model === 'large') return largeUsable();
  if (!allowed() || !installed()) return false;
  if (modelFile.ready()) return true;
  ensureModel().catch(() => {});
  return false;
}

const thread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageVitWorker.js'), workerData: () => ({ modelPath: modelFile.file() }), memoryMb: 256,
  error: (msg) => Object.assign(new Error(`ViT: ${msg}`), { code: 'ELOCAL' })
});
const largeThread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageVitWorker.js'), workerData: () => ({ modelPath: largeFile.file(), kind: 'large' }), memoryMb: 256,
  idleMs: 15 * 60_000, error: (msg) => Object.assign(new Error(`Freepik NSFW: ${msg}`), { code: 'ELOCAL' })
});
let look = (view, model = 'base') => (model === 'large' ? largeThread : thread).run({ rgb: view.rgb.buffer }, [view.rgb.buffer]);

/** The share of «nsfw» (0…1) for one view: { w, h, rgb } from imageMod's views(buf, sideOf(model)). */
const nsfwOf = (view, model = 'base') => look(view, model);
/** The side of a view the model reads. */
const sideOf = (model = 'base') => (model === 'large' ? LARGE_SIDE : SIDE);

/** Which second opinion a server gets now: 'large' (chosen, the owner has Support Pack, it can work) or 'base'. */
async function modelFor(guild, cfg) {
  if (cfg?.nsfwModel !== 'large' || !largeAllowed()) return 'base';
  if (!(await require('./supportPack').ownerHasSp(guild?.ownerId))) return 'base';
  return largeUsable() ? 'large' : 'base';
}

module.exports = {
  nsfwOf, usable, largeUsable, status, ensureModel, modelFor, sideOf, MODEL, LARGE, MODELS, SIDE, LARGE_SIDE, AGREE,
  _test: { largeFile, stop: () => { thread.stop(); largeThread.stop(); }, setLook: (fn) => { const old = look; look = fn; return old; } }
};
