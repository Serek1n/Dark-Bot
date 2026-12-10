// Draws the pictures of Dark's own designs (bot/modules/designs.js → OFFICIAL) into assets/designs: animated backgrounds and
// decorations as seamless GIF loops, still backgrounds as WebP. Everything is drawn here from code — gradients, waves and
// particles with a fixed seed — so the files are ours and the same on every run. Run: node scripts/design-assets.js
// (needs ffmpeg-static). The files are committed; the bot copies them into the gallery's storage when it seeds the designs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createCanvas } = require('@napi-rs/canvas');

const OUT = path.join(__dirname, '..', 'assets', 'designs');
const W = 640; const H = 360;
const FPS = 12;
const TAU = Math.PI * 2;

// a small fixed random: the same pictures on every run
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/** Frames → a looping GIF with one palette (two passes, as designMedia.toGif). */
function gif(name, frames, draw, colors = 160) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dark-assets-'));
  try {
    for (let i = 0; i < frames; i++) {
      const c = createCanvas(W, H);
      draw(c.getContext('2d'), i / frames);
      fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, '0')}.png`), c.toBuffer('image/png'));
    }
    const ff = require('ffmpeg-static');
    const input = ['-framerate', String(FPS), '-i', path.join(dir, 'f%03d.png')];
    execFileSync(ff, ['-v', 'error', '-y', ...input, '-vf', `palettegen=max_colors=${colors}:stats_mode=full`, path.join(dir, 'pal.png')]);
    execFileSync(ff, ['-v', 'error', '-y', ...input, '-i', path.join(dir, 'pal.png'), '-lavfi', '[0:v][1:v]paletteuse=dither=bayer:bayer_scale=4', '-loop', '0', path.join(OUT, name)]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(name, (fs.statSync(path.join(OUT, name)).size / 1024).toFixed(0), 'KB');
}
async function still(name, draw, w = 1280, h = 720) {
  const c = createCanvas(w, h);
  draw(c.getContext('2d'), w, h);
  fs.writeFileSync(path.join(OUT, name), await c.encode('webp', 86));
  console.log(name, (fs.statSync(path.join(OUT, name)).size / 1024).toFixed(0), 'KB');
}

// ---- «Северное сияние»: ribbons of light over a night sky, waving ----
function aurora(ctx, t) {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#050a1a'); sky.addColorStop(1, '#0b1a2a');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  const r = rng(7);
  for (let i = 0; i < 90; i++) { ctx.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.5})`; ctx.fillRect(r() * W, r() * H * 0.7, 1.2, 1.2); }
  ctx.globalCompositeOperation = 'lighter';
  const bands = [['94,240,180', 0.55, 150, 1], ['72,200,255', 0.4, 120, 2], ['170,120,255', 0.3, 190, 1]];
  bands.forEach(([rgb, a, base, k], b) => {
    for (let x = 0; x <= W; x += 4) {
      const y = base + Math.sin(x / 90 + TAU * t * k + b) * 26 + Math.sin(x / 37 - TAU * t + b * 2) * 9;
      const g = ctx.createLinearGradient(0, y - 110, 0, y + 20);
      g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(0.75, `rgba(${rgb},${a * (0.6 + 0.4 * Math.sin(x / 60 + TAU * t + b))})`); g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g; ctx.fillRect(x, y - 110, 4, 130);
    }
  });
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#04080f'; ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 20) ctx.lineTo(x, H - 40 - Math.abs(Math.sin(x * 0.013) * 30) - (x % 60 === 0 ? 14 : 0));
  ctx.lineTo(W, H); ctx.fill();
}

// ---- «Космос»: a starry sky with a nebula, the stars twinkle ----
const STARS = (() => { const r = rng(42); return Array.from({ length: 260 }, () => ({ x: r() * W, y: r() * H, s: 0.6 + r() * 1.6, p: r(), k: 1 + Math.floor(r() * 2), c: r() < 0.15 ? '255,214,170' : r() < 0.3 ? '180,200,255' : '255,255,255' })); })();
function cosmos(ctx, t) {
  ctx.fillStyle = '#07061a'; ctx.fillRect(0, 0, W, H);
  const neb = [[180, 140, 220, '120,80,255'], [470, 230, 200, '255,90,180'], [330, 80, 160, '60,160,255']];
  for (const [x, y, rr, rgb] of neb) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
    g.addColorStop(0, `rgba(${rgb},0.28)`); g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  for (const s of STARS) {
    const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(TAU * (t * s.k + s.p)));
    ctx.fillStyle = `rgba(${s.c},${a.toFixed(3)})`;
    ctx.beginPath(); ctx.arc(s.x, s.y, s.s, 0, TAU); ctx.fill();
    if (s.s > 1.8) { ctx.fillStyle = `rgba(${s.c},${(a * 0.35).toFixed(3)})`; ctx.fillRect(s.x - 5 * a, s.y - 0.4, 10 * a, 0.8); ctx.fillRect(s.x - 0.4, s.y - 5 * a, 0.8, 10 * a); }
  }
}

// ---- «Синтвейв»: a striped sun over a moving neon grid ----
function synth(ctx, t) {
  const horizon = H * 0.56;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#12062b'); sky.addColorStop(0.6, '#3b0d52'); sky.addColorStop(1, '#7a1a5c');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, horizon);
  const cx = W / 2; const cy = horizon - 8; const R = 92;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI, 0); ctx.clip();
  const sun = ctx.createLinearGradient(0, cy - R, 0, cy);
  sun.addColorStop(0, '#ffd36b'); sun.addColorStop(1, '#ff4f9a');
  ctx.fillStyle = sun; ctx.fillRect(cx - R, cy - R, R * 2, R);
  ctx.fillStyle = '#3b0d52';
  for (let i = 0; i < 6; i++) { const y = cy - 6 - i * 13 + ((t * 13) % 13); ctx.fillRect(cx - R, y, R * 2, 2 + i * 0.9); }
  ctx.restore();
  ctx.fillStyle = '#1a0630'; ctx.beginPath(); ctx.moveTo(0, horizon);
  [[0, 40], [70, 18], [140, 46], [210, 24], [260, 38], [380, 30], [450, 52], [520, 20], [580, 40], [640, 28]].forEach(([x, h]) => ctx.lineTo(x, horizon - h));
  ctx.lineTo(W, horizon); ctx.fill();
  ctx.fillStyle = '#0b0218'; ctx.fillRect(0, horizon, W, H - horizon);
  ctx.strokeStyle = 'rgba(255,79,200,0.85)'; ctx.lineWidth = 1.4;
  for (let i = -14; i <= 14; i++) { ctx.beginPath(); ctx.moveTo(cx + i * 18, horizon); ctx.lineTo(cx + i * 120, H); ctx.stroke(); }
  for (let i = 0; i < 10; i++) {
    const z = (i + t) / 10; const y = horizon + (H - horizon) * z * z;
    ctx.globalAlpha = Math.min(1, z * 1.6); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const glow = ctx.createLinearGradient(0, horizon - 10, 0, horizon + 18);
  glow.addColorStop(0, 'rgba(255,79,200,0)'); glow.addColorStop(0.5, 'rgba(255,79,200,0.55)'); glow.addColorStop(1, 'rgba(255,79,200,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, horizon - 10, W, 28);
}

// ---- decorations on black (put on a card with «убрать чёрный фон»): falling snow, rising embers ----
const FLAKES = (() => { const r = rng(11); return Array.from({ length: 130 }, () => ({ x: r() * W, y: r() * H, s: 0.8 + r() * 2.6, v: 1 + Math.floor(r() * 2), w: r() * TAU, a: 0.5 + r() * 0.5 })); })();
function snow(ctx, t) {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  for (const f of FLAKES) {
    const y = (f.y + t * H * f.v) % H; const x = f.x + Math.sin(TAU * t * f.v + f.w) * 10;
    ctx.fillStyle = `rgba(255,255,255,${f.a})`; ctx.beginPath(); ctx.arc(x, y, f.s, 0, TAU); ctx.fill();
  }
}
const EMBERS = (() => { const r = rng(5); return Array.from({ length: 90 }, () => ({ x: r() * W, y: r() * H, s: 0.8 + r() * 2.2, v: 1 + Math.floor(r() * 2), w: r() * TAU, h: r() })); })();
function embers(ctx, t) {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  for (const e of EMBERS) {
    const y = H - ((H - e.y + t * H * e.v) % H); const x = e.x + Math.sin(TAU * t * 2 + e.w) * 14;
    const life = y / H; // brighter near the bottom
    const g = ctx.createRadialGradient(x, y, 0, x, y, e.s * 3);
    g.addColorStop(0, `rgba(255,${180 + Math.round(60 * e.h)},90,${(0.4 + 0.6 * life).toFixed(2)})`); g.addColorStop(1, 'rgba(255,90,20,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, e.s * 3, 0, TAU); ctx.fill();
  }
}

// ---- still backgrounds ----
function frost(ctx, w, h) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#0d1b33'); g.addColorStop(0.55, '#1b3a5e'); g.addColorStop(1, '#2d5f86');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const r = rng(3);
  ctx.strokeStyle = 'rgba(190,225,255,0.10)';
  for (let i = 0; i < 26; i++) { // frost crystals: six thin rays with branches
    const x = r() * w; const y = r() * h; const R = 30 + r() * 90; ctx.lineWidth = 1 + r() * 1.5;
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R); ctx.stroke();
      for (const m of [0.45, 0.7]) { const bx = x + Math.cos(a) * R * m; const by = y + Math.sin(a) * R * m; for (const d of [-0.6, 0.6]) { ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(a + d) * R * 0.22, by + Math.sin(a + d) * R * 0.22); ctx.stroke(); } }
    }
  }
}
function dusk(ctx, w, h) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#1a1030'); g.addColorStop(0.45, '#5a2346'); g.addColorStop(0.7, '#c2563f'); g.addColorStop(1, '#f2a65a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const sun = ctx.createRadialGradient(w * 0.68, h * 0.66, 0, w * 0.68, h * 0.66, h * 0.32);
  sun.addColorStop(0, 'rgba(255,220,150,0.95)'); sun.addColorStop(0.25, 'rgba(255,190,120,0.5)'); sun.addColorStop(1, 'rgba(255,160,90,0)');
  ctx.fillStyle = sun; ctx.fillRect(0, 0, w, h);
  [['#2a1430', 0.62, 70], ['#1c0e22', 0.74, 50], ['#120816', 0.86, 34]].forEach(([c, base, amp], i) => {
    ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h * base - Math.sin(x / (160 + i * 50) + i) * amp - Math.sin(x / 47 + i * 3) * amp * 0.18);
    ctx.lineTo(w, h); ctx.fill();
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  gif('aurora.gif', 36, aurora, 112);
  gif('cosmos.gif', 36, cosmos);
  gif('synth.gif', 24, synth);
  gif('snow.gif', 48, snow, 32);
  gif('embers.gif', 48, embers, 64);
  await still('frost.webp', frost);
  await still('dusk.webp', dusk);
})().catch((e) => { console.error(e); process.exit(1); });
