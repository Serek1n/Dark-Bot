// «Картинки (ИИ)» → «Свои категории»: a server describes in words what else to remove — «a photo of food», «a car»,
// «a screenshot of a cryptocurrency exchange» — and CLIP (imageClip.js) compares each picture with those words, as it does with
// its own descriptions of gore and symbols. Up to MAX_PER_GUILD categories, each of 1–MAX_PROMPTS descriptions in
// English (CLIP was trained on English: Russian words it reads as letters, not meaning).
// The words are turned into CLIP's numbers once, when saved, by the text half of CLIP (the int8 ONNX build of
// Xenova/clip-vit-base-patch32, MIT, ~65 MB, downloaded when a server adds its first category, checked by SHA-256,
// IMAGE_MOD_CLIP_TEXT_URL for a mirror) in its own thread; until then a category waits («готовится»).
// The score of a category is the share of its descriptions among all of CLIP's descriptions (the built-in ones and
// the ordinary «a photo of food», «a meme with text»…), the same as for the built-in categories. Measured on 26 photos
// and memes: the right category 0.58–0.99; others mostly under 0.3, at most 0.49 (sheep for «dogs») — hence the steps.
// Only the whole picture is looked at (one CLIP run, shared with the other checks of the same picture).
const path = require('path');
const logger = require('../utils/logger');

const MODEL = {
  file: 'clip-vit-b32-text-q8.onnx',
  sha256: '73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a',
  bytes: 64504507,
  url: 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/text_model_quantized.onnx'
};
const MERGES = path.join(__dirname, '..', 'assets', 'models', 'clip-merges.txt.gz');
const MAX_PER_GUILD = 5;
const MAX_PROMPTS = 4;
const STEPS = { soft: 0.7, normal: 0.55, strict: 0.4 };
const SAME = 0.9; // a built-in description this close to one of the server's is left out (it would take its share)
const CACHE_MS = 5 * 60_000;

const db = () => require('../../db');
const modelFile = require('../utils/modelFile').create({ ...MODEL, name: 'CLIP (текст)', mirror: () => process.env.IMAGE_MOD_CLIP_TEXT_URL });
const thread = require('../utils/modelThread').create({
  file: path.join(__dirname, 'imageClipTextWorker.js'), workerData: () => ({ modelPath: modelFile.file(), mergesPath: MERGES }), memoryMb: 256, idleMs: 5 * 60_000,
  error: (msg) => Object.assign(new Error(`CLIP (текст): ${msg}`), { code: 'ELOCAL' })
});
let encode = (texts) => thread.run({ texts });
const status = () => modelFile.status();

const toB64 = (arr) => Buffer.from(new Float32Array(arr).buffer).toString('base64');
const fromB64 = (s) => new Float32Array(new Uint8Array(Buffer.from(String(s || ''), 'base64')).buffer);
const parse = (s, def) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : def; } catch { return def; } };

/** A name and descriptions from a form, checked: { name, prompts } or { error }. Pure. */
function clean({ name, prompts } = {}) {
  const n = String(name || '').replace(/\s+/g, ' ').trim();
  if (n.length < 2 || n.length > 40) return { error: 'Название — от 2 до 40 символов.' };
  const list = [...new Set((Array.isArray(prompts) ? prompts : String(prompts || '').split(/\r?\n/)).map((p) => String(p).replace(/\s+/g, ' ').trim()).filter(Boolean))];
  if (!list.length) return { error: 'Нужно хотя бы одно описание.' };
  if (list.length > MAX_PROMPTS) return { error: `Не больше ${MAX_PROMPTS} описаний.` };
  for (const p of list) {
    if (p.length < 3 || p.length > 100) return { error: `Описание «${p.slice(0, 30)}» — от 3 до 100 символов.` };
    if (/[Ѐ-ӿ]/.test(p)) return { error: 'Описания пишите по-английски: нейросеть понимает только английский. Например: «a photo of a car», «a bitcoin price chart».' };
    if (!/[a-z]{2}/i.test(p)) return { error: `В описании «${p.slice(0, 30)}» нет английских слов.` };
  }
  return { name: n, prompts: list };
}

const cache = new Map(); // guildId → { at, list }
async function list(guildId) {
  const c = cache.get(guildId);
  if (c && Date.now() - c.at < CACHE_MS) return c.list;
  const rows = await db().ImageModCustom.findAll({ where: { guildId }, order: [['id', 'ASC']], raw: true });
  const out = rows.map((r) => ({ id: r.id, name: r.name, prompts: parse(r.prompts, []), enabled: Boolean(r.enabled), ready: Boolean(r.vectors), vectors: r.vectors ? parse(r.vectors, []).map(fromB64) : null }));
  cache.set(guildId, { at: Date.now(), list: out });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return out;
}
const forget = (guildId) => cache.delete(guildId);

/** The server's categories that are on: true when any (the «custom» switch of the config follows it). */
async function syncSwitch(guildId) {
  const on = await db().ImageModCustom.count({ where: { guildId, enabled: true } });
  const settings = await require('./leveling').getOrCreateSettings(guildId);
  const mc = require('../utils/moduleConfig');
  if (Boolean(mc.read(settings, 'images').custom) !== on > 0) { mc.write(settings, 'images', { custom: on > 0 }); await settings.save(); }
  return on > 0;
}

/** The descriptions not yet read are read, if the text model is on disk (else its download starts). Never throws. */
async function prepare(guildId) {
  try {
    const rows = await db().ImageModCustom.findAll({ where: { guildId, vectors: null } });
    if (!rows.length) return 0;
    if (!modelFile.ready()) { modelFile.ensure().catch(() => {}); return 0; }
    for (const r of rows) {
      const vecs = await encode(parse(r.prompts, []));
      await r.update({ vectors: JSON.stringify(vecs.map(toB64)) });
    }
    forget(guildId);
    return rows.length;
  } catch (err) {
    logger.warn(`Custom picture categories: ${err.message}`);
    return 0;
  }
}

async function add(guildId, raw) {
  const c = clean(raw);
  if (c.error) return c;
  const { ImageModCustom, inTransaction } = db();
  const row = await inTransaction(async (transaction) => {
    if (await ImageModCustom.count({ where: { guildId }, transaction }) >= MAX_PER_GUILD) return null;
    return ImageModCustom.create({ guildId, name: c.name, prompts: JSON.stringify(c.prompts) }, { transaction });
  });
  if (!row) return { error: `Не больше ${MAX_PER_GUILD} своих категорий.` };
  forget(guildId);
  await syncSwitch(guildId);
  await prepare(guildId);
  return { row };
}
async function remove(guildId, id) {
  const n = await db().ImageModCustom.destroy({ where: { guildId, id: Number(id) || 0 } });
  forget(guildId);
  await syncSwitch(guildId);
  return n;
}
async function toggle(guildId, id, enabled) {
  const [n] = await db().ImageModCustom.update({ enabled: Boolean(enabled) }, { where: { guildId, id: Number(id) || 0 } });
  forget(guildId);
  await syncSwitch(guildId);
  return n;
}

/** The score of each category for a picture's CLIP numbers: [{ id, name, score }]. Pure. */
function scoresOf(embedding, customs) {
  const base = require('./imageClip').labels();
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const out = [];
  for (const c of customs) {
    if (!c.vectors?.length) continue;
    const others = base.filter(({ v }) => !c.vectors.some((x) => dot(x, v) >= SAME));
    const logits = others.map(({ v }) => 100 * dot(v, embedding)).concat(c.vectors.map((x) => 100 * dot(x, embedding)));
    const m = Math.max(...logits);
    const ex = logits.map((l) => Math.exp(l - m));
    const z = ex.reduce((a, b) => a + b, 0);
    out.push({ id: c.id, name: c.name, score: ex.slice(others.length).reduce((a, b) => a + b, 0) / z });
  }
  return out;
}

const thresholdFor = (level) => STEPS[level] || STEPS.normal;

/**
 * Does a picture belong to one of the server's categories? { key: 'custom', id, name, reason, score, min } or null
 * (none on, none ready, CLIP not on disk yet).
 */
async function check(buf, guildId, level = 'normal') {
  const customs = (await list(guildId)).filter((c) => c.enabled);
  if (!customs.length) return null;
  if (customs.some((c) => !c.ready)) prepare(guildId).catch(() => {});
  const ready = customs.filter((c) => c.ready);
  if (!ready.length) return null;
  const clip = require('./imageClip');
  const emb = await clip.embeddingOf(buf);
  if (!emb) { clip.ensureModel().catch(() => {}); return null; }
  const min = thresholdFor(level);
  const best = scoresOf(emb, ready).sort((a, b) => b.score - a.score)[0];
  return best && best.score >= min ? { key: 'custom', id: best.id, name: best.name, reason: `${best.name} (своя категория)`, score: best.score, min } : null;
}

module.exports = {
  clean, list, add, remove, toggle, prepare, check, scoresOf, thresholdFor, status, syncSwitch, MODEL, MAX_PER_GUILD, MAX_PROMPTS, STEPS,
  _test: { stop: () => thread.stop(), setEncode: (fn) => { const old = encode; encode = fn; return old; }, forget, modelFile }
};
