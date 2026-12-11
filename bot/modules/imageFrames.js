// «Картинки (ИИ)»: the frames of a moving picture. A GIF, an animated PNG or a video that starts with a harmless frame
// would pass if only that frame were looked at (the picture decoder gives the first frame only), so several frames,
// spread over the whole clip, are taken out by ffmpeg (in its own process, as for the animated cards) and each is looked
// at as a picture of its own. A still picture is just itself.
// Animated WebP: ffmpeg cannot decode it (7.0) — only its first frame is looked at, as before.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : def; };
const MAX_FRAMES = () => num(process.env.IMAGE_MOD_FRAMES, 6, 1, 20); // frames of one clip, the first one included
const MAX_SECONDS = 120; // a longer clip: its first two minutes
const SIDE = 640; // the frames are made smaller: the models look at 224–384 px anyway; the text stays readable
const TIMEOUT_MS = 30_000;

/** What a file is, by its first bytes: 'still' | 'gif' | 'apng' | 'awebp' | 'video' | null (not a picture). Pure. */
function kindOf(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  let k = null;
  try { k = require('./designMedia').sniff(buf); } catch { return null; }
  if (k === 'gif') return require('./cardMotion').gifDuration(buf) > 0 ? 'gif' : 'still';
  if (k === 'apng' || k === 'awebp' || k === 'video') return k;
  return k ? 'still' : null;
}

const tmpName = (ext) => path.join(os.tmpdir(), `dark-frames-${process.pid}-${crypto.randomBytes(6).toString('hex')}.${ext}`);

/** Runs ffmpeg on our own temp files and numbers only. Resolves with its error output. */
function run(args) {
  const bin = require('ffmpeg-static');
  return new Promise((resolve, reject) => {
    if (!bin) return reject(new Error('нет ffmpeg'));
    const p = spawn(bin, ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), TIMEOUT_MS);
    p.stderr.on('data', (d) => { err = (err + d.toString()).slice(-8000); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, err }); });
  });
}

/** The length of a clip in seconds, from ffmpeg's description of the file (0: unknown). Pure on the text. */
function durationIn(text) {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(String(text || ''));
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

/**
 * The frames to look at: [{ buf, frame, t }] — frame 0 is the file itself for a still picture or a GIF (its first frame,
 * at full size, as the bans and the cache know it), then frames spread over the clip (PNG, at most SIDE px). For a video
 * every frame is taken out. On any trouble with ffmpeg: what could be taken (at least the first frame of a picture).
 */
async function framesOf(buf, { max = MAX_FRAMES() } = {}) {
  const kind = kindOf(buf);
  if (!kind) return [];
  const first = kind === 'video' ? [] : [{ buf, frame: 0, t: 0 }];
  if (kind === 'still' || kind === 'awebp' || max <= 1) return first.length ? first : [];
  const src = tmpName('bin'); const dir = tmpName('d');
  try {
    fs.writeFileSync(src, buf);
    fs.mkdirSync(dir);
    let seconds = kind === 'gif' ? require('./cardMotion').gifDuration(buf) : 0;
    if (!seconds) seconds = durationIn((await run(['-i', src])).err); // no output file: ffmpeg only describes the input
    seconds = Math.min(MAX_SECONDS, seconds || 0);
    const want = max; // for a picture its first frame is one of them: taken again small, then dropped (the file itself is used)
    const fps = seconds > 0 ? Math.max(0.01, want / seconds) : 1;
    const scale = `scale=w='min(${SIDE},iw)':h='min(${SIDE},ih)':force_original_aspect_ratio=decrease`;
    const r = await run(['-v', 'error', '-t', String(Math.max(0.1, seconds || MAX_SECONDS)), '-i', src, '-an', '-vf', `fps=${fps.toFixed(4)},${scale}`, '-frames:v', String(want), '-y', path.join(dir, 'f%02d.png')]);
    const files = fs.readdirSync(dir).filter((f) => /^f\d+\.png$/.test(f)).sort();
    if (r.signal && !files.length) return first;
    const step = seconds > 0 ? seconds / want : 1;
    const out = files.map((f, i) => ({ buf: fs.readFileSync(path.join(dir, f)), frame: i, t: Math.round(i * step * 10) / 10 }));
    // a picture: its first frame is the file itself (full size); the others come from ffmpeg
    return kind === 'video' ? out : [...first, ...out.slice(1)];
  } catch {
    return first;
  } finally {
    fs.rm(src, { force: true }, () => {});
    fs.rm(dir, { recursive: true, force: true }, () => {});
  }
}

module.exports = { framesOf, kindOf, durationIn, MAX_FRAMES, SIDE };
