// «Автомодерация» → «Оскорбления и угрозы (ИИ)»: reads messages locally by default. A server owner can enable an
// external provider in one channel. Templates catch swear words; this catches what has none:
// «ты ничтожество и никому не нужен», «я тебя найду». rubert-tiny-toxicity (cointegrated, MIT; the int8 ONNX build of
// onnx-community, ~12 MB, downloaded on first use into data/models and checked by SHA-256, TEXT_AI_URL for a mirror),
// trained on Russian; English it reads worse. ~1 ms a message natively; its own thread (bot/utils/modelThread.js).
// Its labels used: insult and threat («dangerous» fires on ordinary words; obscenity is the profanity rule's work).
// What happens to a message it flags is the server's choice (mode):
// - verdict (default): the message stays, a card goes to the moderators' shared verdict (bot/modules/verdicts.js);
// - delete: removed at once with the punishment of the rule, like the other automod rules;
// - log: only a line in the mod-log.
// TEXT_AI=off forbids it for the whole bot.
// The model (cfg.model): «base» — the small one above, for every server, free; «large» — the multilingual XLM-R large
// of textdetox (openrail++; the int8 ONNX build of OperKH, ~560 MB + its 17 MB tokenizer, ~0.9 GB of memory, ~30 ms a
// part), only for servers whose owner has Support Pack or SP+. Measured on the same 26 chat phrases: base right on 21,
// large on 19 — large catches more (English, «ты ничтожество…», «я тебя найду и убью» it is sure of) but marks rude
// words that hit no one («игра тупая», «what a dumb bug»). So it is the server's choice, best with the verdict mode.
// In large mode the insult score is the large model's «toxic», the threat score stays the small one's. When the owner's
// Support Pack ends, or the large model cannot work (not downloaded yet, TEXT_AI_LARGE=off, an error), the base one reads.
const path = require('path');
const crypto = require('crypto');
const { put } = require('../utils/bounded');
const mc = require('../utils/moduleConfig');
const logger = require('../utils/logger');

const MODEL = {
  file: 'rubert-tiny-toxicity-q8.onnx',
  sha256: '8244bb3f1f75208123775e87c4648c682c2719f3a01200bab9db005b06fcc3e5',
  bytes: 11929287,
  url: 'https://huggingface.co/onnx-community/rubert-tiny-toxicity-ONNX/resolve/main/onnx/model_int8.onnx'
};
const LARGE = {
  file: 'xlmr-large-toxicity-q8.onnx',
  sha256: '440da970c34f17995d0d41181c10dbf15eeb58406570c9a19dcc2eebdf917ce4',
  bytes: 562809684,
  url: 'https://huggingface.co/OperKH/twitter-xlmr-toxicity-classifier-ONNX/resolve/main/onnx/model_quantized.onnx'
};
const LARGE_TOKENIZER = {
  file: 'xlmr-large-toxicity-tokenizer.json',
  sha256: '3ffb37461c391f096759f4a9bbbc329da0f36952f88bab061fcf84940c022e98',
  bytes: 17082999,
  url: 'https://huggingface.co/OperKH/twitter-xlmr-toxicity-classifier-ONNX/resolve/main/tokenizer.json'
};
const MODELS = ['base', 'large'];
const VOCAB = path.join(__dirname, '..', 'assets', 'models', 'rubert-tiny-toxicity-vocab.txt.gz');
// From which score a message counts, by the server's sensitivity. Measured on chat phrases: a plain insult 0.99–1.0,
// «игра тупая» 0.92, «Ты дурак? Шучу)» 0.82; a real threat 0.95–0.98, «убей босса в данже» 0.62.
const STEPS = {
  insult: { soft: 0.98, normal: 0.95, strict: 0.85 },
  threat: { soft: 0.95, normal: 0.85, strict: 0.7 },
  // the large model's «toxic» as the insult score: plain insults 0.99–1.0, «я убью этот дедлайн» 0.92; rude words that hit
  // no one score as high, so the step only cuts the unsure ones
  insultLarge: { soft: 0.995, normal: 0.98, strict: 0.9 }
};
const CATEGORIES = {
  insult: { reason: 'оскорбление', reasonLarge: 'оскорбление или грубость' },
  threat: { reason: 'угроза' }
};
const MIN_LETTERS = 4; // a shorter text is not worth a look («ок», «лол»)
const CHUNK = 150; // a long message is read in parts of about this many characters: one insult must not drown in it
const MAX_CHUNKS = 12; // ~1800 characters: a whole ordinary Discord message
const CACHE_MAX = 3000;
const measurements = require('../utils/aiMetrics');
const revision = require('../utils/moderationRevision');

const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : def; };
const limits = () => ({ queue: num(process.env.TEXT_AI_QUEUE, 200, 1, 5000), perHour: num(process.env.TEXT_AI_PER_HOUR, 3000, 1, 1000000) });

const allowed = () => String(process.env.TEXT_AI || '').trim().toLowerCase() !== 'off';
const installed = () => { try { require.resolve('onnxruntime-web'); return true; } catch { return false; } };
const modelFile = require('../utils/modelFile').create({ ...MODEL, name: 'rubert-tiny-toxicity', mirror: () => process.env.TEXT_AI_URL });
const state = { checked: 0, flagged: 0, dropped: 0, overQuota: 0, lastOk: null, lastError: null };
const largeAllowed = () => allowed() && String(process.env.TEXT_AI_LARGE || '').trim().toLowerCase() !== 'off';
const largeFile = require('../utils/modelFile').create({ ...LARGE, name: 'xlmr-large-toxicity', mirror: () => process.env.TEXT_AI_LARGE_URL });
const largeTok = require('../utils/modelFile').create({ ...LARGE_TOKENIZER, name: 'xlmr-large-toxicity (словарь)', mirror: () => process.env.TEXT_AI_LARGE_TOKENIZER_URL });
const largeState = { checked: 0, lastError: null };
function largeStatus() {
  const a = largeFile.status(); const b = largeTok.status();
  return { allowed: largeAllowed(), ready: a.ready && b.ready, downloading: a.downloading || b.downloading, lastError: largeState.lastError || a.lastError || b.lastError, checked: largeState.checked, mb: Math.round((LARGE.bytes + LARGE_TOKENIZER.bytes) / 1e6) };
}
const status = () => ({ allowed: allowed(), installed: installed(), ...modelFile.status(), ...state, large: largeStatus() });
/** Can it be asked right now? If it could be but is not downloaded yet, the download starts. */
function usable() {
  if (!allowed() || !installed()) return false;
  if (modelFile.ready()) return true;
  modelFile.ensure().catch(() => {});
  return false;
}

const thread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'textAiWorker.js'), workerData: () => ({ modelPath: modelFile.file(), vocabPath: VOCAB }), memoryMb: 128, jobMs: 20_000,
  error: (msg) => Object.assign(new Error(`ИИ текста: ${msg}`), { code: 'ELOCAL' })
});
let classify = (texts) => thread.run({ texts });
/** Can the large model be asked right now? If it could be but is not downloaded yet, the download starts. */
function largeUsable() {
  if (!largeAllowed() || !installed()) return false;
  if (largeFile.ready() && largeTok.ready()) return true;
  largeFile.ensure().then(() => largeTok.ensure()).catch(() => {});
  return false;
}
// ~0.9 GB while loaded: let go after 15 minutes without messages
const largeThread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'textAiWorker.js'), workerData: () => ({ kind: 'large', modelPath: largeFile.file(), tokenizerPath: largeTok.file() }),
  memoryMb: 256, jobMs: 60_000, idleMs: 15 * 60_000,
  error: (msg) => Object.assign(new Error(`ИИ текста (расширенная модель): ${msg}`), { code: 'ELOCAL' })
});
let classifyLarge = (texts) => largeThread.run({ texts });

// The owner's Support Pack (bot/modules/supportPack.js keeps it per owner for 10 minutes)
const ownerHasSp = (ownerId, opts) => require('./supportPack').ownerHasSp(ownerId, opts);
/** Which model reads this server's messages now: 'large' (chosen, the owner has Support Pack, it can work) or 'base'. */
async function modelFor(guild, cfg) {
  if (cfg?.model !== 'large' || !largeAllowed()) return 'base';
  if (!(await ownerHasSp(guild?.ownerId))) return 'base';
  return largeUsable() ? 'large' : 'base';
}

/** The text the model reads: no mentions, links, custom emoji or code blocks. Pure. */
function cleanText(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>|@everyone|@here/g, ' ')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
/** The parts of a long text, cut at sentence ends where it can. Pure. */
function chunks(text) {
  if (text.length <= CHUNK) return [text];
  const out = []; let cur = '';
  for (const s of text.split(/(?<=[.!?…\n])\s+/)) {
    if ((cur + ' ' + s).length > CHUNK && cur) { out.push(cur); cur = ''; }
    cur = cur ? `${cur} ${s}` : s;
    while (cur.length > CHUNK) { out.push(cur.slice(0, CHUNK)); cur = cur.slice(CHUNK); }
  }
  if (cur) out.push(cur);
  return out.slice(0, MAX_CHUNKS);
}

const cache = new Map(); // sha1 of the text -> scores (a spammer repeats himself)
const inFlight = new Map();
let running = 0;
const hourly = new Map();
function takeQuota(guildId, now = Date.now()) {
  const h = hourly.get(guildId);
  if (!h || now - h.start >= 3600_000) { put(hourly, guildId, { start: now, n: 1 }, 5000); return true; }
  if (h.n >= limits().perHour) return false;
  h.n++;
  return true;
}

/** The highest score of each label over the parts of a text: { insult, threat, parts }, or null (too short, a limit). */
async function scoresOf(text, guildId = null, model = 'base', { quotaTaken = false } = {}) {
  const clean = cleanText(text);
  if ((clean.match(/\p{L}/gu) || []).length < MIN_LETTERS) return null;
  const key = (model === 'large' ? 'L' : '') + crypto.createHash('sha1').update(clean).digest('hex');
  if (cache.has(key)) return cache.get(key);
  const pending = inFlight.get(key);
  if (pending) { measurements.increment('ai_text_reused_total'); return pending; }
  if (guildId && !quotaTaken && !takeQuota(guildId)) { state.overQuota++; measurements.increment('ai_text_skipped_total'); return null; }
  if (running >= limits().queue) { state.dropped++; measurements.increment('ai_text_skipped_total'); return null; } // too much at once: let through rather than fall behind
  running++;
  const started = Date.now();
  const task = classifyClean(clean, model);
  inFlight.set(key, task);
  try {
    const out = await task;
    // A temporary fallback must not pin the base result to the large model's cache key.
    if (out.model === model) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, out);
    }
    return out;
  } finally {
    inFlight.delete(key);
    running--;
    measurements.time('ai_text_inference', Date.now() - started);
  }
}

async function classifyClean(clean, model) {
  // a masked insult («т ы  т у п о й», «тyпoй», «ничт0ж3ств0») is read once more with the mask taken off
  // (bot/utils/textFold.js unmask); each part keeps the higher score of the two readings
  const fold = require('../utils/textFold');
  const unmasked = fold.unmask(clean);
  const masked = unmasked !== fold.base(clean);
  const own = chunks(clean);
  const texts = masked ? [...own, ...chunks(unmasked)] : own;
  let large = null;
  const [parts] = await Promise.all([
    classify(texts),
    model === 'large' ? classifyLarge(texts).then((r) => { large = r; largeState.checked++; largeState.lastError = null; }, (err) => {
      largeState.lastError = err.message; // the base model still reads it
      logger.warn(`Text AI (large): ${err.message}`);
    }) : null
  ]);
  // the large model's «toxic» stands for the insult; the threat stays the small one's
  if (large) (parts || []).forEach((p, i) => { if (p) p.insult = Number(large[i]?.toxic) || 0; });
  const out = { insult: 0, threat: 0, parts: {}, model: large ? 'large' : 'base' }; // parts: of a long message, the part each label scored highest on
  (parts || []).forEach((p, i) => {
    for (const k of Object.keys(CATEGORIES)) {
      const n = Number(p?.[k]) || 0;
      if (n > out[k]) { out[k] = n; if (own.length > 1) out.parts[k] = texts[i]; }
    }
  });
  state.checked++; state.lastOk = Date.now(); state.lastError = null;
  return out;
}

const thresholdFor = (cfg, key, model = 'base') => {
  const steps = model === 'large' && key === 'insult' ? STEPS.insultLarge : STEPS[key];
  return steps[cfg?.level] || steps.normal;
};

/** Which switched-on label the scores break: { key, reason, score, min } or null. Pure. */
function verdict(cfg, scores) {
  let worst = null;
  for (const key of Object.keys(CATEGORIES)) {
    if (!cfg?.[key]) continue;
    const score = Number(scores?.[key]) || 0;
    const min = thresholdFor(cfg, key, scores?.model);
    const reason = scores?.model === 'large' && CATEGORIES[key].reasonLarge || CATEGORIES[key].reason;
    if (score >= min && (!worst || score - min > worst.score - worst.min)) worst = { key, reason, score, min };
  }
  return worst;
}

// The Russian base classifier can confidently flag English game commands and figurative threats.
// Its non-Cyrillic flags go to review. The multilingual model still uses the base scores for threats.
function reviewVerdict(cfg, scores, text, flaggedKey) {
  const cleaned = cleanText(text);
  const cyrillic = (cleaned.match(/\p{Script=Cyrillic}/gu) || []).length;
  const letters = (cleaned.match(/\p{L}/gu) || []).length;
  const russianProfile = cyrillic > letters / 2;
  let closest = null;
  for (const [key, category] of Object.entries(CATEGORIES)) {
    if (!cfg[key] || (flaggedKey && key !== flaggedKey)) continue;
    const min = thresholdFor(cfg, key, scores.model);
    const score = Number(scores[key]) || 0;
    const multilingual = key === 'insult' && scores.model === 'large';
    const baseOutsideCyrillic = !russianProfile && !multilingual;
    const margin = key === 'threat' ? (score >= min ? 0.10 : 0.06) : 0.025;
    const distance = baseOutsideCyrillic && score >= min ? 0 : Math.abs(score - min) / margin;
    if (distance <= 1 && (!closest || distance < closest.distance)) {
      closest = { key, score, min, distance, reason: multilingual ? category.reasonLarge : category.reason, borderline: true };
    }
  }
  return closest;
}

function enabledConfig(settings) {
  if (!settings?.automodEnabled || !allowed()) return null;
  const cfg = mc.read(settings, 'textai');
  return cfg.enabled && (cfg.insult || cfg.threat) ? cfg : null;
}

/** Is the local model available for this server? */
function activeFor(settings) {
  const cfg = enabledConfig(settings);
  return cfg && usable() ? cfg : null;
}

const externalWork = new Map();

async function externalScores(provider, guildId, channelId, cfg, text) {
  const fold = require('../utils/textFold');
  const unmasked = fold.unmask(text);
  const input = unmasked === fold.base(text) ? text : JSON.stringify({ message: text, normalized: unmasked });
  const keys = Object.keys(CATEGORIES).filter((key) => cfg[key]);
  const key = JSON.stringify([guildId, channelId, keys, input]);
  const existing = externalWork.get(key);
  if (existing) { measurements.increment('ai_text_external_reused_total'); return existing; }
  if (!takeQuota(guildId)) { state.overQuota++; measurements.increment('ai_text_skipped_total'); return null; }
  if (running >= limits().queue) { state.dropped++; measurements.increment('ai_text_skipped_total'); return null; }
  running++;
  const started = Date.now();
  const task = provider.classify(guildId, channelId, input, keys);
  externalWork.set(key, task);
  try {
    const scores = await task;
    state.checked++; state.lastOk = Date.now(); state.lastError = null;
    return scores;
  } finally {
    externalWork.delete(key);
    running--;
    measurements.time('ai_text_external_inference', Date.now() - started);
  }
}

/**
 * Reads a message (after the other automod rules let it through). A flagged one is put to the moderators' vote, removed,
 * or only noted — by the server's mode. Never throws; the verdict or null.
 */
async function scan(message, settings) {
  try {
    if (!message?.guild || message.author?.bot) return null;
    const cfg = enabledConfig(settings);
    if (!cfg) return null;
    const automod = require('./automod');
    if (automod.isExempt(settings, message) || automod.skipsRule(automod.rulesOf(settings).toxic, message)) return null;
    const provider = require('./textModerationProvider');
    let v;
    let scores;
    let quotaTaken = false;
    const reviewed = revision.capture(message);
    const reviewedText = reviewed.text;
    if (await provider.enabledIn(message.guild.id, message.channelId).catch(() => false)) {
      const text = cleanText(reviewedText).slice(0, CHUNK * MAX_CHUNKS);
      if ((text.match(/\p{L}/gu) || []).length < MIN_LETTERS) return null;
      quotaTaken = true;
      try {
        const remote = await externalScores(provider, message.guild.id, message.channelId, cfg, text);
        if (!remote) return null;
        const result = verdict(cfg, remote);
        v = result && { ...result, external: true };
      } catch { /* use the local classifier */ }
    }
    if (v === undefined) {
      if (!usable()) return null;
      try { scores = await scoresOf(reviewedText, message.guild.id, await modelFor(message.guild, cfg), { quotaTaken }); } catch (err) {
        state.lastError = err.message;
        logger.warn(`Text AI: ${err.message}`);
        return null;
      }
      v = scores && verdict(cfg, scores);
      if (scores && cfg.mode === 'delete' && cfg.reviewBorderline) {
        v = reviewVerdict(cfg, scores, reviewedText, v?.key) || v;
      }
    }
    if (!v) return null;
    if (!revision.matches(message, reviewed)) { measurements.increment('ai_text_stale_total'); return null; }
    const mode = v.borderline ? 'verdict' : cfg.mode;
    if (mode === 'delete') {
      message = await revision.current(message, reviewed, 'ai_text');
      if (!message || automod.isExempt(settings, message) || automod.skipsRule(automod.rulesOf(settings).toxic, message)) return null;
    }
    state.flagged++;
    if (v.borderline) measurements.increment('ai_text_borderline_total');
    const percent = Math.round(v.score * 100);
    const why = v.external ? `${v.reason} (внешний ИИ)`
      : v.borderline ? `${v.reason} (пограничная оценка ИИ, ${percent}%)` : `${v.reason} (ИИ, ${percent}%)`;
    require('./operations').signal(message, 'text', why);
    if (mode !== 'delete' && await require('./operations').observe(message.guild.id, 'toxic', mode + ' · ' + why, message.author.id)) return { ...v, mode: 'observe' };
    if (mode === 'delete') {
      await automod.handleViolation(settings, message, why, 'toxic');
    } else if (mode === 'verdict') {
      const r = await require('./verdicts').open(message.guild, settings, {
        targetId: message.author.id, createdBy: message.client?.user?.id || '0', source: 'ai_text', reason: why,
        evidence: String(message.content || '').slice(0, 1000), channelId: message.channelId, messageId: message.id, score: v.score,
        category: v.key, part: scores?.parts?.[v.key] || null
      });
      if (!r.ok && r.why === 'nochannel') await logLine(message, why); // no channel for cards: at least a line in the log
    } else {
      await logLine(message, why);
    }
    return { ...v, mode };
  } catch (err) {
    logger.warn(`Text AI failed: ${err.message}`);
    return null;
  }
}

/** «Только в журнал»: a line in the server log (category «Наказания»), the message stays. */
async function logLine(message, why) {
  const e = require('../utils/embeds').baseEmbed(0xf59e0b).setTitle('ИИ: возможное нарушение')
    .setDescription(`<@${message.author.id}> в <#${message.channelId}>: ${why}\n«${cleanText(message.content).slice(0, 500)}»\n[К сообщению](${message.url})`);
  return require('./serverLog').sendLog(message.guild.id, 'punishments', e).catch(() => false);
}

module.exports = {
  scan, scoresOf, verdict, activeFor, usable, status, cleanText, chunks, thresholdFor, STEPS, CATEGORIES, MODEL, LARGE, LARGE_TOKENIZER, MODELS,
  modelFor, ownerHasSp, largeUsable,
  _test: {
    cache, hourly, state, get spCache() { return require('./supportPack').ownerCache; }, largeFile, largeTok, stop: () => { thread.stop(); largeThread.stop(); },
    setClassify: (fn) => { const old = classify; classify = fn; return old; },
    setClassifyLarge: (fn) => { const old = classifyLarge; classifyLarge = fn; return old; }
  }
};
