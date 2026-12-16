// The QR reader of «Картинки (ИИ)» (imageQr.js), in its own thread (bot/utils/modelThread.js): jsQR is pure JS and takes
// ~0.1 s on a picture without a code — too long for the bot's own thread.
// In: { id, views: [{ w, h, data: ArrayBuffer (RGBA) }] } — read in order until a code is found. Out: { id, result: [text] }.
const { parentPort, isMainThread } = require('worker_threads');

if (!isMainThread && parentPort) parentPort.on('message', ({ id, views }) => {
  try {
    const jsQR = require('jsqr');
    const out = [];
    for (const v of views || []) {
      const code = jsQR(new Uint8ClampedArray(v.data), v.w, v.h, { inversionAttempts: 'attemptBoth' });
      if (code?.data) { out.push(String(code.data).slice(0, 2000)); break; }
    }
    parentPort.postMessage({ id, result: out });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message || err) });
  }
});
