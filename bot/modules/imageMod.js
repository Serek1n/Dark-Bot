// «Автомодерация» → «Картинки (ИИ)»: pictures in messages are looked at by AI models that run on the bot's own server —
// free, no keys, the picture never leaves the server — and a bad one is removed the way the other automod rules remove a
// message (its punishment, its exceptions). Two models, each in its own thread (bot/utils/modelThread.js):
// - NSFWJS (MobileNetV2, bundled with the package, imageModWorker.js): 18+ and «revealing». ~0.01 s a look on ONNX Runtime
//   (the same network converted, bot/assets/models), TensorFlow.js when that does not load.
//   What it flags is confirmed by a ViT (imageVit.js) — asked only where the answer can change the verdict.
// - CLIP (ViT-B/32, imageClip.js, downloaded on first use): nazi symbols, gore and self-harm — it compares the picture
//   with descriptions of these and of ordinary pictures. ~0.02 s a look natively (bot/utils/onnx.js), ~600 MB.
//   Started only for those categories.
// - Tesseract (imageText.js): the text on a picture, read while the models look.
// Both stop after 30 minutes without pictures. A big picture is also looked at in four parts (a small thing on a big
// screenshot), a long one by CLIP also whole and in squares along it (bot/utils/imageRegions.js); GIFs and videos frame
// by frame (imageFrames.js). Each category gets a score 0…1; the server's sensitivity decides from which score a picture counts.
// Pictures come from Discord's own CDN only (attachments, and with «links» the previews Discord made of links).
// Load: one check at a time, a queue of IMAGE_MOD_QUEUE, IMAGE_MOD_PER_HOUR pictures per server an hour, 4 pictures per
// message; the same picture (by its bytes) is checked once and remembered for a day.
const crypto = require('crypto');
const path = require('path');
const axios = require('axios');
const { put } = require('../utils/bounded');
const mc = require('../utils/moduleConfig');
const logger = require('../utils/logger');

const MAX_BYTES = 10 * 1024 * 1024; // a bigger picture is not downloaded (Discord's own previews are smaller anyway)
// a message: all its files (Discord allows 10), its stickers, its emoji from other servers, the previews of its links;
// each picture (and each frame of a moving one, imageFrames.js) counts in the server's pictures an hour
const PER_MESSAGE = 16;
const EMOJI_PER_MESSAGE = 4;
const QR_PER_MESSAGE = 4; // pictures (or frames) of one message looked at for QR codes (imageQr.js)
const TEXT_PER_MESSAGE = 3; // pictures (or frames) of one message whose text is read: reading is the slowest part
const SMALL_SIDE = 1600; // a bigger photo is asked from Discord's media proxy at this size: less to download and to decode
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(?:$|\?)/i;
const CACHE_MS = 24 * 3600_000;
const measurements = require('../utils/aiMetrics');
const revision = require('../utils/moderationRevision');
const CACHE_MAX = 2000;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)(?:$|\?)/i;
const DISCORD_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net', 'images-ext-1.discordapp.net', 'images-ext-2.discordapp.net']);

// The categories a server can switch on, the model's names for them, and the words a member sees.
const VIOLENCE_STEPS = { soft: 0.85, normal: 0.7, strict: 0.55 }; // blood pictures: 95 % from 0.7; 500 photos: none
const SELFHARM_STEPS = { soft: 0.8, normal: 0.6, strict: 0.45 }; // 500 photos: none from 0.5
const CATEGORIES = {
  sexual: { model: 'nsfw', scores: ['sexual'], reason: 'картинка 18+' },
  suggestive: { model: 'nsfw', scores: ['suggestive', 'sexual'], reason: 'откровенная картинка' },
  // CLIP (imageClip.js) has its own steps: the share of the category's descriptions among all of them
  // (a real symbol ~0.98, ordinary pictures rarely pass 0.3 — measured on photos, screenshots and memes)
  violence: { model: 'clip', scores: ['violence'], reason: 'картинка с жестокостью или кровью', thresholds: VIOLENCE_STEPS },
  selfHarm: { model: 'clip', scores: ['selfHarm'], reason: 'картинка о самоповреждении', thresholds: SELFHARM_STEPS },
  extremism: { model: 'clip', scores: ['extremism'], reason: 'нацистская символика', thresholds: { soft: 0.9, normal: 0.8, strict: 0.6 } }
};
const NSFW_KEYS = Object.keys(CATEGORIES).filter((k) => CATEGORIES[k].model === 'nsfw');
const CLIP_KEYS = Object.keys(CATEGORIES).filter((k) => CATEGORIES[k].model === 'clip');
// From which score a picture counts, by the server's sensitivity
const THRESHOLDS = { soft: 0.85, normal: 0.6, strict: 0.35 };

const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : def; };
const limits = () => ({
  queue: num(process.env.IMAGE_MOD_QUEUE, 50, 1, 1000),
  perHour: num(process.env.IMAGE_MOD_PER_HOUR, 300, 1, 100000),
  videoBytes: num(process.env.IMAGE_MOD_VIDEO_MB, 50, 1, 500) * 1024 * 1024 // a longer video is not downloaded
});
let localInstalled = null;
function localAvailable() {
  if (localInstalled === null) {
    try { require.resolve('nsfwjs'); require.resolve('@tensorflow/tfjs'); require.resolve('@tensorflow/tfjs-backend-wasm'); localInstalled = true; } catch { localInstalled = false; }
  }
  return localInstalled;
}

// ---- the state the panel shows: are the models there, did the last check work ----
const state = { checked: 0, flagged: 0, banned: 0, lastOk: null, lastError: null, lastErrorAt: null, dropped: 0, overQuota: 0 };
function status() {
  let clip = null; let vit = null; let ocr = null;
  try { clip = require('./imageClip').status(); } catch { /* not installed */ }
  try { ocr = require('./imageText').status(); } catch { /* not installed */ }
  try { vit = require('./imageVit').status(); } catch { /* not installed */ }
  let native = false;
  try { native = require('../utils/onnx').nativeInstalled(); } catch { /* not installed */ }
  let qr = null;
  try { qr = require('./imageQr').status(); } catch { /* not installed */ }
  return { clip, vit, ocr, qr, native, nsfwBackend, configured: localAvailable(), model: 'NSFWJS MobileNetV2 + ViT NSFW + CLIP ViT-B/32', ...state };
}
function noteError(msg) {
  const first = state.lastError !== msg || Date.now() - (state.lastErrorAt || 0) > 10 * 60_000; // one log line per error per 10 min
  state.lastError = msg; state.lastErrorAt = Date.now();
  if (first) logger.warn(`Image moderation: ${msg}`);
}
/** The words an admin understands for an error of a model. */
function explain(err) {
  return `встроенная нейросеть: ${err?.message || 'ошибка'}`;
}

// ---- the queue: one check at a time (each model works in one thread) ----
let running = 0;
const waiting = new (require('../utils/fairQueue'))();
function slot(guildId, slow) {
  const { queue } = limits();
  if (running < 1) { running++; return Promise.resolve(true); }
  if (waiting.length >= queue) { state.dropped++; return Promise.resolve(false); }
  return new Promise((resolve) => waiting.push(guildId, slow, resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next(true); else running = Math.max(0, running - 1);
}

// ---- per server: pictures an hour ----
const hourly = new Map(); // guildId -> { start, n }
function takeQuota(guildId, now = Date.now()) {
  const h = hourly.get(guildId);
  if (!h || now - h.start >= 3600_000) { put(hourly, guildId, { start: now, n: 1 }, 5000); return true; }
  if (h.n >= limits().perHour) return false;
  h.n++;
  return true;
}

// ---- pictures let through unchecked: the moderators are told (once an hour a server), not left to guess ----
const told = new Map(); // guildId -> when
function overloaded(guildId, why, now = Date.now()) {
  measurements.increment('ai_image_skipped_total');
  if (why === 'quota') state.overQuota++; // a full queue is counted where it happens (slot)
  if (!guildId || now - (told.get(guildId) || 0) < 3600_000) return false;
  put(told, guildId, now, 5000);
  const text = why === 'quota'
    ? `За этот час сервер прислал больше ${limits().perHour} картинок: остальные до конца часа проходят без проверки ИИ. Запрещённые модераторами картинки по-прежнему удаляются.`
    : 'Бот сейчас проверяет слишком много картинок сразу: часть прошла без проверки ИИ. Если это повторяется, возможен рейд картинками — включите «Анти-рейд» или ограничьте вложения.';
  try {
    const e = require('../utils/embeds').baseEmbed(0xf59e0b).setTitle('Картинки (ИИ): часть не проверена').setDescription(text);
    require('./serverLog').sendLog(guildId, 'server', e).catch(() => {});
  } catch { /* no log on this server: the count stays in status() */ }
  return true;
}

// ---- the same picture is checked once ----
const mediaWork = new Map();
const inferenceWork = new Map();
const cache = new Map(); // sha1 -> { at, scores }
function cached(hash) {
  const c = cache.get(hash);
  if (!c) return null;
  if (Date.now() - c.at > CACHE_MS) { cache.delete(hash); return null; }
  return c.scores;
}
function remember(hash, scores) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(hash, { at: Date.now(), scores });
}

/** A picture's address at SMALL_SIDE on Discord's media proxy (a still JPEG or PNG bigger than that), or null. Pure. */
function smallerUrl(a, url) {
  const W = Number(a?.width) || 0; const H = Number(a?.height) || 0;
  if (Math.max(W, H) <= SMALL_SIDE || !/^image\/(jpeg|png)$/.test(a?.contentType || '')) return null;
  try {
    const u = new URL(url);
    if (u.hostname !== 'media.discordapp.net') return null;
    const k = SMALL_SIDE / Math.max(W, H);
    u.searchParams.set('width', String(Math.max(1, Math.round(W * k)))); u.searchParams.set('height', String(Math.max(1, Math.round(H * k))));
    return u.toString();
  } catch { return null; }
}

/**
 * The pictures of a message worth checking: [{ url, size, full?, video?, preview?, emoji? }] (Discord's CDN only):
 * stickers, files, with `emoji` the custom emoji of other servers in its text, with `videos` its video files (and with
 * `embeds` the short videos of GIF links — Tenor, Giphy), with `embeds` the previews of its links. `full`: the original
 * when `url` is a smaller copy (asked if the smaller one fails).
 */
function picturesOf(message, { attachments = true, embeds = false, videos = false, emoji = false } = {}) {
  const out = [];
  const okHost = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && DISCORD_HOSTS.has(x.hostname); } catch { return false; } };
  if (attachments) {
    // a server's own stickers can be anything; Lottie ones are drawings in JSON, not pictures
    for (const st of message.stickers?.values?.() || []) {
      if (st.format === 3) continue;
      const url = st.url || `https://media.discordapp.net/stickers/${st.id}.png`;
      if (okHost(url)) out.push({ url, size: 0 });
    }
    for (const [id, a] of message.attachments?.entries?.() || []) {
      const isVideo = /^video\//.test(a.contentType || '') || VIDEO_EXT.test(a.name || '');
      if (isVideo) {
        if (!videos || (a.size && a.size > limits().videoBytes)) continue;
        const url = a.url || a.proxyURL;
        if (okHost(url)) out.push({ url, size: a.size || 0, video: true });
        continue;
      }
      const isImage = /^image\//.test(a.contentType || '') || IMAGE_EXT.test(a.name || '');
      if (!isImage || (a.size && a.size > MAX_BYTES)) continue;
      const url = a.proxyURL || a.url;
      if (!okHost(url)) continue;
      const small = smallerUrl(a, url);
      out.push(small ? { url: small, size: a.size || 0, full: url, attachmentId: id } : { url, size: a.size || 0, attachmentId: id });
    }
  }
  if (emoji) {
    // the server's own emoji were added by its moderators; the others (Nitro) can be anything
    const own = message.guild?.emojis?.cache;
    let n = 0;
    for (const m of String(message.content || '').matchAll(/<(a?):\w{2,32}:(\d{17,20})>/g)) {
      if (n >= EMOJI_PER_MESSAGE) break;
      if (own?.has?.(m[2])) continue;
      out.push({ url: `https://cdn.discordapp.com/emojis/${m[2]}.${m[1] ? 'gif' : 'png'}?size=128`, size: 0, emoji: true });
      n++;
    }
  }
  if (embeds) {
    for (const e of message.embeds || []) {
      for (const img of [e.image, e.thumbnail]) {
        const url = img?.proxyURL || img?.proxy_url;
        if (url && okHost(url)) out.push({ url, size: 0, preview: true });
      }
      // a GIF link (Tenor, Giphy) is a short video: its preview above is only the first frame
      const vid = e.video?.proxyURL || e.video?.proxy_url;
      if (videos && vid && okHost(vid)) out.push({ url: vid, size: 0, preview: true, video: true });
    }
  }
  const seen = new Set();
  return out.filter((p) => (seen.has(p.url) ? false : seen.add(p.url))).slice(0, PER_MESSAGE);
}

async function download(url, max = MAX_BYTES) {
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15_000, maxContentLength: max, maxRedirects: 0, validateStatus: (s) => s === 200 });
  return Buffer.from(res.data);
}
/** A picture of picturesOf: the smaller copy, or the original if Discord did not give the smaller one. */
function fetchPicture(p) {
  const max = p.video ? limits().videoBytes : MAX_BYTES;
  const key = JSON.stringify([p.url, p.full, max]);
  let task = mediaWork.get(key);
  if (task) { measurements.increment('ai_image_download_reused_total'); return task; }
  const started = Date.now();
  task = download(p.url, max).catch((err) => {
    if (!p.full) throw err;
    return download(p.full, max);
  }).finally(() => {
    mediaWork.delete(key);
    measurements.time('ai_image_download', Date.now() - started);
  });
  mediaWork.set(key, task);
  return task;
}

/**
 * What the built-in model looks at (bot/utils/imageRegions.js): the whole picture; when it is big, its four corners
 * (60 % of each side) — each as RGB bytes of
 * side × side (stretched, as the model was trained), with `at` saying where it is. [] : not a picture.
 */
async function views(buf, side = 224) {
  let img;
  try { img = await require('../utils/decoded').decode(buf); } catch { return []; }
  const W = img.width; const H = img.height;
  if (!W || !H) return [];
  return require('../utils/imageRegions').regionsOf(W, H, 'nsfw').map((g) => ({ ...rgbOf(img, g.r, side), at: g.at }));
}
function rgbOf(img, [sx, sy, sw, sh], side) {
  const { createCanvas } = require('@napi-rs/canvas');
  const canvas = createCanvas(side, side);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, side, side);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, side, side);
  const rgba = ctx.getImageData(0, 0, side, side).data;
  const rgb = new Uint8Array(side * side * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; }
  return { w: side, h: side, rgb };
}

// ---- the built-in model's thread: started with the first picture, stopped after 30 minutes without pictures ----
const localError = (msg) => Object.assign(new Error(msg), { code: 'ELOCAL' });
const nsfwThread = require('../utils/modelThread').create({ file: path.join(__dirname, 'imageModWorker.js'), error: localError });
const stopWorker = () => nsfwThread.stop();
let nsfwBackend = null;
let localClassifier = async (job) => {
  const { scores, backend } = await nsfwThread.run({ w: job.w, h: job.h, rgb: job.rgb.buffer }, [job.rgb.buffer]);
  nsfwBackend = backend;
  return scores;
};
/** The built-in model's classes turned into the scores the verdict reads. Pure. */
function localScores(probs) {
  const p = (k) => Number(probs?.[k]) || 0;
  return { sexual: Math.min(1, p('Porn') + p('Hentai')), suggestive: Math.min(1, p('Porn') + p('Hentai') + p('Sexy')) };
}

/**
 * NSFWJS on every view of a picture, the highest score of each category — but a view it flags counts only when the ViT
 * (imageVit.js) agrees on the same view: NSFWJS alone takes many ordinary photos for 18+. Without the ViT (not downloaded
 * yet, IMAGE_MOD_VIT=off) only the whole picture counts: the parts are where NSFWJS errs most.
 */
// The work depends on the server's question (the idea of query-dependent memory, Memorilla): the slow ViT is asked only
// about a view whose score could break this server's rule at its sensitivity, and once one view is confirmed the verdict
// is certain — the rest are not looked at. The verdicts stay the same (measured on 183 pictures).
const FLAG_FROM = Math.min(...Object.values(THRESHOLDS));
async function localScoresOf(list, buf, { min = FLAG_FROM, keys = NSFW_KEYS, vitModel = 'base' } = {}, vit = require('./imageVit')) {
  const out = { sexual: 0, suggestive: 0 };
  const second = vit.usable(vitModel);
  let big = null; // the same views at the ViT's size, made only when needed
  for (let i = 0; i < list.length; i++) {
    const s = localScores(await localClassifier(list[i]));
    const top = Math.max(0, ...keys.map((k) => s[k] || 0));
    if (top < min) continue; // cannot break this server's rule: not worth a second opinion
    if (!second) { if (i > 0) continue; } else {
      big = big || await views(buf, vit.sideOf ? vit.sideOf(vitModel) : vit.SIDE);
      if (!big[i] || await vit.nsfwOf(big[i], vitModel) < vit.AGREE) continue;
    }
    for (const k of Object.keys(out)) out[k] = Math.max(out[k], s[k]);
    out.at = { sexual: list[i].at, suggestive: list[i].at }; // which view: the moderator sees where
    break; // a confirmed view: the picture breaks the rule
  }
  return out;
}

/**
 * From which score a category counts on a server: its sensitivity's step, moved by the moderators' answers
 * (cfg.calib — imageLearn.js offsets, at most −0.05…+0.1). Pure.
 */
function thresholdFor(cfg, key) {
  const steps = CATEGORIES[key]?.thresholds || THRESHOLDS;
  const base = steps[cfg?.level] || steps.normal;
  const off = Number(cfg?.calib?.[key]) || 0;
  return Math.min(0.99, Math.max(0.05, Math.round((base + off) * 1000) / 1000));
}

/** Which switched-on category the scores break: { key, reason, score, min } or null. Pure. */
function verdict(cfg, scores, { nsfwChannel = false } = {}) {
  let worst = null;
  for (const [key, c] of Object.entries(CATEGORIES)) {
    if (!cfg[key]) continue;
    const min = thresholdFor(cfg, key);
    if ((key === 'sexual' || key === 'suggestive') && nsfwChannel && cfg.allowNsfwChannels) continue;
    if (key === 'suggestive' && worst?.key === 'sexual') continue; // 18+ is the more exact reason
    const score = Math.max(0, ...c.scores.map((n) => Number(scores?.[n]) || 0));
    if (score >= min && (!worst || score > worst.score)) worst = { key, reason: c.reason, score, min, at: scores?.at?.[key] || 0 };
  }
  return worst;
}

/** Scores of one picture: from the cache, or by the models. null: skipped (a limit, not a picture). */
async function scoresOf(buf, guildId, { slow = false, main = true, clip = false, level = 'normal', keys = NSFW_KEYS, min: given = null, vitModel = 'base', clipModel = 'base', quotaTaken = false } = {}) {
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  const min = given ?? (THRESHOLDS[level] || THRESHOLDS.normal); // given: the lowest threshold of the 18+ categories on the server
  const key = `${main ? `${require('./imageVit').usable(vitModel) ? `nv${vitModel === 'large' ? 'L' : ''}` : 'n'}${min}${keys.join('')}` : '-'}:${clip ? `c${clipModel === 'large' ? 'L' : ''}` : '-'}:${hash}`;
  const hit = cached(key);
  if (hit) return hit;
  const pending = inferenceWork.get(key);
  if (pending) { measurements.increment('ai_image_reused_total'); return pending; }
  if (!quotaTaken && !takeQuota(guildId)) { overloaded(guildId, 'quota'); return null; }
  const task = check();
  inferenceWork.set(key, task);
  try { return await task; } finally { inferenceWork.delete(key); }

  async function check() {
    const queuedAt = Date.now();
    if (!(await slot(guildId, slow))) { overloaded(guildId, 'queue'); return null; }
    const started = Date.now();
    measurements.time('ai_image_queue', started - queuedAt);
    try {
      const input = main ? await views(buf) : true;
      if (!input || input.length === 0) return null;
      const [nsfw, x] = await Promise.all([main ? localScoresOf(input, buf, { min, keys, vitModel }) : {}, clip ? require('./imageClip').score(buf, clipModel) : {}]);
      const scores = { ...nsfw, ...(x || {}), at: { ...nsfw.at, ...x?.at } };
      state.checked++; state.lastOk = Date.now(); state.lastError = null;
      if (x !== null) remember(key, scores);
      return scores;
    } finally {
      measurements.time('ai_image_inference', Date.now() - started);
      release();
    }
  }
}

/** Can CLIP (nazi symbols, gore, self-harm) run on this bot at all? */
function clipUsable() {
  try { const s = require('./imageClip').status(); return s.allowed && s.installed; } catch { return false; }
}

/** Does this config need CLIP / the ViT (so their models should be downloaded)? */
const usesClip = (cfg) => Boolean(cfg?.enabled) && (CLIP_KEYS.some((k) => cfg[k]) || Boolean(cfg.custom));
const usesVit = (cfg) => Boolean(cfg?.enabled) && NSFW_KEYS.some((k) => cfg[k]);

/** Can the text of pictures be read on this bot (tesseract.js installed, not forbidden)? */
function ocrUsable() {
  try { return require('./imageText').usable(); } catch { return false; }
}
/** Can QR codes be read on this bot (jsqr installed, not forbidden)? */
function qrUsable() {
  try { return require('./imageQr').usable(); } catch { return false; }
}
/** Is any of the text rules the picture's text would go through on? */
const textRulesOn = (s) => Boolean(s.automodProfanity || s.automodExtremist || s.automodPolitics || (s.automodBannedWords && s.automodBannedWords !== '[]'));

// the text read from a picture, by its bytes, for a day (the read is the slowest part)
const textCache = new Map();
async function pictureText(buf) {
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  const c = textCache.get(hash);
  if (c && Date.now() - c.at < CACHE_MS) return c.text;
  const text = await require('./imageText').textOf(buf);
  if (textCache.size >= CACHE_MAX) textCache.delete(textCache.keys().next().value);
  textCache.set(hash, { at: Date.now(), text });
  return text;
}

/** Is the check on for this server (and can it work at all)? */
function activeFor(settings) {
  if (!settings?.automodEnabled) return null;
  return activeConfig(settings, mc.read(settings, 'images'));
}

function activeConfig(settings, cfg, external = false) {
  if (!cfg.enabled) return null;
  const main = localAvailable() && NSFW_KEYS.some((k) => cfg[k]);
  const clip = CLIP_KEYS.some((k) => cfg[k]) && clipUsable();
  const text = Boolean(cfg.text) && textRulesOn(settings) && ocrUsable();
  const qr = Boolean(cfg.qr) && qrUsable();
  const custom = Boolean(cfg.custom) && clipUsable(); // the server's own categories (imageCustom.js)
  return main || clip || text || qr || custom || external ? { ...cfg, _main: main, _clip: clip, _text: text, _qr: qr, _custom: custom } : null;
}

/** Does the server ban pictures by hand («Ban picture»)? Needs automod on, as the removal goes through it. */
async function bansFor(settings, guildId) {
  if (!settings?.automodEnabled || !guildId) return false;
  try { return await require('./imageBans').any(guildId); } catch { return false; }
}

/** Does the server allow pictures by hand («Allow picture»)? */
async function allowsFor(guildId) {
  try { return await require('./imageBans').any(guildId, 'allow'); } catch { return false; }
}

/**
 * Checks the pictures of a message: first against the pictures moderators banned, then by the AI. A bad one removes the
 * message through automod (its punishment for «images», the exceptions of automod and of the rule). Never throws.
 * Returns the verdict or null.
 */
const mediaQueue = new (require('../utils/fairQueue'))();
let activeMedia = 0;
const MAX_ACTIVE_MEDIA = 6;
const recentPreviews = new Map();

function previewUrls(message) {
  return picturesOf(message, { attachments: false, embeds: true, videos: true }).map((p) => p.url);
}

function rememberPreviews(message, urls) {
  if (message.id) put(recentPreviews, message.id, urls, 5000);
}

async function scan(message, settings, options = {}) {
  const guildId = message?.guild?.id;
  if (!guildId || message.author?.bot || !settings?.automodEnabled) return null;
  if (options.attachments !== false) rememberPreviews(message, previewUrls(message));
  const captured = revision.capture(message, true);
  const queuedAt = Date.now();
  if (activeMedia >= MAX_ACTIVE_MEDIA) {
    if (mediaQueue.length >= limits().queue) { state.dropped++; overloaded(guildId, 'queue'); return null; }
    await new Promise((resolve) => mediaQueue.push(guildId, false, resolve));
  } else activeMedia++;
  try {
    measurements.time('ai_image_admission_queue', Date.now() - queuedAt);
    if (!revision.matches(message, captured)) { measurements.increment('ai_image_stale_total'); return null; }
    return await scanMedia(message, settings, options, captured);
  } finally {
    const next = mediaQueue.shift();
    if (next) next(); else activeMedia--;
  }
}

async function scanMedia(message, settings, { attachments = true, embeds = null, onlyUrls = null } = {}, captured) {
  try {
    if (!message?.guild || message.author?.bot || !settings?.automodEnabled) return null;
    const automod = require('./automod');
    const learn = require('./imageLearn');
    const imageSettings = mc.read(settings, 'images');
    // the AI learning channel: members teach the AI there — no warnings, no punishments, the AI's opinion as a question
    if (learn.inLearnChannel(imageSettings, message)) {
      const local = activeConfig(settings, imageSettings);
      return attachments && local && local.learn !== false ? learnScan(message, local, learn, captured) : null;
    }
    if (automod.isExempt(settings, message)) return null;
    if (automod.skipsRule(automod.rulesOf(settings).images, message)) return null;
    const external = require('./imageModerationProvider');
    const guildId = message.guild.id;
    const [canUseExternal, bans] = await Promise.all([
      attachments && message.attachments?.size && imageSettings.enabled
        ? external.enabledIn(guildId, message.channelId).catch(() => false)
        : false,
      bansFor(settings, guildId)
    ]);
    const cfg = activeConfig(settings, imageSettings, canUseExternal);
    if (!cfg && !bans) return null;
    // banned pictures are also looked for in link previews: memes travel as links (Tenor, Imgur) as often as files
    const pics = picturesOf(message, { attachments, embeds: embeds ?? (bans || Boolean(cfg?.links)), videos: Boolean(cfg), emoji: Boolean(cfg) && attachments })
      .filter((picture) => !onlyUrls || onlyUrls.has(picture.url));
    if (!pics.length) return null;
    const nsfwChannel = Boolean(message.channel?.nsfw || message.channel?.parent?.nsfw);
    const externalKeys = canUseExternal ? Object.keys(CATEGORIES).filter((key) => cfg[key] &&
      !(NSFW_KEYS.includes(key) && nsfwChannel && cfg.allowNsfwChannels)) : [];
    if (cfg) cfg.calib = await learn.offsets(message.guild.id).catch(() => ({})); // the moderators' answers move the thresholds
    if (cfg?._main) cfg._vit = await require('./imageVit').modelFor(message.guild, cfg).catch(() => 'base'); // the extended 18+ model with Support Pack
    if (cfg?._clip) cfg._clipM = await require('./imageClip').modelFor(message.guild, cfg).catch(() => 'base'); // and the extended CLIP
    // «Память примеров»: pictures the moderators marked, as CLIP's numbers — asked only when there are any and CLIP is ready
    const memory = cfg?.memory && cfg._clip ? await learn.examples(message.guild.id).catch(() => []) : [];
    const allowed = cfg ? await allowsFor(message.guild.id) : false;
    let obsolete = false;
    async function moderate(reason, key) {
      const current = await revision.current(message, captured, 'ai_image');
      if (!current || automod.isExempt(settings, current) || automod.skipsRule(automod.rulesOf(settings)[key], current)) {
        obsolete = true;
        return null;
      }
      const result = await automod.handleViolation(settings, current, reason, key);
      return { message: current, removed: result?.deleted === true };
    }
    let read = 0; // pictures whose text was read: the slowest part, so at most TEXT_PER_MESSAGE of them
    let qrRead = 0; // pictures looked at for QR codes, at most QR_PER_MESSAGE
    /** One picture or one frame of a moving one, by the AI: the verdict (the message is already removed) or null. */
    const byAi = async (buf, where, slow = false, attachmentId = null) => {
      const embOf = () => require('./imageClip').embeddingOf(buf).catch(() => null);
      let emb = memory.length ? await embOf() : null;
      const like = learn.nearest(memory, emb);
      if (like?.kind === 'ok') { learn.hitExample(like.id); return null; } // the moderators said such a picture is fine
      if (like?.kind === 'bad') {
        state.flagged++;
        learn.hitExample(like.id);
        const why = CATEGORIES[like.category]?.reason || 'запрещённая картинка';
        if (!await moderate(`${why} (похожа на отмеченную модераторами${where ? `, ${where}` : ''})`, 'images')) return null;
        return { key: like.category, reason: why, score: like.sim, memory: true, id: like.id };
      }
      // the text is read in its own thread while the models look (it is the slowest part): the wait is the longer of the two
      const reading = cfg._text && read < TEXT_PER_MESSAGE ? (read++, pictureText(buf).catch((err) => { noteError(explain(err)); return ''; })) : null;
      // QR codes, read in their own thread at the same time: what they hold goes through the link rules (imageQr.js)
      const qrs = cfg._qr && qrRead < QR_PER_MESSAGE ? (qrRead++, require('./imageQr').read(buf).catch((err) => { noteError(explain(err)); return []; })) : null;
      const quotaTaken = Boolean(attachmentId && externalKeys.length && takeQuota(message.guild.id));
      const remoteScores = quotaTaken
        ? await external.classify(message.guild.id, message.channelId, buf, externalKeys)
        : null;
      if (remoteScores) {
        state.checked++;
        state.lastOk = Date.now();
        state.lastError = null;
        const v = verdict(cfg, remoteScores, { nsfwChannel });
        if (v) {
          const current = await moderate(`${v.reason} (внешний ИИ)`, 'images');
          if (!current) return null;
          state.flagged++;
          if (cfg.memory && cfg._clip && cfg.learn !== false && !emb) emb = await embOf();
          await learn.record({ ...current, settings, cfg, v, threshold: v.min, buf, emb });
          return { ...v, external: true };
        }
      } else if (cfg._main || cfg._clip) {
        let scores = null;
        const nsfwOn = NSFW_KEYS.filter((k) => cfg[k] && !(nsfwChannel && cfg.allowNsfwChannels));
        const nsfwMin = nsfwOn.length ? Math.min(...nsfwOn.map((k) => thresholdFor(cfg, k))) : undefined;
        try { scores = await scoresOf(buf, message.guild.id, { slow, main: cfg._main && nsfwOn.length > 0, clip: cfg._clip, level: cfg.level, keys: nsfwOn, min: nsfwMin, vitModel: cfg._vit, clipModel: cfg._clipM, quotaTaken }); } catch (err) {
          noteError(explain(err)); // a picture that could not be checked is let through
        }
        const v = scores && verdict(cfg, scores, { nsfwChannel });
        if (v) {
          state.flagged++;
          const place = [require('../utils/imageRegions').placeName(v.at), where].filter(Boolean).join(', ');
          const current = await moderate(`${v.reason} (ИИ, ${Math.round(v.score * 100)}%${place ? `, ${place}` : ''})`, 'images');
          if (!current) return null;
          if (cfg.memory && cfg._clip && cfg.learn !== false && !emb) emb = await embOf(); // CLIP's run of the check, remembered (imageClip.js); kept only if a moderator says «Запомнить»
          await learn.record({ ...current, settings, cfg, v, threshold: v.min, buf, emb, place }); // «Верно» / «Ошибка» for the moderators
          return v;
        }
      } else if (attachmentId && externalKeys.length && !quotaTaken) overloaded(message.guild.id, 'quota');
      if (cfg._custom) {
        const c = await require('./imageCustom').check(buf, message.guild.id, cfg.level).catch((err) => { noteError(explain(err)); return null; });
        if (c) {
          state.flagged++;
          if (!await moderate(`${c.reason} (ИИ, ${Math.round(c.score * 100)}%${where ? `, ${where}` : ''})`, 'images')) return null;
          return c;
        }
      }
      let scannedQr = '';
      if (qrs) {
        const qrText = (await qrs).join('\n');
        scannedQr = qrText;
        const q = qrText && require('./imageQr').verdict(settings, message, qrText);
        if (q) {
          state.flagged++; state.qrFlagged = (state.qrFlagged || 0) + 1;
          if (!await moderate(`${q.reason}${where ? ` (${where})` : ''}`, q.key)) return null;
          return { key: q.key, reason: q.reason, score: 1, qr: true };
        }
      }
      if (reading) {
        const text = await reading;
        // the words on the picture go through the text rules, each with its own punishment and exceptions
        const t = automod.evaluateText(settings, message, text) || (/(?:confirm|verify|подтвердите).{0,50}(?:wallet|gift|кошел[её]к|подарок)/iu.test(text) && /https?:\/\//i.test(text) && { key: 'images', reason: 'Возможный фишинг' });
        if (t) {
          state.flagged++;
          if (!await moderate(`${t.reason} (текст на картинке${where ? `, ${where}` : ''})`, t.key)) return null;
          return { key: t.key, reason: t.reason, score: 1, text: true };
        }
      }
      if (!slow && (reading || scannedQr)) {
        const ocr = String(await reading || '').slice(0, 2000);
        if (ocr || scannedQr) await require('./scripts').onData('media', message, settings, { ocr, qr: scannedQr.slice(0, 2000) });
      }
      return null;
    };
    for (const p of pics) {
      const isPreview = Boolean(p.preview);
      let buf;
      try { buf = await fetchPicture(p); } catch { continue; }
      if ((bans || allowed) && !p.video) {
        const ib = require('./imageBans');
        const fp = await ib.fingerprints(buf);
        // the hashes first (cheap); then the keypoints — a cut-out, turned or screenshotted copy
        const b = bans ? (await ib.match(message.guild.id, fp)) || (await ib.matchKeypoints(message.guild.id, buf).catch(() => null)) : null;
        if (b) {
          state.banned++;
          ib.hit(b.id);
          if (!await moderate('запрещённая картинка', 'images')) return null;
          return { key: 'banned', reason: 'запрещённая картинка', score: 1, id: b.id };
        }
        // «Allow picture»: a moderator said this picture is fine — the AI does not look at its copies
        const a = allowed ? await ib.match(message.guild.id, fp, 'allow') : null;
        if (a) { ib.hit(a.id); continue; }
      }
      if (!cfg || (isPreview && !cfg.links)) continue; // the AI looks at link previews only with «links» on
      // a GIF, an animated PNG, a video: several frames over the whole clip, each a picture of its own
      const frameReader = require('./imageFrames');
      const frames = await frameReader.framesOf(buf);
      const moving = p.video || frames.length > 1;
      const attachmentId = externalKeys.length && p.attachmentId && !moving && frameReader.kindOf(buf) === 'still'
        ? p.attachmentId : null;
      for (const f of frames) {
        const where = [p.emoji ? 'эмодзи' : '', moving ? `кадр ${f.frame + 1}${f.t ? ` (${String(f.t).replace('.', ',')} с)` : ''}` : ''].filter(Boolean).join(', ');
        const v = await byAi(f.buf, where, moving, attachmentId);
        if (v || obsolete) return v;
      }
    }
    return null;
  } catch (err) {
    logger.warn(`Image moderation failed: ${err.message}`);
    return null;
  }
}

const LEARN_PICS = 4; // pictures of one message answered in the AI learning channel

/**
 * A message in the AI learning channel: each picture (files only) is scored as in an ordinary channel and answered with a
 * question (imageLearn.recordChannel), without a warning or a punishment. The picture stays for everyone to vote on; only
 * one the AI takes for 18+ is removed quietly, unless the channel is marked 18+. Banned and allowed pictures, the memory and the text on pictures are not looked at here.
 */
async function learnScan(message, cfg, learn, captured) {
  if (!cfg._main && !cfg._clip) return null;
  const pics = picturesOf(message, { attachments: true, embeds: false }).slice(0, LEARN_PICS);
  if (!pics.length) return null;
  const c = { ...cfg, allowNsfwChannels: false, calib: await learn.offsets(message.guild.id).catch(() => ({})) };
  if (c._main) c._vit = await require('./imageVit').modelFor(message.guild, c).catch(() => 'base');
  if (c._clip) c._clipM = await require('./imageClip').modelFor(message.guild, c).catch(() => 'base');
  const nsfwChannel = Boolean(message.channel?.nsfw || message.channel?.parent?.nsfw);
  const on = Object.keys(CATEGORIES).filter((k) => c[k] && (NSFW_KEYS.includes(k) ? c._main : c._clip));
  if (!on.length) return null;
  let removed = false; let first = null;
  for (const p of pics) {
    let buf;
    try { buf = await fetchPicture(p); } catch { continue; }
    const nsfwOn = NSFW_KEYS.filter((k) => on.includes(k));
    let scores = null;
    try {
      scores = await scoresOf(buf, message.guild.id, { main: nsfwOn.length > 0, clip: c._clip, level: c.level, keys: nsfwOn, min: nsfwOn.length ? Math.min(...nsfwOn.map((k) => thresholdFor(c, k))) : undefined, vitModel: c._vit, clipModel: c._clipM });
    } catch (err) { noteError(explain(err)); }
    if (!scores) continue;
    const v = verdict(c, scores);
    // let through: the category it came closest to (by its share of its own threshold)
    const near = v || on.map((key) => {
      const score = Math.max(0, ...CATEGORIES[key].scores.map((n) => Number(scores?.[n]) || 0));
      return { key, score, min: thresholdFor(c, key) };
    }).sort((a, b) => b.score / b.min - a.score / a.min)[0];
    const emb = c.memory && c._clip ? await require('./imageClip').embeddingOf(buf).catch(() => null) : null;
    // the picture stays for everyone to see and vote on; only 18+ outside an age-restricted channel is removed (Discord's rules)
    if (await require('./operations').observe(message.guild.id, 'images', near.key, message.author?.id)) continue;
    let removedForPicture = false;
    if (v?.key === 'sexual' && !nsfwChannel && !removed) {
      const current = await revision.current(message, captured, 'ai_image');
      if (!current) return first;
      removed = removedForPicture = await current.delete().then(() => true, () => false);
    }
    if (!removed && !revision.matches(message, captured)) return first;
    if (v) state.flagged++;
    await learn.recordChannel({ message, cfg: c, v: near, flagged: Boolean(v), removed, removedForPicture, buf, emb });
    first ||= v;
  }
  return first;
}

/** An edit: Discord added the previews of links — only those are checked (by the AI only with «links» on). */
async function onUpdate(oldMessage, message, settings) {
  if (!message?.guild || !settings?.automodEnabled) return null;
  const before = new Set(oldMessage && !oldMessage.partial ? previewUrls(oldMessage) : recentPreviews.get(message.id));
  const now = previewUrls(message);
  rememberPreviews(message, now);
  const fresh = new Set(now.filter((url) => !before.has(url)));
  if (!fresh.size) return null;
  const cfg = activeFor(settings);
  if (!cfg?.links && !(await bansFor(settings, message.guild.id))) return null;
  return scan(message, settings, { attachments: false, embeds: true, onlyUrls: fresh });
}

module.exports = { queueDepth: () => waiting.length + mediaQueue.length,
  scan, onUpdate, verdict, thresholdFor, picturesOf, download, status, activeFor, usesClip, usesVit, localScores, CATEGORIES, THRESHOLDS, CLIP_KEYS,
  _test: { cache, textCache, hourly, state, views, scoresOf, localScoresOf, takeQuota, stopWorker, overloaded, told, setLocalClassifier: (fn) => { const old = localClassifier; localClassifier = fn; return old; } }
};
