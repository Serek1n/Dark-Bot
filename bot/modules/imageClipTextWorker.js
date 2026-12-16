// The text half of CLIP (imageCustom.js), in its own thread (bot/utils/modelThread.js): a server's own picture categories
// are written as descriptions; this turns them into CLIP's numbers once, when they are saved.
// ONNX Runtime: native when installed, else WebAssembly (bot/utils/onnx.js). workerData: { modelPath, mergesPath }.
// In: { id, texts: [string] }. Out: { id, result: [[512 numbers, length 1]] } or { id, error }.
const fs = require('fs');
const zlib = require('zlib');
const { parentPort, isMainThread, workerData } = require('worker_threads');

let session = null; let tok = null;
const onnx = require('../utils/onnx');
async function load() {
  if (!tok) tok = require('../utils/clipBpe').create(zlib.gunzipSync(fs.readFileSync(workerData.mergesPath)).toString('utf8'));
  if (!session) session = await onnx.session(workerData.modelPath);
  return session;
}

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, texts }) => {
  try {
    const s = await load();
    const { ort } = onnx.runtime();
    const { CONTEXT, EOT } = require('../utils/clipBpe');
    const out = [];
    for (const text of texts) {
      const ids = tok.encode(text);
      const pad = ids.concat(new Array(CONTEXT - ids.length).fill(EOT));
      const feeds = { input_ids: new ort.Tensor('int64', BigInt64Array.from(pad, (v) => BigInt(v)), [1, CONTEXT]) };
      if (s.inputNames.includes('attention_mask')) feeds.attention_mask = new ort.Tensor('int64', BigInt64Array.from(pad, (_, i) => BigInt(i < ids.length ? 1 : 0)), [1, CONTEXT]);
      const r = await s.run(feeds);
      const e = Array.from((r.text_embeds || r[s.outputNames[0]]).data).slice(0, 512);
      const n = Math.hypot(...e) || 1;
      out.push(e.map((v) => v / n));
    }
    parentPort.postMessage({ id, result: out });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
