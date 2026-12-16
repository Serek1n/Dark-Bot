// «Картинки (ИИ)» → «QR-коды»: a QR code on a picture is read (jsQR, Apache-2.0, pure JS, no network) and what it holds
// goes through the server's link rules, as if the member had written it: invites to other servers, links off the
// whitelist, and the text rules (words, profanity, codes, politics). One kind is removed always, whatever the rules say:
// a QR of Discord's «log in with the phone» (discord.com/ra/…) — whoever scans it gives their account to the one who
// made the code; it is how accounts are stolen with «scan to get Nitro» pictures.
// ~0.05–0.15 s a picture (a copy of at most 1000 px on a side), in its own thread (imageQrWorker.js).
// IMAGE_MOD_QR=off forbids it.

const MAX_SIDE = 1000; // a bigger picture is read at this size first, then at half of it (a QR that fills a photo)
const allowed = () => String(process.env.IMAGE_MOD_QR || '').trim().toLowerCase() !== 'off';
let installedCache = null;
function installed() {
  if (installedCache === null) { try { require.resolve('jsqr'); installedCache = true; } catch { installedCache = false; } }
  return installedCache;
}
const usable = () => allowed() && installed();
const status = () => ({ allowed: allowed(), installed: installed() });
const thread = require('../utils/modelThread').create({
  file: require('path').join(__dirname, 'imageQrWorker.js'), memoryMb: 128, jobMs: 10_000, idleMs: 10 * 60_000,
  error: (msg) => Object.assign(new Error(`QR: ${msg}`), { code: 'ELOCAL' })
});

/** The texts of the QR codes on a picture (jsQR finds one per read: the whole picture, then smaller). [] : none. */
async function read(buf) {
  if (!usable()) return [];
  let img;
  try { img = await require('../utils/decoded').decode(buf); } catch { return []; }
  const W = img.width; const H = img.height;
  if (!W || !H || W < 21 || H < 21) return []; // a QR is at least 21 × 21 modules
  const { createCanvas } = require('@napi-rs/canvas');
  const big = Math.max(W, H);
  const sizes = big > MAX_SIDE ? [MAX_SIDE, MAX_SIDE / 2] : big > 400 ? [big, big / 2] : [big];
  const views = sizes.map((side) => {
    const k = side / big;
    const w = Math.max(1, Math.round(W * k)); const h = Math.max(1, Math.round(H * k));
    const c = createCanvas(w, h); const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); // a transparent picture: a dark QR on white, not on black
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const data = px.buffer.slice(px.byteOffset, px.byteOffset + px.byteLength);
    return { w, h, data };
  });
  return thread.run({ views }, views.map((v) => v.data));
}

// Discord's «log in with a QR code» link: https://discord.com/ra/<token> (and the old discordapp.com, the ptb/canary)
const LOGIN_QR = /(?:^|[/.])discord(?:app)?\.com\/ra\/[\w-]+/i;
const isLoginQr = (text) => LOGIN_QR.test(String(text || ''));

/**
 * What a QR's text breaks: { key, reason } (key: the automod rule whose punishment applies) or null. Uses the server's
 * own rules and their exceptions; the login QR counts as the «images» rule.
 */
function verdict(settings, message, text) {
  const automod = require('./automod');
  if (!text) return null;
  if (isLoginQr(text)) return { key: 'images', reason: 'QR-код входа в Discord (кража аккаунта)' };
  const rules = automod.rulesOf(settings);
  const one = (key) => automod.FILTERS.find((f) => f.key === key);
  for (const key of ['invites', 'links']) {
    const f = one(key);
    if (f && !automod.skipsRule(rules[key], message) && f.test(settings, text, message)) return { key, reason: `${f.reason} (в QR-коде)` };
  }
  const t = automod.evaluateText(settings, message, text);
  return t ? { key: t.key, reason: `${t.reason} (в QR-коде)` } : null;
}

module.exports = { read, verdict, isLoginQr, usable, status, MAX_SIDE, _test: { stop: () => thread.stop() } };
