// «Автомодерация» → «Картинки (ИИ)»: pictures in messages are looked at by an AI moderation model, and a picture that is
// 18+, gore or self-harm is removed the way the other automod rules remove a message (its punishment, its exceptions).
//
// Two engines (IMAGE_MOD_ENGINE; by default «openai» when OPENAI_API_KEY is set, otherwise «local»):
// - local: a model built into the bot (NSFWJS, MobileNetV2) in its own thread (imageModWorker.js). Free, needs no key and
//   no network, the picture never leaves the bot's server. Knows 18+ only. ~0.1–0.5 s a picture, ~300 MB of memory while
//   in use (the thread stops after 30 minutes without pictures).
// - openai: OpenAI omni-moderation (free of charge, needs OPENAI_API_KEY): 18+, gore and self-harm. OPENAI_BASE_URL
//   points it to an OpenAI-compatible gateway (OpenAI does not serve some countries). Only the picture is sent, made
//   small first (at most 512 px, JPEG) — never the text, the author or the server.
// Each answers with a score 0…1 per category; the server's sensitivity decides from which score a picture counts.
// Pictures come from Discord's own CDN only (attachments, and with «links» the previews Discord made of links).
// Cost and load: at most IMAGE_MOD_PARALLEL checks at once, a queue of IMAGE_MOD_QUEUE, IMAGE_MOD_PER_HOUR pictures per
// server an hour, 4 pictures per message; the same picture (by its bytes) is checked once and remembered for a day.
const crypto = require('crypto');
const path = require('path');
const axios = require('axios');
const mc = require('../utils/moduleConfig');
const logger = require('../utils/logger');

const MAX_BYTES = 10 * 1024 * 1024; // a bigger file is not downloaded (Discord's own previews are smaller anyway)
const MAX_SIDE = 512; // the model needs no more; a smaller picture is faster and cheaper to send
const PER_MESSAGE = 4;
const CACHE_MS = 24 * 3600_000;
const CACHE_MAX = 2000;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)(?:$|\?)/i;
const DISCORD_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net', 'images-ext-1.discordapp.net', 'images-ext-2.discordapp.net']);

// The categories a server can switch on, the model's names for them, and the words a member sees.
const CATEGORIES = {
  sexual: { scores: ['sexual'], reason: 'картинка 18+' },
  // the built-in network tells «revealing» apart (its Sexy class); OpenAI has one «sexual» score for both
  suggestive: { scores: ['suggestive', 'sexual'], reason: 'откровенная картинка' },
  violence: { scores: ['violence/graphic'], reason: 'картинка с жестокостью или кровью' },
  selfHarm: { scores: ['self-harm', 'self-harm/intent', 'self-harm/instructions'], reason: 'картинка о самоповреждении' }
};
// From which score a picture counts, by the server's sensitivity
const THRESHOLDS = { soft: 0.85, normal: 0.6, strict: 0.35 };

const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : def; };
const limits = () => ({
  parallel: num(process.env.IMAGE_MOD_PARALLEL, 2, 1, 16),
  queue: num(process.env.IMAGE_MOD_QUEUE, 50, 1, 1000),
  perHour: num(process.env.IMAGE_MOD_PER_HOUR, 300, 1, 100000)
});
const apiKey = () => String(process.env.OPENAI_API_KEY || '').trim();
const baseUrl = () => String(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const model = () => String(process.env.IMAGE_MOD_MODEL || 'omni-moderation-latest');
/** «local» (built-in model) or «openai». */
function engine() {
  const e = String(process.env.IMAGE_MOD_ENGINE || '').trim().toLowerCase();
  if (e === 'local' || e === 'openai') return e;
  return apiKey() ? 'openai' : 'local';
}
// Which categories each engine can see
const ENGINE_CATEGORIES = { local: ['sexual', 'suggestive'], openai: ['sexual', 'suggestive', 'violence', 'selfHarm'] };
let localInstalled = null;
function localAvailable() {
  if (localInstalled === null) {
    try { require.resolve('nsfwjs'); require.resolve('@tensorflow/tfjs'); require.resolve('@tensorflow/tfjs-backend-wasm'); localInstalled = true; } catch { localInstalled = false; }
  }
  return localInstalled;
}
const configured = () => (engine() === 'local' ? localAvailable() : Boolean(apiKey()));

// ---- the state the panel shows: is a key set, did the last call work ----
const state = { checked: 0, flagged: 0, banned: 0, lastOk: null, lastError: null, lastErrorAt: null, dropped: 0 };
function status() {
  const e = engine();
  return { engine: e, configured: configured(), categories: ENGINE_CATEGORIES[e], model: e === 'local' ? 'NSFWJS MobileNetV2' : model(), ...state };
}
function noteError(msg) {
  const first = state.lastError !== msg || Date.now() - (state.lastErrorAt || 0) > 10 * 60_000; // one log line per error per 10 min
  state.lastError = msg; state.lastErrorAt = Date.now();
  if (first) logger.warn(`Image moderation: ${msg}`);
}
/** The words an admin understands for an error of the API. */
function explain(err) {
  if (err?.code === 'ELOCAL') return `встроенная нейросеть: ${err.message}`;
  const s = err?.response?.status; const code = err?.response?.data?.error?.code || err?.code || '';
  if (s === 401) return 'ключ OPENAI_API_KEY не подходит (401)';
  if (s === 403 && /region|country|territory/i.test(JSON.stringify(err.response.data || ''))) return 'OpenAI не работает из страны сервера (403) — укажите OPENAI_BASE_URL';
  if (s === 403) return 'доступ запрещён (403)';
  if (s === 429) return 'слишком много запросов к OpenAI (429)';
  if (s) return `OpenAI ответил ${s}`;
  if (/ECONNABORTED|ETIMEDOUT/.test(code)) return 'OpenAI не ответил вовремя';
  return `нет связи с OpenAI (${code || err?.message || 'ошибка'})`;
}

// ---- the queue: at most `parallel` checks at once ----
let running = 0;
const waiting = [];
function slot() {
  const { queue } = limits();
  const parallel = engine() === 'local' ? 1 : limits().parallel; // one thread does the built-in model's work
  if (running < parallel) { running++; return Promise.resolve(true); }
  if (waiting.length >= queue) { state.dropped++; return Promise.resolve(false); }
  return new Promise((resolve) => waiting.push(resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next(true); else running = Math.max(0, running - 1);
}

// ---- per server: pictures an hour ----
const hourly = new Map(); // guildId -> { start, n }
function takeQuota(guildId, now = Date.now()) {
  const h = hourly.get(guildId);
  if (!h || now - h.start >= 3600_000) { hourly.set(guildId, { start: now, n: 1 }); if (hourly.size > 5000) hourly.clear(); return true; }
  if (h.n >= limits().perHour) return false;
  h.n++;
  return true;
}

// ---- the same picture is checked once ----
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

/** The pictures of a message worth checking: [{ url, size }] (Discord's CDN only). */
function picturesOf(message, { attachments = true, embeds = false } = {}) {
  const out = [];
  const okHost = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && DISCORD_HOSTS.has(x.hostname); } catch { return false; } };
  if (attachments) {
    for (const a of message.attachments?.values?.() || []) {
      const isImage = /^image\//.test(a.contentType || '') || IMAGE_EXT.test(a.name || '');
      if (!isImage || (a.size && a.size > MAX_BYTES)) continue;
      const url = a.proxyURL || a.url;
      if (okHost(url)) out.push({ url, size: a.size || 0 });
    }
  }
  if (embeds) {
    for (const e of message.embeds || []) {
      for (const img of [e.image, e.thumbnail]) {
        const url = img?.proxyURL || img?.proxy_url;
        if (url && okHost(url)) out.push({ url, size: 0 });
      }
    }
  }
  const seen = new Set();
  return out.filter((p) => (seen.has(p.url) ? false : seen.add(p.url))).slice(0, PER_MESSAGE);
}

async function download(url) {
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15_000, maxContentLength: MAX_BYTES, maxRedirects: 0, validateStatus: (s) => s === 200 });
  return Buffer.from(res.data);
}

/** The picture made small, as JPEG (the first frame of a GIF). null: not a picture the canvas can read. */
async function shrink(buf) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  let img;
  try { img = await loadImage(buf); } catch { return null; }
  if (!img.width || !img.height) return null;
  const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)); const h = Math.max(1, Math.round(img.height * k));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); // a transparent PNG must not turn black
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.encode('jpeg', 80);
}

const TILE_FROM = 300; // from 300 px a picture (a screenshot, a stream preview) is also looked at in four overlapping parts
/**
 * What the built-in model looks at: the whole picture and, when it is big, its four corners (60 % of each side), each
 * as RGB bytes of side × side (stretched, as the model was trained). [] : not a picture.
 */
async function views(buf, side = 224) {
  const { loadImage } = require('@napi-rs/canvas');
  let img;
  try { img = await loadImage(buf); } catch { return []; }
  const W = img.width; const H = img.height;
  if (!W || !H) return [];
  const out = [rgbOf(img, [0, 0, W, H], side)];
  if (Math.max(W, H) >= TILE_FROM) {
    const w = Math.round(W * 0.6); const h = Math.round(H * 0.6);
    for (const [x, y] of [[0, 0], [W - w, 0], [0, H - h], [W - w, H - h]]) out.push(rgbOf(img, [x, y, w, h], side));
  }
  return out;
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
const IDLE_MS = 30 * 60_000;
const JOB_MS = 60_000; // the first picture also waits for the model to load (a few seconds)
let worker = null; let seq = 0; let idleTimer = null;
const pending = new Map(); // id -> { resolve, reject, timer }
const localError = (msg) => Object.assign(new Error(msg), { code: 'ELOCAL' });
function stopWorker() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  const w = worker; worker = null;
  if (w) w.terminate().catch(() => {});
}
function getWorker() {
  if (worker) return worker;
  const { Worker } = require('worker_threads');
  const w = new Worker(path.join(__dirname, 'imageModWorker.js'), { resourceLimits: { maxOldGenerationSizeMb: 512 } });
  w.unref();
  w.on('message', ({ id, probs, error }) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id); clearTimeout(p.timer);
    if (error) p.reject(localError(error)); else p.resolve(probs);
  });
  const fail = (err) => {
    if (worker === w) worker = null;
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(localError(err?.message || 'поток модели остановился')); }
    pending.clear();
  };
  w.on('error', fail);
  w.on('exit', (code) => { if (code) fail(new Error(`поток модели завершился (код ${code})`)); else if (worker === w) worker = null; });
  worker = w;
  return w;
}
let localClassifier = (job) => new Promise((resolve, reject) => {
  const id = ++seq;
  const timer = setTimeout(() => { pending.delete(id); reject(localError('не ответила за минуту')); stopWorker(); }, JOB_MS);
  timer.unref?.();
  pending.set(id, { resolve, reject, timer });
  getWorker().postMessage({ id, w: job.w, h: job.h, rgb: job.rgb.buffer }, [job.rgb.buffer]);
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(stopWorker, IDLE_MS); idleTimer.unref?.();
});
/** The built-in model's classes turned into the scores the verdict reads. Pure. */
function localScores(probs) {
  const p = (k) => Number(probs?.[k]) || 0;
  return { sexual: Math.min(1, p('Porn') + p('Hentai')), suggestive: Math.min(1, p('Porn') + p('Hentai') + p('Sexy')) };
}

/** The built-in model on every view of a picture: the highest score of each category. */
async function localScoresOf(list) {
  const out = {};
  for (const v of list) {
    for (const [k, n] of Object.entries(localScores(await localClassifier(v)))) out[k] = Math.max(out[k] || 0, n);
  }
  return out;
}

/** The model's scores for one picture: { sexual: 0.01, 'violence/graphic': 0.9, … }. Throws on an API error. */
async function classify(jpeg) {
  const res = await axios.post(`${baseUrl()}/moderations`, {
    model: model(),
    input: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` } }]
  }, { timeout: 30_000, headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' } });
  const r = res.data?.results?.[0];
  if (!r || typeof r.category_scores !== 'object') throw Object.assign(new Error('unexpected answer'), { code: 'EBADANSWER' });
  return r.category_scores;
}

/** Which switched-on category the scores break: { key, reason, score } or null. Pure. */
function verdict(cfg, scores, { nsfwChannel = false } = {}) {
  const min = THRESHOLDS[cfg.level] || THRESHOLDS.normal;
  let worst = null;
  for (const [key, c] of Object.entries(CATEGORIES)) {
    if (!cfg[key]) continue;
    if ((key === 'sexual' || key === 'suggestive') && nsfwChannel && cfg.allowNsfwChannels) continue;
    if (key === 'suggestive' && worst?.key === 'sexual') continue; // 18+ is the more exact reason
    const score = Math.max(0, ...c.scores.map((n) => Number(scores?.[n]) || 0));
    if (score >= min && (!worst || score > worst.score)) worst = { key, reason: c.reason, score };
  }
  return worst;
}

/** Scores of one picture: from the cache, or downloaded, made small and sent. null: skipped (a limit, not a picture). */
async function scoresOf(buf, guildId) {
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  const e = engine();
  const key = `${e}:${hash}`;
  const hit = cached(key);
  if (hit) return hit;
  if (!takeQuota(guildId)) return null;
  const input = e === 'local' ? await views(buf) : await shrink(buf);
  if (!input || input.length === 0) return null;
  if (!(await slot())) return null; // the queue is full: the picture is let through rather than the bot falling behind
  try {
    const scores = e === 'local' ? await localScoresOf(input) : await classify(input);
    state.checked++; state.lastOk = Date.now(); state.lastError = null;
    remember(key, scores);
    return scores;
  } finally { release(); }
}

/** Is the check on for this server (and can it work at all)? */
function activeFor(settings) {
  if (!settings?.automodEnabled || !configured()) return null;
  const cfg = mc.read(settings, 'images');
  return cfg.enabled && ENGINE_CATEGORIES[engine()].some((k) => cfg[k]) ? cfg : null;
}

/** Does the server ban pictures by hand («Ban picture»)? Needs automod on, as the removal goes through it. */
async function bansFor(settings, guildId) {
  if (!settings?.automodEnabled || !guildId) return false;
  try { return await require('./imageBans').any(guildId); } catch { return false; }
}

/**
 * Checks the pictures of a message: first against the pictures moderators banned, then by the AI. A bad one removes the
 * message through automod (its punishment for «images», the exceptions of automod and of the rule). Never throws.
 * Returns the verdict or null.
 */
async function scan(message, settings, { attachments = true, embeds = null } = {}) {
  try {
    if (!message?.guild || message.author?.bot) return null;
    const cfg = activeFor(settings);
    const bans = await bansFor(settings, message.guild.id);
    if (!cfg && !bans) return null;
    const automod = require('./automod');
    if (automod.isExempt(settings, message)) return null;
    if (automod.skipsRule(automod.rulesOf(settings).images, message)) return null;
    // banned pictures are also looked for in link previews: memes travel as links (Tenor, Imgur) as often as files
    const pics = picturesOf(message, { attachments, embeds: embeds ?? (bans || Boolean(cfg?.links)) });
    if (!pics.length) return null;
    const nsfwChannel = Boolean(message.channel?.nsfw || message.channel?.parent?.nsfw);
    for (const p of pics) {
      const isPreview = !/\/attachments\//.test(p.url);
      let buf;
      try { buf = await download(p.url); } catch { continue; }
      if (bans) {
        const ib = require('./imageBans');
        const b = await ib.match(message.guild.id, await ib.fingerprints(buf));
        if (b) {
          state.banned++;
          ib.hit(b.id);
          await automod.handleViolation(settings, message, 'запрещённая картинка', 'images');
          return { key: 'banned', reason: 'запрещённая картинка', score: 1, id: b.id };
        }
      }
      if (!cfg || (isPreview && !cfg.links)) continue; // the AI looks at link previews only with «links» on
      let scores;
      try { scores = await scoresOf(buf, message.guild.id); } catch (err) {
        if (err?.response || /ECONN|ETIMEDOUT|ENOTFOUND|EBADANSWER|ELOCAL/.test(err?.code || '')) noteError(explain(err));
        continue; // a picture that could not be checked is let through
      }
      if (!scores) continue;
      const v = verdict(cfg, scores, { nsfwChannel });
      if (v) {
        state.flagged++;
        await automod.handleViolation(settings, message, `${v.reason} (ИИ, ${Math.round(v.score * 100)}%)`, 'images');
        return v;
      }
    }
    return null;
  } catch (err) {
    logger.warn(`Image moderation failed: ${err.message}`);
    return null;
  }
}

/** An edit: Discord added the previews of links — only those are checked (by the AI only with «links» on). */
async function onUpdate(oldMessage, message, settings) {
  const cfg = activeFor(settings);
  if (!cfg?.links && !(await bansFor(settings, message?.guild?.id))) return null;
  const before = new Set((oldMessage?.embeds || []).flatMap((e) => [e.image?.proxyURL, e.thumbnail?.proxyURL]).filter(Boolean));
  const fresh = picturesOf(message, { attachments: false, embeds: true }).filter((p) => !before.has(p.url));
  if (!fresh.length) return null;
  return scan(message, settings, { attachments: false, embeds: true });
}

module.exports = {
  scan, onUpdate, verdict, picturesOf, download, status, activeFor, engine, localScores, CATEGORIES, THRESHOLDS, ENGINE_CATEGORIES,
  _test: { cache, hourly, state, shrink, views, takeQuota, stopWorker, setLocalClassifier: (fn) => { const old = localClassifier; localClassifier = fn; return old; } }
};
