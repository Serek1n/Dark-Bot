// The text models of «Оскорбления и угрозы (ИИ)» (textAi.js), each in its own thread (bot/utils/modelThread.js).
// ONNX Runtime: native when installed, else WebAssembly (bot/utils/onnx.js).
// workerData: { kind: 'base', modelPath, vocabPath } — rubert-tiny-toxicity, its labels insult and threat;
//             { kind: 'large', modelPath, tokenizerPath } — the multilingual XLM-R, one label: toxic.
// In: { id, texts: [string] }. Out: { id, result: [{ insult, threat } | { toxic }] } (each 0…1) or { id, error }.
const fs = require('fs');
const zlib = require('zlib');
const { parentPort, isMainThread, workerData } = require('worker_threads');

const MAX_TOKENS = 256;
let session = null; let tok = null;
const onnx = require('../utils/onnx');
const large = () => workerData?.kind === 'large';
async function load() {
  if (!tok) {
    if (large()) {
      // XLM-R reads SentencePiece (Unigram) pieces: the tokenizer of Hugging Face (Apache-2.0, no dependencies)
      const { Tokenizer } = require('@huggingface/tokenizers');
      const t = new Tokenizer(JSON.parse(fs.readFileSync(workerData.tokenizerPath, 'utf8')), {});
      tok = { encode: (text) => { const ids = t.encode(text).ids; return ids.length > MAX_TOKENS ? [...ids.slice(0, MAX_TOKENS - 1), ids[ids.length - 1]] : ids; } };
    } else {
      tok = require('../utils/wordpiece').create(zlib.gunzipSync(fs.readFileSync(workerData.vocabPath)).toString('utf8'));
    }
  }
  if (!session) session = await onnx.session(workerData.modelPath);
  return session;
}
const sigmoid = (v) => 1 / (1 + Math.exp(-v));
const softmax1 = (a, b) => { const m = Math.max(a, b); const ea = Math.exp(a - m); const eb = Math.exp(b - m); return eb / (ea + eb); };

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, texts }) => {
  try {
    const s = await load();
    const { ort } = onnx.runtime();
    const out = [];
    for (const text of texts) {
      const ids = tok.encode(text, MAX_TOKENS);
      const n = ids.length;
      const t = (a) => new ort.Tensor('int64', BigInt64Array.from(a, (v) => BigInt(v)), [1, n]);
      const feeds = {};
      for (const k of s.inputNames) feeds[k] = k === 'input_ids' ? t(ids) : k === 'attention_mask' ? t(ids.map(() => 1)) : t(ids.map(() => 0));
      const r = await s.run(feeds);
      const l = r[s.outputNames[0]].data;
      if (large()) { out.push({ toxic: softmax1(Number(l[0]), Number(l[1])) }); continue; } // labels: neutral, toxic
      // labels: non-toxic, insult, obscenity, threat, dangerous («dangerous» fires on ordinary words, obscenity is the
      // profanity rule's work — only insult and threat are used)
      out.push({ insult: sigmoid(Number(l[1])), threat: sigmoid(Number(l[3])) });
    }
    parentPort.postMessage({ id, result: out });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
