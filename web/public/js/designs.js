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

  // ---- a bot design: the cards drawn by the bot ----
  if (kind === 'bot') {
    var imgs = form.querySelectorAll('[data-draft]');
    var state = form.querySelector('[data-draft-state]');
    var SKIP = { kind: 1, from: 1, title: 1, description: 1, price: 1 };
    var query = function () {
      var parts = [];
      Array.prototype.forEach.call(form.elements, function (el) {
        if (!el.name || SKIP[el.name] || el.disabled) return;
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
    var timer = null; var last = '';
    var redraw = function () {
      var q = query();
      if (q === last) return;
      last = q;
      if (state) state.textContent = 'Рисуем…';
      var left = imgs.length;
      Array.prototype.forEach.call(imgs, function (img) {
        var done = function () { left -= 1; if (!left && state) state.textContent = 'Карточки рисует сам бот — так они выглядят в Discord.'; };
        img.onload = done; img.onerror = done;
        img.src = '/designs/draft/' + img.getAttribute('data-draft') + '.png?' + q;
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
  var FONTS = {
    system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
    serif: "Georgia, 'Times New Roman', Times, serif",
    mono: "ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, Consolas, monospace"
  };
  var rgb = function (h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; };
  var hex2 = function (n) { var s = Math.round(Math.max(0, Math.min(255, n))).toString(16); return s.length < 2 ? '0' + s : s; };
  var mix = function (a, b, k) { var x = rgb(a); var y = rgb(b); return '#' + hex2(x[0] + (y[0] - x[0]) * k) + hex2(x[1] + (y[1] - x[1]) * k) + hex2(x[2] + (y[2] - x[2]) * k); };
  var rgba = function (c, a) { var x = rgb(c); return 'rgba(' + x[0] + ', ' + x[1] + ', ' + x[2] + ', ' + a + ')'; };
  var lum = function (h) { var c = rgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  var contrast = function (a, b) { var x = lum(a); var y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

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
    var f = FONTS[(field('font') || {}).value];
    if (f) set({ '--font-ui': f, '--font-display': f });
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
