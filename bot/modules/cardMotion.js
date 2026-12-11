// Animated picture cards: a card whose style has a GIF (from the design gallery, bot/modules/designMedia.js) as its
// background or decoration goes out as a GIF.
//
// The card is drawn as usual (rankCard.js / lookCards.js / welcomeCard.js) with one difference: where the background picture
// would be, the plate stays transparent under its scrim (paintCard notes that «window» — the plate's place, size and corners).
// Here ffmpeg, in its own process, puts the frames of the background under the card: scaled to cover the plate, blurred as
// the style asks, cut to the plate's rounded shape; an animated decoration goes on top. Then one palette for all frames.
//
// The size is kept small, so the card opens at once: at most MAX_WIDTH px wide (Discord shows a picture about 400–550 px
// wide anyway), at most MAX_SECONDS and FPS frames a second, fewer frames for a tall card (a budget of pixels), 128
// colours without dithering (a dither pattern changes from frame to frame and weighs a lot), only the changed rectangle
// of each frame; a GIF heavier than MAX_BYTES is made again with fewer frames and colours. When anything fails
// the caller gets the still card with the first frame drawn under it — a picture is always sent.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const FPS = 10;
const MAX_WIDTH = 640;
const MAX_SECONDS = 6;
const MAX_BYTES = 4 * 1024 * 1024; // well under Discord's 10 MB: a heavier GIF loads too long
const PIXEL_BUDGET = 640 * 400 * 60; // frames × pixels: 6 s of a 640 × 400 card at 10 fps

/** How long one loop of a GIF lasts, in seconds (the sum of its frame delays; 0.1 s for a frame without one). */
function gifDuration(buf) {
  try {
    if (buf.slice(0, 4).toString('latin1') !== 'GIF8') return 0;
    let i = 13;
    if (buf[10] & 0x80) i += 3 * (1 << ((buf[10] & 7) + 1));
    let cs = 0; let frames = 0; let pending = null;
    const skipBlocks = () => { while (i < buf.length && buf[i] !== 0) i += buf[i] + 1; i++; };
    while (i < buf.length) {
      const b = buf[i];
      if (b === 0x3b) break;
      if (b === 0x21) {
        if (buf[i + 1] === 0xf9 && buf[i + 2] === 4) pending = buf.readUInt16LE(i + 4);
        i += 2; skipBlocks();
      } else if (b === 0x2c) {
        const flags = buf[i + 9]; i += 10;
        if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));
        i++; skipBlocks();
        frames++; cs += pending && pending > 1 ? pending : 10; pending = null;
      } else break;
    }
    return frames > 1 ? cs / 100 : 0;
  } catch { return 0; }
}

const tmp = (ext) => path.join(os.tmpdir(), `dark-card-${process.pid}-${crypto.randomBytes(6).toString('hex')}.${ext}`);

/** A white rounded rectangle on black: the shape of the plate, for cutting the background. */
async function maskPng(w, h, r) {
  const { createCanvas } = require('@napi-rs/canvas');
  const c = createCanvas(w, h); const ctx = c.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(0, 0, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); ctx.fill();
  return c.encode('png');
}

/**
 * The finished card (PNG at `scale` ×) with an animated background and / or decoration → a GIF at 1× (at most MAX_WIDTH).
 * hole: the plate in the PNG's pixels { x, y, w, h, r }. bg / decor: GIF files (or null). blur: px at 1×.
 */
async function compose(cardPng, { width, height, scale = 2, hole, bg = null, decor = null, blur = 0, decorOpacity = 100, decorKey = false }) {
  const media = require('./designMedia');
  scale = Math.max(scale, width / MAX_WIDTH); // a wide card is made smaller still
  const W = Math.round(width / scale); const H = Math.round(height / scale);
  const hx = Math.round(hole.x / scale); const hy = Math.round(hole.y / scale);
  const hw = Math.max(2, Math.round(hole.w / scale)); const hh = Math.max(2, Math.round(hole.h / scale));
  const dur = Math.max(gifDuration(bg ? await fs.promises.readFile(bg) : Buffer.alloc(0)), gifDuration(decor ? await fs.promises.readFile(decor) : Buffer.alloc(0)), 0.5);
  const budget = Math.max(6, Math.floor(PIXEL_BUDGET / (W * H)));
  const files = { card: tmp('png'), mask: tmp('png'), out: tmp('gif') };
  try {
    await fs.promises.writeFile(files.card, cardPng);
    await fs.promises.writeFile(files.mask, await maskPng(hw, hh, Math.round(hole.r / scale)));
    for (const [fps, colors] of [[FPS, 128], [8, 96]]) {
      const seconds = Math.min(MAX_SECONDS, dur, budget / fps);
      const args = []; const chains = []; let n = 0;
      const input = (a) => { args.push(...a); return n++; };
      const iCard = input(['-i', files.card]);
      const iMask = input(['-i', files.mask]);
      const iBg = bg ? input(['-ignore_loop', '0', '-t', seconds.toFixed(2), '-i', bg]) : -1;
      const iDecor = decor ? input(['-ignore_loop', '0', '-t', seconds.toFixed(2), '-i', decor]) : -1;
      chains.push(`[${iCard}:v]scale=${W}:${H}:flags=lanczos,format=rgba[card]`);
      // the base: transparent, as long as the clip
      chains.push(`color=c=black@0.0:s=${W}x${H}:r=${fps}:d=${seconds.toFixed(2)},format=rgba[base]`);
      let last = 'base';
      // the plate's shape, for the background and for the decoration (each cut to the rounded corners)
      chains.push(`[${iMask}:v]format=gray${iBg >= 0 && iDecor >= 0 ? ',split[m][m2]' : iBg >= 0 ? '[m]' : '[m2]'}`);
      if (iBg >= 0) {
        const b = Math.max(0, Math.min(12, Math.round(blur)));
        chains.push(`[${iBg}:v]fps=${fps},scale=${hw}:${hh}:force_original_aspect_ratio=increase:flags=bicubic,crop=${hw}:${hh}${b ? `,boxblur=${b}:2` : ''},format=rgba[bgs]`);
        chains.push('[bgs][m]alphamerge[bgm]');
        chains.push(`[${last}][bgm]overlay=${hx}:${hy}:eof_action=repeat[l1]`); last = 'l1';
      }
      chains.push(`[${last}][card]overlay=0:0[l2]`); last = 'l2';
      if (iDecor >= 0) {
        const key = decorKey ? ',colorkey=0x000000:0.22:0.18' : ''; // black → see-through (effects on black)
        const fade = decorOpacity < 100 ? `,colorchannelmixer=aa=${(Math.max(10, decorOpacity) / 100).toFixed(2)}` : '';
        chains.push(`[${iDecor}:v]fps=${fps},scale=${hw}:${hh}:force_original_aspect_ratio=increase:flags=bicubic,crop=${hw}:${hh}${key},format=rgba${fade},split[d1][d2]`);
        // its own transparency times the plate's shape: nothing sticks out of the rounded corners
        chains.push('[d2]alphaextract[da];[da][m2]blend=all_mode=multiply[dm];[d1][dm]alphamerge[dec]');
        chains.push(`[${last}][dec]overlay=${hx}:${hy}:eof_action=repeat[l3]`); last = 'l3';
      }
      chains.push(`[${last}]split[a][b];[a]palettegen=max_colors=${colors}:reserve_transparent=1:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle:alpha_threshold=128`);
      await media.ffmpeg([...args, '-filter_complex', chains.join(';'), '-t', seconds.toFixed(2), '-loop', '0', '-y', files.out], 45_000);
      const gif = await fs.promises.readFile(files.out);
      if (gif.length <= MAX_BYTES) return gif;
    }
    throw new Error('the animated card is too heavy');
  } finally {
    for (const f of Object.values(files)) fs.promises.unlink(f).catch(() => {});
  }
}

const isGif = (buf) => Buffer.isBuffer(buf) && buf.length > 6 && buf.slice(0, 4).toString('latin1') === 'GIF8';
/** The file name of a card for Discord: `name.gif` for an animated card, `name.png` otherwise. */
const fileName = (buf, base) => `${base}.${isGif(buf) ? 'gif' : 'png'}`;
const mimeOf = (buf) => (isGif(buf) ? 'image/gif' : 'image/png');
/** Embeds that show `attachment://base.png`, pointed at `base.gif` when the card came out animated. */
function retarget(embeds, base, buf) {
  if (!isGif(buf) || !Array.isArray(embeds)) return embeds;
  return embeds.map((e) => {
    const j = typeof e?.toJSON === 'function' ? e.toJSON() : { ...e };
    if (j.image && j.image.url === `attachment://${base}.png`) j.image = { ...j.image, url: `attachment://${base}.gif` };
    return j;
  });
}

module.exports = { compose, gifDuration, isGif, fileName, mimeOf, retarget, FPS, MAX_SECONDS, MAX_BYTES, MAX_WIDTH };
