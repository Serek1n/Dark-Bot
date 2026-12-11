// The design gallery's form of a new design (web/views/designs/new.ejs).
//  - every colour field and its picker follow each other; a range shows its number;
//  - a bot design: the cards on the right are drawn by the bot from the fields (/designs/draft/<card>.png), asked again
//    a moment after the last change;
//  - a panel theme: the small panel on the right takes the theme's variables at once (the same rules as
//    bot/modules/designs.js: the derived colours, the contrast checks), in the dark or the light version.
(function () {
  var HEX = /^#[0-9a-f]{6}$/i;
  var form = document.querySelector('[data-dz-new]');
  if (!form) return;
  var kind = form.getAttribute('data-dz-new');
  var field = function (name) { return form.querySelector('[name="' + name + '"]'); };
  var hexOf = function (name) { var i = field(name); var s = i ? i.value.trim() : ''; return HEX.test(s) ? s.toLowerCase() : null; };

  // ---- colours: text field ⇄ picker; ranges: the number beside ----
  var changed = function () {};
  Array.prototype.forEach.call(form.querySelectorAll('.look-hex'), function (box) {
    var pick = box.querySelector('[data-hex-pick]'); var text = box.querySelector('input[type=text]');
    pick.addEventListener('input', function () { text.value = pick.value; changed(); });
    text.addEventListener('input', function () { if (HEX.test(text.value.trim())) pick.value = text.value.trim(); changed(); });
  });
  Array.prototype.forEach.call(form.querySelectorAll('input[type=range]'), function (r) {
    var out = form.querySelector('[data-out-for="' + r.name + '"]');
    r.addEventListener('input', function () { if (out) out.textContent = r.value; });
  });

  // ---- pictures (web/views/designs/media-field.ejs): upload, «Мои файлы», remove ----
  var LOCAL = /^\/designs\/media\/[a-f0-9]{20}\.(webp|gif)$/;
  var library = null; // the person's files, asked once
  var loadLibrary = function () {
    library = library || fetch('/designs/media', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).catch(function () { return { files: [] }; });
    return library;
  };
  Array.prototype.forEach.call(form.querySelectorAll('[data-media-field]'), function (box) {
    var input = box.querySelector('[data-media-input]');
    var thumb = box.querySelector('[data-media-thumb]');
    var stateEl = box.querySelector('[data-media-state]');
    var hint = stateEl ? stateEl.textContent : '';
    var file = box.querySelector('[data-media-file]');
    var pick = box.querySelector('[data-media-pick]');
    var clear = box.querySelector('[data-media-clear]');
    var lib = box.querySelector('[data-media-lib]');
    var say = function (text, bad) { if (stateEl) { stateEl.textContent = text; stateEl.classList.toggle('dz-media-bad', Boolean(bad)); } };
    var show = function () {
      var u = input.value.trim();
      thumb.textContent = '';
      if (LOCAL.test(u)) { var img = document.createElement('img'); img.src = u; img.alt = ''; thumb.appendChild(img); } else {
        var s = document.createElement('span'); s.className = 'muted'; s.textContent = u ? 'ссылка' : 'нет'; thumb.appendChild(s);
      }
      if (clear) clear.hidden = !u;
    };
    var set = function (u) {
      input.value = u; show();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    input.addEventListener('input', show);
    if (clear) clear.addEventListener('click', function () { set(''); say(hint); });
    if (file) {
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        if (f.size > 25 * 1024 * 1024) { say('Файл больше 25 МБ — возьмите ролик короче или картинку меньше.', true); file.value = ''; return; }
        say(/^video\//.test(f.type) || /gif$/i.test(f.type) ? 'Загружаем и делаем GIF — это займёт несколько секунд…' : 'Загружаем…');
        fetch('/designs/media', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: f })
          .then(function (r) { return r.json().catch(function () { return { error: r.status === 413 ? 'Сервер не принял файл такого размера.' : r.status === 429 ? 'Слишком много загрузок — подождите минуту.' : 'Не удалось загрузить файл.' }; }); })
          .then(function (j) {
            if (!j.url) throw new Error(j.error || 'Не удалось загрузить файл.');
            library = null; set(j.url);
            say(j.animated ? 'Готово: анимация ' + j.width + ' × ' + j.height + ', кадров: ' + j.frames + '.' : 'Готово: картинка ' + j.width + ' × ' + j.height + '.');
          })
          .catch(function (e) { say(e.message, true); })
          .then(function () { file.value = ''; });
      });
    }
    if (pick && lib) {
      pick.addEventListener('click', function () {
        var open = lib.hidden;
        lib.hidden = !open; pick.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (!open) return;
        lib.textContent = 'Загружаем список…';
        loadLibrary().then(function (j) {
          lib.textContent = '';
          if (!j.files || !j.files.length) { lib.textContent = 'Пока нет файлов — загрузите первый.'; return; }
          j.files.forEach(function (it) {
            var b = document.createElement('button'); b.type = 'button'; b.className = 'dz-media-item';
            b.setAttribute('aria-label', (it.animated ? 'GIF ' : 'Картинка ') + it.width + ' × ' + it.height);
            var img = document.createElement('img'); img.src = it.url; img.alt = ''; img.loading = 'lazy'; b.appendChild(img);
            if (it.animated) { var t = document.createElement('i'); t.textContent = 'GIF'; b.appendChild(t); }
            b.addEventListener('click', function () { set(it.url); lib.hidden = true; pick.setAttribute('aria-expanded', 'false'); say(hint); });
            lib.appendChild(b);
          });
        });
      });
    }
  });

  // ---- «Оформление → Для участников»: the bot's profile on the server, shown as Discord shows it ----
  if (kind === 'banner') {
    var bio = field('bio'); var out = form.querySelector('[data-bio-out]');
    var bannerIn = field('media_banner'); var bannerOut = form.querySelector('[data-banner-out]');
    var syncBio = function () { if (out) out.textContent = bio.value.trim() || out.getAttribute('data-empty'); };
    var syncBanner = function () { var u = bannerIn.value.trim(); if (bannerOut) bannerOut.style.backgroundImage = LOCAL.test(u) ? 'url("' + u + '")' : ''; };
    if (bio) { bio.addEventListener('input', syncBio); syncBio(); }
    if (bannerIn) { bannerIn.addEventListener('input', syncBanner); syncBanner(); }
    return;
  }

  // ---- a bot design: the cards drawn by the bot ----
  if (kind === 'bot') {
    var imgs = form.querySelectorAll('[data-draft]');
    var state = form.querySelector('[data-draft-state]');
    var SKIP = { kind: 1, from: 1, title: 1, description: 1, price: 1 };
    var query = function () {
      var parts = [];
      Array.prototype.forEach.call(form.elements, function (el) {
        if (!el.name || SKIP[el.name] || el.disabled || el.type === 'file') return;
        if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) return;
        parts.push(encodeURIComponent(el.name) + '=' + encodeURIComponent(el.value));
      });
      return parts.join('&');
    };
    // the empty colour fields show the theme's colours in their pickers
    var themeColors = function () {
      var r = form.querySelector('input[name=theme]:checked');
      try { return r ? JSON.parse(r.getAttribute('data-theme-colors')) : {}; } catch (e) { return {}; }
    };
    var MAP = { accent: 'accent', p_bg: 'bg', p_panel: 'panel', p_paper: 'paper', p_fog: 'fog' };
    var syncPickers = function () {
      var t = themeColors();
      Object.keys(MAP).forEach(function (name) {
        var text = field(name); if (!text || text.value.trim()) return;
        var pick = text.parentNode.querySelector('[data-hex-pick]'); if (pick && t[MAP[name]]) pick.value = t[MAP[name]];
      });
    };
    var timer = null; var last = ''; var asked = 0; var urls = {};
    // the form goes as a POST (the cards of the constructor do not fit an address); the picture comes back as a blob
    var redraw = function () {
      var q = query();
      if (q === last) return;
      last = q;
      var n = ++asked;
      if (state) state.textContent = 'Рисуем…';
      var left = imgs.length;
      Array.prototype.forEach.call(imgs, function (img) {
        var card = img.getAttribute('data-draft');
        var done = function () { left -= 1; if (!left && n === asked && state) state.textContent = 'Карточки рисует сам бот — так они выглядят в Discord.'; };
        fetch('/designs/draft/' + card + '.png', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: q })
          .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
          .then(function (b) {
            if (n !== asked) return;
            if (urls[card]) URL.revokeObjectURL(urls[card]);
            urls[card] = URL.createObjectURL(b); img.src = urls[card];
          })
          .catch(function () { /* the picture stays as it was */ })
          .then(done);
      });
    };
    changed = function () { clearTimeout(timer); timer = setTimeout(redraw, 450); };
    form.addEventListener('input', function (e) { if (e.target.name === 'theme') syncPickers(); changed(); });
    form.addEventListener('change', function (e) { if (e.target.name === 'theme') syncPickers(); changed(); });
    syncPickers();
    redraw();
    return;
  }

  // ---- a panel theme: the live panel ----
  var live = form.querySelector('[data-live]');
  var KEYS = ['ink', 'rail', 'panel', 'raised', 'hairline', 'paper', 'fog', 'ember'];
  var STATES = ['success', 'warning', 'danger'];
  var RADII = { sharp: [3, 4, 6], soft: [12, 16, 20], round: [18, 22, 26] };
  var rgb = function (h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; };
  var hex2 = function (n) { var s = Math.round(Math.max(0, Math.min(255, n))).toString(16); return s.length < 2 ? '0' + s : s; };
  var mix = function (a, b, k) { var x = rgb(a); var y = rgb(b); return '#' + hex2(x[0] + (y[0] - x[0]) * k) + hex2(x[1] + (y[1] - x[1]) * k) + hex2(x[2] + (y[2] - x[2]) * k); };
  var rgba = function (c, a) { var x = rgb(c); return 'rgba(' + x[0] + ', ' + x[1] + ', ' + x[2] + ', ' + a + ')'; };
  var lum = function (h) { var c = rgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  var contrast = function (a, b) { var x = lum(a); var y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

  var PIECES = {};
  var piecesEl = form.querySelector('[data-shape-pieces]');
  try { PIECES = piecesEl ? JSON.parse(piecesEl.textContent || '{}') : {}; } catch (e) { PIECES = {}; }
  var shapeOf = function () { var o = {}; Array.prototype.forEach.call(form.querySelectorAll('[data-shape]'), function (sel) { o[sel.getAttribute('data-shape')] = sel.value; }); return o; };
  var setOf = function (prefix) { var o = {}; var ok = true; KEYS.forEach(function (k) { o[k] = hexOf(prefix + k); if (!o[k]) ok = false; }); return ok ? o : null; };
  var varsOf = function (d, dark) {
    var on = contrast('#0e1016', d.ember) >= contrast('#ffffff', d.ember) ? '#0e1016' : '#ffffff';
    return {
      '--ink': d.ink, '--rail': d.rail, '--panel': d.panel, '--panel-raised': d.raised, '--hairline': d.hairline,
      '--hairline-soft': mix(d.hairline, d.panel, 0.45), '--field-border': mix(d.fog, d.panel, dark ? 0.4 : 0.1), '--paper': d.paper, '--fog': d.fog,
      '--fog-dim': mix(d.fog, d.panel, dark ? 0.18 : 0.08), '--ember': d.ember, '--ember-hover': mix(d.ember, dark ? '#ffffff' : '#000000', 0.14),
      '--ember-tint': rgba(d.ember, dark ? 0.16 : 0.12), '--ember-tint-strong': rgba(d.ember, dark ? 0.26 : 0.2), '--on-ember': on, '--bg-input': dark ? d.ink : d.panel
    };
  };
  var check = function (c, dark, prefix, errs) {
    if (contrast(c.paper, c.panel) < 7 || contrast(c.paper, c.ink) < 7) errs[prefix + 'paper'] = 'Текст плохо читается на фоне: нужна контрастность не меньше 7:1';
    if (contrast(c.fog, c.panel) < 4.5) errs[prefix + 'fog'] = 'Второстепенный текст плохо читается на карточках: нужно не меньше 4,5:1';
    if (contrast(c.ember, c.panel) < 3) errs[prefix + 'ember'] = 'Акцент почти не виден на карточках: нужно не меньше 3:1';
    if (dark && contrast(c.ink, '#000000') > 3.5) errs[prefix + 'ink'] = 'Тема панели — тёмная: фон страницы должен быть тёмным';
    if (!dark && contrast(c.ink, '#ffffff') > 1.6) errs[prefix + 'ink'] = 'Светлая тема: фон страницы должен быть светлым';
  };
  var showErrors = function (errs) {
    Array.prototype.forEach.call(form.querySelectorAll('[data-err-for]'), function (el) {
      var k = el.getAttribute('data-err-for'); var msg = errs[k];
      el.hidden = !msg; el.textContent = msg || '';
      var box = el.closest('.dz-color'); if (box) box.classList.toggle('has-error', Boolean(msg));
    });
  };
  var mode = 'dark';
  var lightOn = form.querySelector('[data-light-on]');
  var lightGrid = form.querySelector('[data-light-grid]');
  var applied = [];
  var paint = function () {
    var errs = {};
    var dark = setOf('c_'); var light = lightOn && lightOn.checked ? setOf('l_') : null;
    if (dark) check(dark, true, 'c_', errs);
    STATES.forEach(function (k) { var c = hexOf('c_' + k); if (c && dark && contrast(c, dark.panel) < 3) errs['c_' + k] = 'Цвет почти не виден на карточках: нужно не меньше 3:1'; });
    if (light) check(light, false, 'l_', errs);
    var badHex = function (name) { var i = field(name); if (!i) return; var t = i.value.trim(); if ((t || !i.hasAttribute('data-optional')) && !HEX.test(t)) errs[name] = 'Цвет в виде #rrggbb'; };
    KEYS.forEach(function (k) { badHex('c_' + k); if (lightOn && lightOn.checked) badHex('l_' + k); });
    STATES.forEach(function (k) { badHex('c_' + k); });
    badHex('c_ember2');
    var e2 = hexOf('c_ember2');
    if (e2 && dark && contrast(e2, dark.panel) < 3) errs.c_ember2 = 'Цвет почти не виден на карточках: нужно не меньше 3:1';
    else if (e2 && dark && shapeOf().buttons === 'gradient' && contrast(contrast('#0e1016', dark.ember) >= contrast('#ffffff', dark.ember) ? '#0e1016' : '#ffffff', e2) < 3) errs.c_ember2 = 'Текст кнопок плохо читается на втором акценте: выберите цвет ближе к первому';
    // the error elements of the dark set are named by the plain key on the server
    var shown = {}; Object.keys(errs).forEach(function (k) { shown[k.indexOf('c_') === 0 ? k.slice(2) : k] = errs[k]; });
    showErrors(shown);
    if (!live) return;
    applied.forEach(function (k) { live.style.removeProperty(k); }); applied = [];
    var set = function (vars) { Object.keys(vars).forEach(function (k) { live.style.setProperty(k, vars[k]); applied.push(k); }); };
    var useLight = mode === 'light';
    if (!useLight && dark) {
      set(varsOf(dark, true));
      STATES.forEach(function (k) { var c = hexOf('c_' + k); if (c) { var o = {}; o['--' + k] = c; o['--' + k + '-tint'] = rgba(c, 0.14); set(o); } });
    }
    if (useLight) set(varsOf(light || { ink: '#f4f5f8', rail: '#ffffff', panel: '#ffffff', raised: '#eef0f5', hairline: '#dfe2ea', paper: '#16181d', fog: '#565b6b', ember: '#4338ca' }, false));
    var r = RADII[(field('radius') || {}).value];
    if (r) set({ '--r-control': r[0] + 'px', '--r-container': r[1] + 'px', '--r-modal': r[2] + 'px' });
    var fs = field('font'); var opt = fs && fs.options[fs.selectedIndex]; // the font of the theme: its CSS stack on the option
    var f = opt && opt.getAttribute('data-css');
    if (f) set({ '--font-ui': f, '--font-display': f });
    var hs = field('font_head'); var hopt = hs && hs.options[hs.selectedIndex];
    var fh = hopt && hopt.getAttribute('data-css');
    if (fh) set({ '--font-display': fh });
    set({ '--ember-2': e2 || 'var(--ember)' });
    var shape = shapeOf();
    Object.keys(shape).forEach(function (k) { live.setAttribute('data-shape-' + k, shape[k]); });
    paintMedia();
    paintPage(dark, light, r, f, fh, e2, shape);
  };
  // «Оформление → Тема панели»: the whole page takes the theme at once (its own variables, the page's dark or light
  // version), and the CSS of the field — on this page only, for the person who types it; the saved theme steps aside meanwhile
  var pageLive = form.hasAttribute('data-live-page');
  var root = document.documentElement; var onPage = [];
  var cssLive = null; var shapeLive = null;
  var paintPage = function (dark, light, r, f, fh, e2, shape) {
    if (!pageLive) return;
    var saved = document.getElementById('my-panel-theme'); if (saved) saved.media = 'not all';
    onPage.forEach(function (k) { root.style.removeProperty(k); }); onPage = [];
    var put = function (vars) { Object.keys(vars).forEach(function (k) { root.style.setProperty(k, vars[k]); onPage.push(k); }); };
    var isLight = root.getAttribute('data-theme') === 'light';
    if (!isLight && dark) {
      put(varsOf(dark, true));
      STATES.forEach(function (k) { var c = hexOf('c_' + k); if (c) { var o = {}; o['--' + k] = c; o['--' + k + '-tint'] = rgba(c, 0.14); put(o); } });
    }
    if (isLight && light) put(varsOf(light, false));
    if (r) put({ '--r-control': r[0] + 'px', '--r-container': r[1] + 'px', '--r-modal': r[2] + 'px' });
    if (f) put({ '--font-ui': f, '--font-display': f });
    if (fh) put({ '--font-display': fh });
    if (e2) put({ '--ember-2': e2 });
    // the shape: the same fixed pieces the server writes (shared/panelShape.js), in the same order
    if (!shapeLive) { shapeLive = document.createElement('style'); shapeLive.id = 'dz-shape-live'; document.head.appendChild(shapeLive); }
    shapeLive.textContent = Object.keys(PIECES).map(function (k) { return (PIECES[k] && PIECES[k][shape[k]]) || ''; }).join('') +
      (fh ? 'html:not(#dz-shape) .card h2{font-family:var(--font-display)}' : '');
    var css = field('css');
    if (css) {
      if (!cssLive) { cssLive = document.createElement('style'); cssLive.id = 'dz-css-live'; document.head.appendChild(cssLive); }
      cssLive.textContent = /</.test(css.value) ? '' : css.value; // the server checks it again when it is saved
    }
  };
  // the pictures of the theme on the small panel: the page background (darkened, blurred), see-through cards, the menu
  var liveBg = live && live.querySelector('[data-live-bg]');
  var liveCard = live && live.querySelector('.dz-live-card');
  var liveRail = live && live.querySelector('.dz-live-rail');
  var num = function (name, def) { var i = field(name); var n = i ? Number(i.value) : NaN; return isFinite(n) ? n : def; };
  var shade = function (v, k) { return 'color-mix(in srgb, var(' + v + ') ' + k + '%, transparent)'; };
  var paintMedia = function () {
    if (!live) return;
    var bg = (field('media_bg') || {}).value || ''; var top = (field('media_top') || {}).value || '';
    bg = LOCAL.test(bg) ? bg : ''; top = LOCAL.test(top) ? top : '';
    if (liveBg) {
      var dim = num('media_dim', 55); var blur = num('media_blur', 0);
      liveBg.style.backgroundImage = bg ? 'linear-gradient(' + shade('--ink', dim) + ', ' + shade('--ink', dim) + '), url("' + bg + '")' : '';
      liveBg.style.filter = bg && blur ? 'blur(' + blur + 'px)' : '';
      liveBg.style.inset = bg && blur ? -blur * 2 + 'px' : '';
    }
    if (liveCard) {
      var glass = bg ? num('media_glass', 20) : 0;
      liveCard.style.backgroundColor = glass ? shade('--panel', 100 - glass) : '';
      liveCard.style.backdropFilter = glass ? 'blur(14px)' : '';
    }
    if (liveRail) {
      var td = num('media_topDim', 60);
      liveRail.style.backgroundImage = top ? 'linear-gradient(' + shade('--rail', td) + ', ' + shade('--rail', td) + '), url("' + top + '")' : '';
    }
  };
  changed = paint;
  form.addEventListener('input', paint);
  form.addEventListener('change', paint);
  if (lightOn && lightGrid) lightOn.addEventListener('change', function () { lightGrid.hidden = !lightOn.checked; });
  Array.prototype.forEach.call(form.querySelectorAll('[data-mode]'), function (b) {
    b.addEventListener('click', function () {
      mode = b.getAttribute('data-mode');
      Array.prototype.forEach.call(form.querySelectorAll('[data-mode]'), function (x) { x.classList.toggle('active', x === b); });
      paint();
    });
  });
  paint();
}());
