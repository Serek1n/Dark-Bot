// «Автомодерация» → «Картинки (ИИ)»: pictures in messages are looked at by an AI moderation model, and a picture that is
// 18+, gore or self-harm is removed the way the other automod rules remove a message (its punishment, its exceptions).
//
// The model: OpenAI omni-moderation (free of charge, needs OPENAI_API_KEY). It answers with a score 0…1 per category;
// the server's sensitivity decides from which score a picture counts. OPENAI_BASE_URL points it to an OpenAI-compatible
// gateway (OpenAI does not serve some countries). Nothing is sent while the module is off or the key is missing.
//
// What is sent: the picture only, made small first (at most 512 px, JPEG) — never the text, the author or the server.
// Pictures come from Discord's own CDN only (attachments, and with «links» the previews Discord made of links).
// Cost and load: at most IMAGE_MOD_PARALLEL checks at once, a queue of IMAGE_MOD_QUEUE, IMAGE_MOD_PER_HOUR pictures per
// server an hour, 4 pictures per message; the same picture (by its bytes) is checked once and remembered for a day.
const crypto = require('crypto');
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

// ---- the state the panel shows: is a key set, did the last call work ----
const state = { checked: 0, flagged: 0, lastOk: null, lastError: null, lastErrorAt: null, dropped: 0 };
function status() {
  return { configured: Boolean(apiKey()), model: model(), ...state };
}
function noteError(msg) {
  const first = state.lastError !== msg || Date.now() - (state.lastErrorAt || 0) > 10 * 60_000; // one log line per error per 10 min
  state.lastError = msg; state.lastErrorAt = Date.now();
  if (first) logger.warn(`Image moderation: ${msg}`);
}
/** The words an admin understands for an error of the API. */
function explain(err) {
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
  const { parallel, queue } = limits();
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
    if (key === 'sexual' && nsfwChannel && cfg.allowNsfwChannels) continue;
    const score = Math.max(0, ...c.scores.map((n) => Number(scores?.[n]) || 0));
    if (score >= min && (!worst || score > worst.score)) worst = { key, reason: c.reason, score };
  }
  return worst;
}

/** Scores of one picture: from the cache, or downloaded, made small and sent. null: skipped (a limit, not a picture). */
async function scoresOf(url, guildId) {
  const buf = await download(url);
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  const hit = cached(hash);
  if (hit) return hit;
  if (!takeQuota(guildId)) return null;
  const jpeg = await shrink(buf);
  if (!jpeg) return null;
  if (!(await slot())) return null; // the queue is full: the picture is let through rather than the bot falling behind
  try {
    const scores = await classify(jpeg);
    state.checked++; state.lastOk = Date.now(); state.lastError = null;
    remember(hash, scores);
    return scores;
  } finally { release(); }
}

/** Is the check on for this server (and can it work at all)? */
function activeFor(settings) {
  if (!settings?.automodEnabled || !apiKey()) return null;
  const cfg = mc.read(settings, 'images');
  return cfg.enabled && (cfg.sexual || cfg.violence || cfg.selfHarm) ? cfg : null;
}

/**
 * Checks the pictures of a message; a bad one removes the message through automod (its punishment for «images», the
 * exceptions of automod and of the rule). Never throws. Returns the verdict or null.
 */
async function scan(message, settings, { attachments = true, embeds = null } = {}) {
  try {
    const cfg = activeFor(settings);
    if (!cfg || !message?.guild || message.author?.bot) return null;
    const automod = require('./automod');
    if (automod.isExempt(settings, message)) return null;
    if (automod.skipsRule(automod.rulesOf(settings).images, message)) return null;
    const pics = picturesOf(message, { attachments, embeds: embeds ?? cfg.links });
    if (!pics.length) return null;
    const nsfwChannel = Boolean(message.channel?.nsfw || message.channel?.parent?.nsfw);
    for (const p of pics) {
      let scores;
      try { scores = await scoresOf(p.url, message.guild.id); } catch (err) {
        if (err?.response || /ECONN|ETIMEDOUT|ENOTFOUND|EBADANSWER/.test(err?.code || '')) noteError(explain(err));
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

/** An edit: Discord added the previews of links — only those are checked (and only with «links» on). */
async function onUpdate(oldMessage, message, settings) {
  const cfg = activeFor(settings);
  if (!cfg || !cfg.links) return null;
  const before = new Set((oldMessage?.embeds || []).flatMap((e) => [e.image?.proxyURL, e.thumbnail?.proxyURL]).filter(Boolean));
  const fresh = picturesOf(message, { attachments: false, embeds: true }).filter((p) => !before.has(p.url));
  if (!fresh.length) return null;
  return scan(message, settings, { attachments: false, embeds: true });
}

module.exports = { scan, onUpdate, verdict, picturesOf, status, activeFor, CATEGORIES, THRESHOLDS, _test: { cache, hourly, state, shrink, takeQuota } };
