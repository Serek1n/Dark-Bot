(() => {
  const panel = document.querySelector('[data-mascot]');
  if (!panel) return;
  const dialog = panel.querySelector('dialog');
  const launch = panel.querySelector('[data-mascot-open]');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const sprites = new Map();
  let started = performance.now();
  let greeting = started;
  let frame = 0;

  // Coordinates use the original PNG pixels. The pivots sit at the joints so only the limb moves.
  const poses = {
    wave: {
      tail: { polygon: [[97, 68], [113, 68], [113, 107], [91, 109], [94, 98], [92, 83]], pivot: [95, 101] },
      paw: { polygon: [[25, 72], [38, 72], [47, 77], [50, 86], [51, 96], [49, 100], [36, 100], [25, 97]], pivot: [45, 98] },
      eyes: [[55, 59, 9, 17], [73, 59, 9, 17]]
    },
    guide: {
      tail: { polygon: [[17, 110], [29, 103], [41, 111], [41, 124], [34, 131], [42, 145], [40, 154], [26, 153], [15, 141]], pivot: [38, 149] },
      paw: { polygon: [[116, 128], [122, 122], [130, 116], [147, 112], [147, 137], [133, 152], [115, 152]], pivot: [118, 145] },
      card: { polygon: [[133, 54], [174, 54], [174, 112], [152, 112], [152, 121], [147, 122], [146, 111], [132, 111]], pivot: [153, 89] },
      eyes: [[84, 92, 15, 23], [107, 86, 13, 20]]
    }
  };

  function surface(size) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    return ctx;
  }

  function build(figure) {
    const image = figure.querySelector('img');
    const pose = poses[figure.dataset.duskPose];
    const canvas = figure.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx || !image.naturalWidth) return;
    const size = image.naturalWidth;
    const base = surface(size);
    base.drawImage(image, 0, 0);
    const layers = {};
    for (const key of ['tail', 'paw', 'card']) {
      const part = pose[key];
      if (!part) continue;
      const path = new Path2D();
      part.polygon.forEach(([x, y], i) => i ? path.lineTo(x, y) : path.moveTo(x, y));
      path.closePath();
      const cut = surface(size);
      cut.clip(path);
      cut.drawImage(image, 0, 0);
      layers[key] = { image: cut.canvas, pivot: part.pivot };
      base.globalCompositeOperation = 'destination-out';
      base.fill(path);
    }

    // Isolate only the luminous eye pixels. The dark visor and the guide's eyebrow stay put.
    base.globalCompositeOperation = 'source-over';
    const eyes = pose.eyes.map(([x, y, w, h]) => {
      const pixels = base.getImageData(x, y, w, h);
      const eye = surface(Math.max(w, h));
      const glowing = eye.createImageData(w, h);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const [r, g, b, a] = pixels.data.subarray(i, i + 4);
        if (!a || r < 100 || b < g + 24) continue;
        glowing.data.set([r, g, b, a], i);
        pixels.data.set([25, 17, 32, a], i);
      }
      base.putImageData(pixels, x, y);
      eye.putImageData(glowing, 0, 0);
      return { x, y, w, h, image: eye.canvas };
    });

    canvas.width = canvas.height = size * 2;
    ctx.scale(2, 2);
    ctx.imageSmoothingEnabled = false;
    sprites.set(figure.dataset.duskPose, { ctx, canvas, image, base: base.canvas, size, layers, eyes });
    render();
  }

  function limb(ctx, layer, angle, rise = 0) {
    const [x, y] = layer.pivot;
    ctx.save();
    ctx.translate(x, y + rise);
    ctx.rotate(angle);
    ctx.drawImage(layer.image, -x, -y);
    ctx.restore();
  }

  function draw(sprite, phase, wave, thinking) {
    const { ctx, base, size, layers, eyes } = sprite;
    const sway = Math.sin(phase * 2.2);
    const blinkPhase = phase % 4.7;
    const blink = blinkPhase > 3.8 && blinkPhase < 4.05 ? Math.sin(Math.PI * (blinkPhase - 3.8) / .25) : 0;
    ctx.clearRect(0, 0, size, size);
    limb(ctx, layers.tail, sway * .11);
    ctx.drawImage(base, 0, 0);
    limb(ctx, layers.paw, wave + (layers.card ? sway * (thinking ? .065 : .024) : 0));
    if (layers.card) limb(ctx, layers.card, sway * .04, sway * (thinking ? 4 : 2));
    const blinkHeight = 1 - .9 * blink;
    for (const eye of eyes) {
      ctx.drawImage(eye.image, 0, 0, eye.w, eye.h, eye.x, eye.y + eye.h * (1 - blinkHeight) * .5, eye.w, eye.h * blinkHeight);
    }
  }

  function render(now = performance.now()) {
    cancelAnimationFrame(frame);
    frame = 0;
    let active = false;
    for (const [pose, sprite] of sprites) {
      const animate = !motion.matches && dialog.open === (pose === 'guide');
      if (sprite.canvas.hidden === animate) {
        sprite.canvas.hidden = !animate;
        sprite.image.hidden = animate;
      }
      if (!animate || document.hidden) continue;
      const phase = (now - started) / 1000;
      const hello = (now - greeting) / 1050;
      const wave = pose === 'wave' && hello < 1
        ? -.23 * Math.sin(Math.PI * hello) * Math.sin(4 * Math.PI * hello)
        : 0;
      draw(sprite, phase, wave, dialog.hasAttribute('data-thinking'));
      active = true;
    }
    if (active) frame = requestAnimationFrame(render);
  }

  for (const figure of panel.querySelectorAll('[data-dusk-pose]')) {
    const image = figure.querySelector('img');
    if (image.complete) build(figure);
    else image.addEventListener('load', () => build(figure), { once: true });
  }
  launch.addEventListener('pointerenter', () => { greeting = performance.now(); });
  launch.addEventListener('focus', () => { greeting = performance.now(); });
  launch.addEventListener('click', () => { started = performance.now(); render(); });
  dialog.addEventListener('close', () => { render(); });
  motion.addEventListener('change', () => { render(); });
  document.addEventListener('visibilitychange', () => { render(); });
})();
