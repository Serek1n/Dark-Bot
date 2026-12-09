// «Автомодерация» → «Картинки (ИИ)»: pictures in messages are looked at by AI models that run on the bot's own server —
// free, no keys, the picture never leaves the server — and a bad one is removed the way the other automod rules remove a
// message (its punishment, its exceptions). Two models, each in its own thread (bot/utils/modelThread.js):
// - NSFWJS (MobileNetV2, bundled with the package, imageModWorker.js): 18+ and «revealing». ~0.06 s a look, ~300 MB.
//   What it flags is confirmed by a ViT (imageVit.js) — asked only where the answer can change the verdict.
// - CLIP (ViT-B/32, imageClip.js, downloaded on first use): nazi symbols, gore and self-harm — it compares the picture
//   with descriptions of these and of ordinary pictures. ~0.02 s a look natively (bot/utils/onnx.js), ~600 MB.
//   Started only for those categories.
// - Tesseract (imageText.js): the text on a picture, read while the models look.
// Both stop after 30 minutes without pictures. A big picture is also looked at in four parts (a small thing on a big
// screenshot). Each category gets a score 0…1; the server's sensitivity decides from which score a picture counts.
// Pictures come from Discord's own CDN only (attachments, and with «links» the previews Discord made of links).
// Load: one check at a time, a queue of IMAGE_MOD_QUEUE, IMAGE_MOD_PER_HOUR pictures per server an hour, 4 pictures per
// message; the same picture (by its bytes) is checked once and remembered for a day.
const crypto = require('crypto');
const path = require('path');
const axios = require('axios');
const mc = require('../utils/moduleConfig');
const logger = require('../utils/logger');

const MAX_BYTES = 10 * 1024 * 1024; // a bigger file is not downloaded (Discord's own previews are smaller anyway)
const PER_MESSAGE = 4;
const CACHE_MS = 24 * 3600_000;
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
  perHour: num(process.env.IMAGE_MOD_PER_HOUR, 300, 1, 100000)
});
let localInstalled = null;
function localAvailable() {
  if (localInstalled === null) {
    try { require.resolve('nsfwjs'); require.resolve('@tensorflow/tfjs'); require.resolve('@tensorflow/tfjs-backend-wasm'); localInstalled = true; } catch { localInstalled = false; }
  }
  return localInstalled;
}

// ---- the state the panel shows: are the models there, did the last check work ----
const state = { checked: 0, flagged: 0, banned: 0, lastOk: null, lastError: null, lastErrorAt: null, dropped: 0 };
function status() {
  let clip = null; let vit = null; let ocr = null;
  try { clip = require('./imageClip').status(); } catch { /* not installed */ }
  try { ocr = require('./imageText').status(); } catch { /* not installed */ }
  try { vit = require('./imageVit').status(); } catch { /* not installed */ }
  let native = false;
  try { native = require('../utils/onnx').nativeInstalled(); } catch { /* not installed */ }
  return { clip, vit, ocr, native, configured: localAvailable(), model: 'NSFWJS MobileNetV2 + ViT NSFW + CLIP ViT-B/32', ...state };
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
const waiting = [];
function slot() {
  const { queue } = limits();
  if (running < 1) { running++; return Promise.resolve(true); }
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

/** The pictures of a message worth checking: [{ url, size }] (Discord's CDN only): stickers, attachments, previews. */
function picturesOf(message, { attachments = true, embeds = false } = {}) {
  const out = [];
  const okHost = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && DISCORD_HOSTS.has(x.hostname); } catch { return false; } };
  if (attachments) {
    // a server's own stickers can be anything; Lottie ones are drawings in JSON, not pictures
    for (const st of message.stickers?.values?.() || []) {
      if (st.format === 3) continue;
      const url = st.url || `https://media.discordapp.net/stickers/${st.id}.png`;
      if (okHost(url)) out.push({ url, size: 0 });
    }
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
        if (url && okHost(url)) out.push({ url, size: 0, preview: true });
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

// where on a picture its views are: the whole, then the four corners (as views() and imageClip.js cut them)
const PLACES = ['', 'левый верхний угол', 'правый верхний угол', 'левый нижний угол', 'правый нижний угол'];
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
const localError = (msg) => Object.assign(new Error(msg), { code: 'ELOCAL' });
const nsfwThread = require('../utils/modelThread').create({ file: path.join(__dirname, 'imageModWorker.js'), error: localError });
const stopWorker = () => nsfwThread.stop();
let localClassifier = (job) => nsfwThread.run({ w: job.w, h: job.h, rgb: job.rgb.buffer }, [job.rgb.buffer]);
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
async function localScoresOf(list, buf, { min = FLAG_FROM, keys = NSFW_KEYS } = {}, vit = require('./imageVit')) {
  const out = { sexual: 0, suggestive: 0 };
  const second = vit.usable();
  let big = null; // the same views at the ViT's size, made only when needed
  for (let i = 0; i < list.length; i++) {
    const s = localScores(await localClassifier(list[i]));
    const top = Math.max(0, ...keys.map((k) => s[k] || 0));
    if (top < min) continue; // cannot break this server's rule: not worth a second opinion
    if (!second) { if (i > 0) continue; } else {
      big = big || await views(buf, vit.SIDE);
      if (!big[i] || await vit.nsfwOf(big[i]) < vit.AGREE) continue;
    }
    for (const k of Object.keys(out)) out[k] = Math.max(out[k], s[k]);
    out.at = { sexual: i, suggestive: i }; // which view: the moderator sees where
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
async function scoresOf(buf, guildId, { main = true, clip = false, level = 'normal', keys = NSFW_KEYS, min: given = null } = {}) {
  const hash = crypto.createHash('sha1').update(buf).digest('hex');
  const min = given ?? (THRESHOLDS[level] || THRESHOLDS.normal); // given: the lowest threshold of the 18+ categories on the server
  const key = `${main ? `${require('./imageVit').usable() ? 'nv' : 'n'}${min}${keys.join('')}` : '-'}:${clip ? 'c' : '-'}:${hash}`;
  const hit = cached(key);
  if (hit) return hit;
  if (!takeQuota(guildId)) return null;
  const input = main ? await views(buf) : true;
  if (!input || input.length === 0) return null;
  if (!(await slot())) return null; // the queue is full: the picture is let through rather than the bot falling behind
  try {
    // the two models work in their own threads at the same time: the wait is the longer one, not the sum
    const [nsfw, x] = await Promise.all([main ? localScoresOf(input, buf, { min, keys }) : {}, clip ? require('./imageClip').score(buf) : {}]);
    const scores = { ...nsfw, ...(x || {}), at: { ...nsfw.at, ...x?.at } };
    const complete = x !== null; // CLIP's model is still downloading: not remembered
    state.checked++; state.lastOk = Date.now(); state.lastError = null;
    if (complete) remember(key, scores);
    return scores;
  } finally { release(); }
}

/** Can CLIP (nazi symbols, gore, self-harm) run on this bot at all? */
function clipUsable() {
  try { const s = require('./imageClip').status(); return s.allowed && s.installed; } catch { return false; }
}

/** Does this config need CLIP / the ViT (so their models should be downloaded)? */
const usesClip = (cfg) => Boolean(cfg?.enabled) && CLIP_KEYS.some((k) => cfg[k]);
const usesVit = (cfg) => Boolean(cfg?.enabled) && NSFW_KEYS.some((k) => cfg[k]);

/** Can the text of pictures be read on this bot (tesseract.js installed, not forbidden)? */
function ocrUsable() {
  try { return require('./imageText').usable(); } catch { return false; }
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
  const cfg = mc.read(settings, 'images');
  if (!cfg.enabled) return null;
  const main = localAvailable() && NSFW_KEYS.some((k) => cfg[k]);
  const clip = CLIP_KEYS.some((k) => cfg[k]) && clipUsable();
  const text = Boolean(cfg.text) && textRulesOn(settings) && ocrUsable();
  return main || clip || text ? { ...cfg, _main: main, _clip: clip, _text: text } : null;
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
async function scan(message, settings, { attachments = true, embeds = null } = {}) {
  try {
    if (!message?.guild || message.author?.bot) return null;
    const cfg = activeFor(settings);
    const bans = await bansFor(settings, message.guild.id);
    if (!cfg && !bans) return null;
    const automod = require('./automod');
    const learn = require('./imageLearn');
    // the AI learning channel: members teach the AI there — no warnings, no punishments, the AI's opinion as a question
    if (learn.inLearnChannel(cfg || mc.read(settings, 'images'), message)) return cfg && cfg.learn !== false ? learnScan(message, cfg, learn) : null;
    if (automod.isExempt(settings, message)) return null;
    if (automod.skipsRule(automod.rulesOf(settings).images, message)) return null;
    // banned pictures are also looked for in link previews: memes travel as links (Tenor, Imgur) as often as files
    const pics = picturesOf(message, { attachments, embeds: embeds ?? (bans || Boolean(cfg?.links)) });
    if (!pics.length) return null;
    const nsfwChannel = Boolean(message.channel?.nsfw || message.channel?.parent?.nsfw);
    if (cfg) cfg.calib = await learn.offsets(message.guild.id).catch(() => ({})); // the moderators' answers move the thresholds
    // «Память примеров»: pictures the moderators marked, as CLIP's numbers — asked only when there are any and CLIP is ready
    const memory = cfg?.memory && cfg._clip ? await learn.examples(message.guild.id).catch(() => []) : [];
    for (const p of pics) {
      const isPreview = Boolean(p.preview);
      let buf;
      try { buf = await download(p.url); } catch { continue; }
      const allowed = cfg ? await allowsFor(message.guild.id) : false;
      if (bans || allowed) {
        const ib = require('./imageBans');
        const fp = await ib.fingerprints(buf);
        // the hashes first (cheap); then the keypoints — a cut-out, turned or screenshotted copy
        const b = bans ? (await ib.match(message.guild.id, fp)) || (await ib.matchKeypoints(message.guild.id, buf).catch(() => null)) : null;
        if (b) {
          state.banned++;
          ib.hit(b.id);
          await automod.handleViolation(settings, message, 'запрещённая картинка', 'images');
          return { key: 'banned', reason: 'запрещённая картинка', score: 1, id: b.id };
        }
        // «Allow picture»: a moderator said this picture is fine — the AI does not look at its copies
        const a = allowed ? await ib.match(message.guild.id, fp, 'allow') : null;
        if (a) { ib.hit(a.id); continue; }
      }
      if (!cfg || (isPreview && !cfg.links)) continue; // the AI looks at link previews only with «links» on
      const embOf = () => require('./imageClip').embeddingOf(buf).catch(() => null);
      let emb = memory.length ? await embOf() : null;
      const like = learn.nearest(memory, emb);
      if (like?.kind === 'ok') { learn.hitExample(like.id); continue; } // the moderators said such a picture is fine
      if (like?.kind === 'bad') {
        state.flagged++;
        learn.hitExample(like.id);
        const why = CATEGORIES[like.category]?.reason || 'запрещённая картинка';
        await automod.handleViolation(settings, message, `${why} (похожа на отмеченную модераторами)`, 'images');
        return { key: like.category, reason: why, score: like.sim, memory: true, id: like.id };
      }
      // the text is read in its own thread while the models look (it is the slowest part): the wait is the longer of the two
      const reading = cfg._text ? pictureText(buf).catch((err) => { noteError(explain(err)); return ''; }) : null;
      if (cfg._main || cfg._clip) {
        let scores = null;
        const nsfwOn = NSFW_KEYS.filter((k) => cfg[k] && !(nsfwChannel && cfg.allowNsfwChannels));
        const nsfwMin = nsfwOn.length ? Math.min(...nsfwOn.map((k) => thresholdFor(cfg, k))) : undefined;
        try { scores = await scoresOf(buf, message.guild.id, { main: cfg._main && nsfwOn.length > 0, clip: cfg._clip, level: cfg.level, keys: nsfwOn, min: nsfwMin }); } catch (err) {
          noteError(explain(err)); // a picture that could not be checked is let through
        }
        const v = scores && verdict(cfg, scores, { nsfwChannel });
        if (v) {
          state.flagged++;
          await automod.handleViolation(settings, message, `${v.reason} (ИИ, ${Math.round(v.score * 100)}%${v.at ? `, ${PLACES[v.at]}` : ''})`, 'images');
          if (cfg.memory && cfg._clip && cfg.learn !== false && !emb) emb = await embOf(); // kept only if a moderator says «Запомнить»
          await learn.record({ message, settings, cfg, v, threshold: v.min, buf, emb }); // «Верно» / «Ошибка» for the moderators
          return v;
        }
      }
      if (reading) {
        const text = await reading;
        // the words on the picture go through the text rules, each with its own punishment and exceptions
        const t = automod.evaluateText(settings, message, text);
        if (t) {
          state.flagged++;
          await automod.handleViolation(settings, message, `${t.reason} (текст на картинке)`, t.key);
          return { key: t.key, reason: t.reason, score: 1, text: true };
        }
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
async function learnScan(message, cfg, learn) {
  if (!cfg._main && !cfg._clip) return null;
  const pics = picturesOf(message, { attachments: true, embeds: false }).slice(0, LEARN_PICS);
  if (!pics.length) return null;
  const c = { ...cfg, allowNsfwChannels: false, calib: await learn.offsets(message.guild.id).catch(() => ({})) };
  const nsfwChannel = Boolean(message.channel?.nsfw || message.channel?.parent?.nsfw);
  const on = Object.keys(CATEGORIES).filter((k) => c[k] && (NSFW_KEYS.includes(k) ? c._main : c._clip));
  if (!on.length) return null;
  let removed = false; let first = null;
  for (const p of pics) {
    let buf;
    try { buf = await download(p.url); } catch { continue; }
    const nsfwOn = NSFW_KEYS.filter((k) => on.includes(k));
    let scores = null;
    try {
      scores = await scoresOf(buf, message.guild.id, { main: nsfwOn.length > 0, clip: c._clip, level: c.level, keys: nsfwOn, min: nsfwOn.length ? Math.min(...nsfwOn.map((k) => thresholdFor(c, k))) : undefined });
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
    if (v?.key === 'sexual' && !nsfwChannel && !removed) { removed = Boolean(await message.delete().then(() => true).catch(() => false)); }
    if (v) state.flagged++;
    await learn.recordChannel({ message, cfg: c, v: near, flagged: Boolean(v), removed, buf, emb });
    first ||= v;
  }
  return first;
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
  scan, onUpdate, verdict, thresholdFor, picturesOf, download, status, activeFor, usesClip, usesVit, localScores, CATEGORIES, THRESHOLDS, CLIP_KEYS,
  _test: { cache, textCache, hourly, state, views, takeQuota, stopWorker, setLocalClassifier: (fn) => { const old = localClassifier; localClassifier = fn; return old; } }
};
