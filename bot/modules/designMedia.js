// Pictures, GIFs and short videos for the design gallery (/designs): the background and the decoration of the bot's picture
// cards, the background of a panel theme. Uploaded from the panel and kept by the bot in data/media/designs.
//
// What is stored is never the file that came: a still picture is decoded and drawn anew as WebP (communityMedia.toWebp —
// the same as the catalog's pictures); a GIF, an animated PNG or a video (MP4, WebM, MOV) is decoded by ffmpeg in its own
// process and encoded anew as a GIF — at most MAX_SECONDS, FPS frames a second, MAX_SIDE px on its longer side. A GIF of one
// frame is a still picture. The address is the hash of what is stored: /designs/media/<hash>.<webp|gif>.
//
// Limits: an upload up to MAX_UPLOAD, a stored GIF up to MAX_GIF, a person keeps at most MAX_FILES files and MAX_TOTAL bytes.
// A file a design or a server still uses is not deleted (its owner sees where it is used).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const db = () => require('../../db');
const cm = () => require('./communityMedia');

const DIR = path.resolve(process.env.DESIGN_MEDIA_DIR || path.join(path.dirname(cm().DIR), 'designs'));
const LOCAL = /^\/designs\/media\/([a-f0-9]{20})\.(webp|gif)$/;
const MAX_UPLOAD = 25 * 1024 * 1024;
const MAX_GIF = 10 * 1024 * 1024;
const MAX_FILES = 60;
const MAX_TOTAL = 150 * 1024 * 1024;
const MAX_SECONDS = 8;
const FPS = 15;
const MAX_SIDE = 720;
const FFMPEG_TIMEOUT_MS = 60_000;
/** How an animation is made smaller when its GIF is heavier than MAX_GIF: each step lighter than the one before. */
const GIF_STEPS = [
  {},
  { side: 640, fps: 12, dither: 'none', colors: 160 },
  { side: 480, fps: 10, seconds: 6, dither: 'none', colors: 128 },
  { side: 360, fps: 10, seconds: 5, dither: 'none', colors: 128 }
];

class MediaError extends Error {}

const isLocal = (u) => LOCAL.test(String(u || ''));
const fileOf = (u) => { const m = LOCAL.exec(String(u || '')); return m ? path.join(DIR, `${m[1]}.${m[2]}`) : null; };
const isAnimated = (u) => { const m = LOCAL.exec(String(u || '')); return Boolean(m && m[2] === 'gif'); };
const urlOf = (row) => `/designs/media/${row.hash}.${row.ext}`;
const hashOf = (u) => { const m = LOCAL.exec(String(u || '')); return m ? m[1] : null; };

/** What the file really is, by its first bytes: a still picture, an animation for ffmpeg, or nothing we take. */
function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  const k = cm().kindOf(buf);
  if (k === 'png') {
    const actl = buf.indexOf('acTL'); const idat = buf.indexOf('IDAT');
    return actl > 0 && (idat < 0 || actl < idat) ? 'apng' : 'png';
  }
  if (k === 'webp') return buf.slice(0, 64).indexOf('ANIM') > 0 ? 'awebp' : 'webp';
  if (k) return k; // jpeg, gif
  if (buf.slice(4, 8).toString('latin1') === 'ftyp') return 'video'; // MP4, MOV, M4V
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video'; // WebM, MKV
  return null;
}

/** Runs ffmpeg with these arguments (never a word typed by a person: only our temp files and numbers). */
function ffmpeg(args, timeoutMs = FFMPEG_TIMEOUT_MS) {
  const bin = require('ffmpeg-static');
  return new Promise((resolve, reject) => {
    if (!bin) return reject(new MediaError('На сервере бота нет ffmpeg — анимации сейчас не принимаются.'));
    const p = spawn(bin, ['-hide_banner', '-nostdin', '-v', 'error', '-stats', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => { p.kill('SIGKILL'); }, timeoutMs);
    p.stderr.on('data', (d) => { err = (err + d.toString()).slice(-4000); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      if (signal) return reject(new MediaError('Файл обрабатывается слишком долго — возьмите ролик короче или меньше.'));
      const frames = [...err.matchAll(/frame=\s*(\d+)/g)].map((m) => Number(m[1])).pop() || 0;
      if (code !== 0) return reject(Object.assign(new MediaError('Файл не удалось прочитать — возможно, он повреждён или в неподдерживаемом формате.'), { detail: err.slice(-400) }));
      resolve({ frames, log: err });
    });
  });
}

const tmpName = (ext) => path.join(os.tmpdir(), `dark-media-${process.pid}-${crypto.randomBytes(6).toString('hex')}.${ext}`);
const gifSize = (b) => ({ width: b.readUInt16LE(6), height: b.readUInt16LE(8) });

/**
 * An animation (GIF, APNG or video) encoded anew as a GIF: two passes (a palette of the whole clip, then the frames with
 * it), so nothing is held in memory but one frame at a time. Returns { out, frames, width, height }.
 */
async function toGif(buf, { side = MAX_SIDE, fps = FPS, seconds = MAX_SECONDS, dither = 'bayer:bayer_scale=4', colors = 192 } = {}) {
  const src = tmpName('bin'); const pal = tmpName('png'); const out = tmpName('gif');
  const scale = `fps=${fps},scale=w='min(${side},iw)':h='min(${side},ih)':force_original_aspect_ratio=decrease:flags=lanczos`;
  try {
    await fs.promises.writeFile(src, buf);
    await ffmpeg(['-t', String(seconds), '-i', src, '-an', '-vf', `${scale},palettegen=max_colors=${colors}:stats_mode=diff`, '-frames:v', '1', '-y', pal]);
    const { frames } = await ffmpeg(['-t', String(seconds), '-i', src, '-i', pal, '-an', '-lavfi', `${scale}[x];[x][1:v]paletteuse=dither=${dither}:diff_mode=rectangle`, '-loop', '0', '-y', out]);
    const gif = await fs.promises.readFile(out);
    if (gif.slice(0, 4).toString('latin1') !== 'GIF8') throw new MediaError('Файл не удалось прочитать — возможно, он повреждён.');
    return { out: gif, frames, ...gifSize(gif) };
  } finally {
    for (const f of [src, pal, out]) fs.promises.unlink(f).catch(() => {});
  }
}

/** The person's files and how much they take. */
async function usage(userId) {
  const rows = await db().DesignMedia.findAll({ where: { ownerId: String(userId) }, attributes: ['bytes'] });
  return { files: rows.length, bytes: rows.reduce((s, r) => s + (r.bytes || 0), 0) };
}

/**
 * Stores an upload for this person. Returns { url, animated, width, height, frames, bytes, source }.
 * A file they already have is not counted twice.
 */
async function store(userId, buf) {
  if (!/^\d{15,25}$/.test(String(userId))) throw new MediaError('Войдите через Discord, чтобы загружать файлы.');
  if (!Buffer.isBuffer(buf) || !buf.length) throw new MediaError('Пустой файл.');
  if (buf.length > MAX_UPLOAD) throw new MediaError('Файл больше 25 МБ — возьмите ролик короче или картинку меньше.');
  const kind = sniff(buf);
  if (!kind) throw new MediaError('Этот файл не подходит: нужны PNG, JPEG, WebP, GIF или видео MP4 / WebM / MOV.');
  if (kind === 'awebp') throw new MediaError('Анимированный WebP не поддерживается — сохраните его как GIF или MP4.');
  const have = await usage(userId);
  if (have.files >= MAX_FILES) throw new MediaError(`У вас уже ${MAX_FILES} файлов — удалите ненужные в «Мои файлы».`);
  let out; let ext; let frames = 1; let width = 0; let height = 0;
  const source = kind === 'video' ? 'video' : kind === 'gif' || kind === 'apng' ? 'gif' : 'image';
  if (source !== 'image') {
    let g = null;
    // a lively video easily makes a GIF of 15–30 MB: smaller, fewer frames, shorter — until it fits (cards are ≤ 640 px)
    for (const o of GIF_STEPS) { g = await toGif(buf, o); if (g.frames <= 1 || g.out.length <= MAX_GIF) break; }
    if (g.frames <= 1) { // one frame: a still picture after all
      out = await cm().toWebp(buf).catch(() => null);
      if (!out) throw new MediaError('Файл не удалось прочитать — возможно, он повреждён.');
      ext = 'webp';
    } else {
      if (g.out.length > MAX_GIF) throw new MediaError('Даже уменьшенная анимация тяжелее 10 МБ — обрежьте ролик или уменьшите его.');
      out = g.out; ext = 'gif'; frames = g.frames; width = g.width; height = g.height;
    }
  } else {
    try { out = await cm().toWebp(buf); } catch (e) { throw new MediaError(e.message); }
    ext = 'webp';
  }
  if (ext === 'webp') {
    const { loadImage } = require('@napi-rs/canvas');
    const img = await loadImage(out); width = img.width; height = img.height;
  }
  if (have.bytes + out.length > MAX_TOTAL) throw new MediaError('Место для ваших файлов закончилось (150 МБ) — удалите ненужные в «Мои файлы».');
  const hash = crypto.createHash('sha256').update(out).digest('hex').slice(0, 20);
  await fs.promises.mkdir(DIR, { recursive: true });
  const file = path.join(DIR, `${hash}.${ext}`);
  if (!fs.existsSync(file)) await fs.promises.writeFile(file, out);
  const [row] = await db().DesignMedia.findOrCreate({ where: { hash, ownerId: String(userId) }, defaults: { ext, bytes: out.length, width, height, frames, source } });
  return { url: urlOf(row), animated: row.ext === 'gif', width: row.width, height: row.height, frames: row.frames, bytes: row.bytes, source: row.source };
}

/** The person's files, newest first. */
async function list(userId) {
  const rows = await db().DesignMedia.findAll({ where: { ownerId: String(userId) }, order: [['id', 'DESC']] });
  return rows.map((r) => ({ id: r.id, url: urlOf(r), animated: r.ext === 'gif', width: r.width, height: r.height, frames: r.frames, bytes: r.bytes, source: r.source, createdAt: r.createdAt }));
}

/** Whether this file is the person's own (a design may use only its author's files, or the files of Dark's designs). */
async function owns(userId, url) {
  const hash = hashOf(url);
  if (!hash) return false;
  return Boolean(await db().DesignMedia.findOne({ where: { hash, ownerId: String(userId) }, attributes: ['id'] }));
}

/** Where a file is used: designs (not turned down) and servers' looks. */
async function usedBy(hash) {
  const { Op } = require('sequelize');
  const like = { [Op.like]: `%${hash}%` };
  const [designs, servers] = await Promise.all([
    db().Design.findAll({ where: { data: like, status: { [Op.ne]: 'rejected' } }, attributes: ['id', 'title', 'status'] }),
    db().GuildSettings.count({ where: { appearance: like } })
  ]);
  return { designs: designs.map((d) => ({ id: d.id, title: d.title, status: d.status })), servers };
}

/** Deletes a file of the person's (refused while it is used). */
async function remove(userId, url) {
  const hash = hashOf(url);
  const row = hash && (await db().DesignMedia.findOne({ where: { hash, ownerId: String(userId) } }));
  if (!row) throw new MediaError('Файл не найден.');
  const used = await usedBy(hash);
  if (used.designs.length || used.servers) {
    const where = [used.designs.length ? `дизайны: ${used.designs.map((d) => `«${d.title}»`).join(', ')}` : '', used.servers ? `серверов: ${used.servers}` : ''].filter(Boolean).join('; ');
    throw new MediaError(`Файл используется (${where}) — сначала уберите его оттуда.`);
  }
  await row.destroy();
  await dropFileIfOrphan(hash, row.ext);
  return true;
}

async function dropFileIfOrphan(hash, ext) {
  const left = await db().DesignMedia.count({ where: { hash } });
  if (!left) await fs.promises.unlink(path.join(DIR, `${hash}.${ext}`)).catch(() => {});
}

// ---- the pictures of Dark's own designs (assets/designs, drawn by scripts/design-assets.js) ----
const ASSETS = path.join(__dirname, '..', '..', 'assets', 'designs');
/** Puts an asset into the storage (once) and returns its address; the row has no owner and source «dark». */
async function importAsset(name) {
  if (!/^[a-z0-9-]+\.(gif|webp)$/.test(name)) throw new Error('bad asset name ' + name);
  const buf = await fs.promises.readFile(path.join(ASSETS, name));
  const ext = name.endsWith('.gif') ? 'gif' : 'webp';
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20);
  await fs.promises.mkdir(DIR, { recursive: true });
  const file = path.join(DIR, `${hash}.${ext}`);
  if (!fs.existsSync(file)) await fs.promises.writeFile(file, buf);
  const row = await db().DesignMedia.findOne({ where: { hash, ownerId: null, source: 'dark' } });
  if (!row) {
    let width = 0; let height = 0; let frames = 1;
    if (ext === 'gif') { ({ width, height } = gifSize(buf)); frames = Math.max(2, Math.round(require('./cardMotion').gifDuration(buf) * 12)); } else {
      const img = await require('@napi-rs/canvas').loadImage(buf); width = img.width; height = img.height;
    }
    await db().DesignMedia.create({ hash, ext, ownerId: null, bytes: buf.length, width, height, frames, source: 'dark' });
  }
  return `/designs/media/${hash}.${ext}`;
}
/** A file of Dark's designs: anyone may use it in their own design. */
async function isDark(url) {
  const hash = hashOf(url);
  return Boolean(hash && (await db().DesignMedia.findOne({ where: { hash, ownerId: null, source: 'dark' }, attributes: ['id'] })));
}

/** «Мои данные» → delete: files nobody uses are deleted; the used ones stay without an owner. Returns { deleted, kept }. */
async function eraseOwner(userId) {
  const rows = await db().DesignMedia.findAll({ where: { ownerId: String(userId) } });
  let deleted = 0; let kept = 0;
  for (const r of rows) {
    const used = await usedBy(r.hash);
    if (used.designs.length || used.servers) {
      // one ownerless row per file is enough (it may be Dark's own): the file stays
      if (await db().DesignMedia.findOne({ where: { hash: r.hash, ownerId: null }, attributes: ['id'] })) await r.destroy(); else await r.update({ ownerId: null });
      kept++;
    } else { await r.destroy(); await dropFileIfOrphan(r.hash, r.ext); deleted++; }
  }
  return { deleted, kept };
}

module.exports = {
  DIR, LOCAL, MAX_UPLOAD, MAX_GIF, MAX_FILES, MAX_TOTAL, MAX_SECONDS, MediaError,
  isLocal, fileOf, isAnimated, hashOf, urlOf, sniff, ffmpeg, toGif, usage, list, owns, usedBy, remove, eraseOwner, importAsset, isDark,
  store: (...a) => require('../utils/renderQueue').run(() => store(...a))
};
