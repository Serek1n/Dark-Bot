// The card constructor (web/views/partials/card-builder.ejs, bot/modules/cardLayout.js). The cards are kept as one JSON in
// the hidden field «layouts»: { profile: { w, h, items: [...] }, levelUp: …, welcome: …, leave: … } — only the cards made by
// hand. The picture is drawn by the bot on the server (POST <render><kind>.png with the form) a moment after a change; over
// it lie frames of the elements, to choose, drag and resize them. The server checks every value again (cardLayout.clean).
(function () {
  var box = document.querySelector('[data-cb]');
  if (!box) return;
  var form = box.closest('form');
  var $ = function (sel, root) { return (root || box).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || box).querySelectorAll(sel)); };
  var hidden = $('[data-cb-value]');
  var render = box.getAttribute('data-render');
  var KINDS = box.getAttribute('data-kinds').split(',');
  var STARTERS = {};
  try { STARTERS = JSON.parse($('[data-cb-starters]').textContent || '{}'); } catch (e) { STARTERS = {}; }
  var TEMPLATES = {};
  try { TEMPLATES = JSON.parse($('[data-cb-templates]').textContent || '{}'); } catch (e) { TEMPLATES = {}; }
  var SIZES = { profile: [900, 420], levelUp: [900, 260], welcome: [900, 300], leave: [900, 300] };
  var TYPE_TITLES = {};
  $$('[data-cb-add]').forEach(function (b) { TYPE_TITLES[b.getAttribute('data-cb-add')] = b.textContent; });
  var options = function (sel) { return $$('option', $(sel)).map(function (o) { return [o.value, o.textContent]; }); };
  var FONTS = options('[data-cb-fontlist]');
  var TOKENS = options('[data-cb-tokenlist]');
  var HEX = /^#[0-9a-f]{6}$/i;
  var MAX_ITEMS = 60;

  var state = {};
  try { state = JSON.parse(hidden.value || '{}') || {}; } catch (e) { state = {}; }
  var kind = KINDS[0];
  var sel = -1; // the index of the chosen element in the items of the card
  var history = [];

  var layout = function () { return state[kind] || null; };
  var copy = function (o) { return JSON.parse(JSON.stringify(o)); };
  var clamp = function (v, min, max) { v = Math.round(Number(v)); if (!isFinite(v)) v = min; return Math.max(min, Math.min(max, v)); };

  // ---- keeping the field, undo ----
  function save(redraw) {
    hidden.value = JSON.stringify(state);
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
    if (redraw !== false) paint();
  }
  function remember() {
    history.push(JSON.stringify({ state: state, kind: kind, sel: sel }));
    if (history.length > 60) history.shift();
    $('[data-cb-undo]').disabled = false;
  }
  $('[data-cb-undo]').addEventListener('click', function () {
    var last = history.pop(); if (!last) return;
    var s = JSON.parse(last); state = s.state; kind = s.kind; sel = s.sel;
    this.disabled = !history.length;
    save(false); show();
  });

  // ---- the quick preview of the server ----
  var asked = 0; var url = null; var timer = null;
  function fields() {
    var parts = [];
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.disabled || el.type === 'file') return;
      if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) return;
      parts.push(encodeURIComponent(el.name) + '=' + encodeURIComponent(el.value));
    });
    return parts.join('&');
  }
  function paint() {
    clearTimeout(timer);
    timer = setTimeout(draw, 350);
  }
  function draw() {
    if (!layout()) return;
    var n = ++asked; var img = $('[data-cb-img]'); var st = $('[data-cb-state]');
    box.classList.add('is-drawing');
    fetch(render + kind + '.png', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: fields() })
      .then(function (r) {
        if (r.status === 429) throw new Error('Слишком много перерисовок — подождите минуту.');
        if (!r.ok) throw new Error('Бот не смог нарисовать карточку — проверьте элементы.');
        return r.status === 204 ? null : r.blob();
      })
      .then(function (b) {
        if (n !== asked) return;
        if (url) URL.revokeObjectURL(url);
        url = b ? URL.createObjectURL(b) : null;
        if (url) img.src = url; else img.removeAttribute('src');
        st.classList.remove('cb-bad');
      })
      .catch(function (e) { if (n === asked) { st.textContent = e.message; st.classList.add('cb-bad'); } })
      .then(function () { if (n === asked) box.classList.remove('is-drawing'); });
  }
  // the other fields of the form (theme, colours, background) change the picture too
  form.addEventListener('change', function (e) { if (e.target !== hidden && !box.contains(e.target)) paint(); });

  // ---- the cards: tabs, made / built-in ----
  function show() {
    $$('[data-cb-kind]').forEach(function (b) {
      var k = b.getAttribute('data-cb-kind');
      b.setAttribute('aria-selected', k === kind ? 'true' : 'false');
      $('[data-cb-kind-state]', b).textContent = state[k] ? 'своя' : 'встроенная';
      b.classList.toggle('is-own', Boolean(state[k]));
    });
    var L = layout();
    $('[data-cb-off]').hidden = Boolean(L);
    $('[data-cb-on]').hidden = !L;
    showCode();
    if (!L) return;
    if (sel >= L.items.length) sel = -1;
    $('[data-cb-w]').value = L.w; $('[data-cb-h]').value = L.h;
    $('[data-cb-stage]').style.aspectRatio = L.w + ' / ' + L.h;
    frames(); layers(); props(); paint();
  }
  function showCode() { if (codeBox.open) codeText.value = codeOf(); }
  $$('[data-cb-kind]').forEach(function (b) {
    b.addEventListener('click', function () { kind = b.getAttribute('data-cb-kind'); sel = -1; var img = $('[data-cb-img]'); img.removeAttribute('src'); show(); });
  });
  $('.cb-kinds').addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    var tabs = $$('[data-cb-kind]'); var i = tabs.indexOf(document.activeElement); if (i < 0) return;
    var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    next.focus(); next.click(); e.preventDefault();
  });
  $('[data-cb-start]').addEventListener('click', function () {
    remember();
    state[kind] = STARTERS[kind] ? copy(STARTERS[kind]) : { w: SIZES[kind][0], h: SIZES[kind][1], items: [] };
    sel = -1; save(false); show();
  });
  $('[data-cb-blank]').addEventListener('click', function () {
    remember();
    var s = SIZES[kind] || [900, 300];
    state[kind] = { w: s[0], h: s[1], items: [{ type: 'avatar', name: 'Аватар', x: 40, y: Math.round((s[1] - 140) / 2), w: 140, h: 140, opacity: 100, shape: 'theme', radius: 28, ring: null, ringW: 0 },
      { type: 'text', name: 'Имя', x: 210, y: Math.round(s[1] / 2 - 30), w: s[0] - 250, h: 60, opacity: 100, text: '{name}', font: 'manropeBold', size: 48, color: 'paper', align: 'left', valign: 'middle', upper: false, spacing: 0, lineHeight: 120, shadow: 0, shadowColor: 'black' }] };
    sel = 1; save(false); show();
  });
  $('[data-cb-reset]').addEventListener('click', function () {
    window.darkConfirm('Убрать свою карточку и вернуть встроенную? Это можно отменить кнопкой «Отменить».', { ok: 'Убрать' }).then(function (yes) {
      if (!yes) return;
      remember(); delete state[kind]; sel = -1; save(false); show();
    });
  });
  // ---- ready templates: they replace the card of the open kind (undo brings it back) ----
  $$('[data-cb-tpl]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = TEMPLATES[b.getAttribute('data-cb-tpl')]; if (!t || !t[kind]) return;
      var apply = function () {
        remember(); state[kind] = copy(t[kind]); sel = -1; save(false); show();
        say('Шаблон «' + b.textContent + '» применён — меняйте что угодно.');
      };
      if (!layout()) return apply();
      window.darkConfirm('Заменить карточку шаблоном «' + b.textContent + '»? Это можно отменить кнопкой «Отменить».', { ok: 'Заменить', danger: false }).then(function (yes) { if (yes) apply(); });
    });
  });

  // ---- the card as code: copy it to share, paste someone's to take it ----
  var codeBox = $('[data-cb-code]'); var codeText = $('[data-cb-code-text]'); var codeState = $('[data-cb-code-state]');
  function sayCode(text, bad) { codeState.textContent = text; codeState.classList.toggle('cb-bad', Boolean(bad)); }
  function codeOf() { var L = layout(); return L ? JSON.stringify({ kind: kind, w: L.w, h: L.h, items: L.items }) : ''; }
  codeBox.addEventListener('toggle', showCode);
  $('[data-cb-code-copy]').addEventListener('click', function () {
    var text = codeOf();
    if (!text) { sayCode('У этой карточки пока нет своего вида — нечего копировать.', true); return; }
    codeText.value = text; codeText.select();
    var done = function () { sayCode('Код скопирован. Вставьте его там, где нужна такая же карточка.'); };
    var manual = function () { sayCode('Код выделен в поле — скопируйте его сами (Ctrl+C).'); };
    var copied = false;
    try { copied = document.execCommand('copy'); } catch (e) { copied = false; }
    if (copied) done();
    else if (navigator.clipboard && navigator.clipboard.writeText) { manual(); navigator.clipboard.writeText(text).then(done, manual); }
    else manual();
  });
  $('[data-cb-code-apply]').addEventListener('click', function () {
    var raw = String(codeText.value || '').trim(); var o = null;
    try { o = JSON.parse(raw); } catch (e) { o = null; }
    if (o && !Array.isArray(o.items) && o[kind] && typeof o[kind] === 'object') o = o[kind];
    var ok = o && typeof o === 'object' && Array.isArray(o.items) && isFinite(Number(o.w)) && isFinite(Number(o.h)) &&
      o.items.length <= MAX_ITEMS && o.items.every(function (it) { return it && typeof it === 'object' && TYPE_TITLES[it.type]; });
    if (!ok) { sayCode('Это не похоже на код карточки. Скопируйте его целиком кнопкой «Скопировать код».', true); return; }
    var apply = function () {
      remember();
      state[kind] = { w: clamp(o.w, 200, 1400), h: clamp(o.h, 80, 1000), items: copy(o.items) };
      sel = -1; save(false); show();
      sayCode(o.kind && o.kind !== kind ? 'Код взят с другой карточки — проверьте, как она смотрится здесь.' : 'Код применён.');
    };
    if (!layout()) return apply();
    window.darkConfirm('Заменить карточку кодом из поля? Это можно отменить кнопкой «Отменить».', { ok: 'Заменить', danger: false }).then(function (yes) { if (yes) apply(); });
  });

  ['w', 'h'].forEach(function (k) {
    var input = $('[data-cb-' + k + ']');
    input.addEventListener('change', function () {
      var L = layout(); if (!L) return;
      remember();
      L[k] = k === 'w' ? clamp(input.value, 200, 1400) : clamp(input.value, 80, 1000);
      input.value = L[k];
      $('[data-cb-stage]').style.aspectRatio = L.w + ' / ' + L.h;
      frames(); save();
    });
  });

  // ---- new elements ----
  var DEFAULTS = {
    box: { w: 260, h: 120, fill: 'panel', fill2: null, angle: 90, radius: 16, stroke: null, strokeW: 0, shadow: 0 },
    text: { w: 380, h: 56, text: 'Новый текст', font: 'manropeBold', size: 40, color: 'paper', align: 'left', valign: 'top', upper: false, spacing: 0, lineHeight: 120, shadow: 0, shadowColor: 'black' },
    avatar: { w: 140, h: 140, shape: 'theme', radius: 28, ring: 'accent', ringW: 4 },
    bar: { w: 420, h: 16, value: 'xp', fixed: 60, fill: 'accent', fill2: null, track: 'track', radius: 8, segments: 0, gap: 4 },
    ring: { w: 140, h: 140, value: 'xp', fixed: 60, fill: 'accent', fill2: null, track: 'track', width: 10, start: -90, glow: 0 },
    image: { w: 240, h: 135, src: null, fit: 'cover', radius: 0 }
  };
  $$('[data-cb-add]').forEach(function (b) {
    b.addEventListener('click', function () {
      var L = layout(); if (!L) return;
      if (L.items.length >= MAX_ITEMS) { say('На одной карточке — не больше ' + MAX_ITEMS + ' элементов.', true); return; }
      remember();
      var type = b.getAttribute('data-cb-add');
      var it = copy(DEFAULTS[type]); it.type = type; it.opacity = 100;
      it.x = Math.round((L.w - it.w) / 2); it.y = Math.round((L.h - it.h) / 2);
      L.items.push(it); sel = L.items.length - 1;
      save(); frames(); layers(); props();
    });
  });
  function say(text, bad) { var st = $('[data-cb-state]'); st.textContent = text; st.classList.toggle('cb-bad', Boolean(bad)); }

  // ---- the frames over the picture: choose, drag, resize, arrows ----
  var ov = $('[data-cb-ov]');
  function place(el, it, L) {
    el.style.left = (it.x / L.w * 100) + '%'; el.style.top = (it.y / L.h * 100) + '%';
    el.style.width = (it.w / L.w * 100) + '%'; el.style.height = (it.h / L.h * 100) + '%';
  }
  function labelOf(it) { return it.name || (it.type === 'text' ? String(it.text || '').slice(0, 24) : '') || TYPE_TITLES[it.type] || it.type; }
  function frames() {
    var L = layout(); ov.textContent = ''; if (!L) return;
    L.items.forEach(function (it, i) {
      var f = document.createElement('div');
      f.className = 'cb-frame' + (i === sel ? ' is-sel' : '') + (it.hidden ? ' is-hidden' : '') + (it.type === 'image' && !it.src ? ' is-empty' : '');
      f.setAttribute('data-i', i); f.tabIndex = 0; f.setAttribute('role', 'button');
      f.setAttribute('aria-label', labelOf(it) + ': ' + it.x + ', ' + it.y + ', ' + it.w + ' × ' + it.h);
      place(f, it, L);
      if (i === sel) { var h = document.createElement('span'); h.className = 'cb-grip'; h.setAttribute('data-grip', '1'); h.setAttribute('aria-hidden', 'true'); f.appendChild(h); }
      if (it.type === 'image' && !it.src) { var t = document.createElement('span'); t.className = 'cb-frame-t'; t.textContent = 'Картинка не выбрана'; f.appendChild(t); }
      ov.appendChild(f);
    });
  }
  function choose(i) { sel = i; frames(); layers(); props(); var f = ov.querySelector('[data-i="' + i + '"]'); if (f) f.focus({ preventScroll: true }); }
  var drag = null;
  ov.addEventListener('pointerdown', function (e) {
    var f = e.target.closest('.cb-frame');
    if (!f) { if (sel !== -1) { sel = -1; frames(); layers(); props(); } return; }
    var i = Number(f.getAttribute('data-i')); var L = layout(); var it = L.items[i];
    if (i !== sel) choose(i);
    var rect = ov.getBoundingClientRect();
    drag = { i: i, grip: Boolean(e.target.getAttribute('data-grip')), sx: e.clientX, sy: e.clientY, k: L.w / rect.width, x: it.x, y: it.y, w: it.w, h: it.h, moved: false, id: e.pointerId };
    try { ov.setPointerCapture(e.pointerId); } catch (err) { /* old browsers */ }
    e.preventDefault();
  });
  ov.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var L = layout(); var it = L.items[drag.i];
    var dx = (e.clientX - drag.sx) * drag.k; var dy = (e.clientY - drag.sy) * drag.k;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (!drag.moved) { remember(); drag.moved = true; }
    var snap = e.altKey ? 1 : 2;
    var r = function (v) { return Math.round(v / snap) * snap; };
    if (drag.grip) {
      it.w = clamp(r(drag.w + dx), 4, 3000); it.h = clamp(r(drag.h + dy), 4, 3000);
      if (e.shiftKey && (it.type === 'avatar' || it.type === 'ring')) it.h = it.w;
    } else {
      it.x = clamp(r(drag.x + dx), -1500, 3000); it.y = clamp(r(drag.y + dy), -1500, 3000);
      // the centre of the card holds a dragged element a little
      var cx = it.x + it.w / 2; if (Math.abs(cx - L.w / 2) < 6) it.x = Math.round(L.w / 2 - it.w / 2);
      var cy = it.y + it.h / 2; if (Math.abs(cy - L.h / 2) < 6) it.y = Math.round(L.h / 2 - it.h / 2);
    }
    var f = ov.querySelector('[data-i="' + drag.i + '"]'); if (f) place(f, it, L);
    say((drag.grip ? 'Размер: ' + it.w + ' × ' + it.h : 'Место: ' + it.x + ', ' + it.y));
  });
  var drop = function (e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    var moved = drag.moved; drag = null;
    if (moved) { save(); frames(); props(); }
  };
  ov.addEventListener('pointerup', drop);
  ov.addEventListener('pointercancel', drop);
  ov.addEventListener('keydown', function (e) {
    var f = e.target.closest('.cb-frame'); if (!f) return;
    var L = layout(); var i = Number(f.getAttribute('data-i')); var it = L.items[i];
    var step = e.shiftKey ? 10 : 1; var d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) {
      remember(); it.x = clamp(it.x + d[0], -1500, 3000); it.y = clamp(it.y + d[1], -1500, 3000);
      place(f, it, L); say('Место: ' + it.x + ', ' + it.y); save(); props(); e.preventDefault(); return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { remove(i); e.preventDefault(); return; }
    if (e.key === 'Enter' || e.key === ' ') { choose(i); e.preventDefault(); }
  });
  function remove(i) {
    var L = layout(); remember(); L.items.splice(i, 1); sel = -1; save(); frames(); layers(); props();
  }

  // ---- the layers: the order, hide, duplicate, delete ----
  function layers() {
    var L = layout(); var ol = $('[data-cb-layers]'); ol.textContent = ''; if (!L) return;
    if (!L.items.length) { var li0 = document.createElement('li'); li0.className = 'muted cb-small'; li0.textContent = 'Пусто — добавьте элемент кнопками выше.'; ol.appendChild(li0); return; }
    for (var i = L.items.length - 1; i >= 0; i--) {
      var it = L.items[i]; var li = document.createElement('li');
      li.className = 'cb-layer' + (i === sel ? ' is-sel' : '') + (it.hidden ? ' is-hidden' : '');
      var pick = document.createElement('button'); pick.type = 'button'; pick.className = 'cb-layer-name'; pick.setAttribute('data-act', 'pick');
      var small = document.createElement('small'); small.textContent = TYPE_TITLES[it.type] || it.type;
      var b = document.createElement('b'); b.textContent = labelOf(it);
      pick.appendChild(b); pick.appendChild(small);
      li.appendChild(pick);
      [['up', '↑', 'Выше'], ['down', '↓', 'Ниже'], ['hide', it.hidden ? 'Показать' : 'Скрыть', it.hidden ? 'Показать' : 'Скрыть'], ['copy', 'Копия', 'Копия'], ['del', '✕', 'Удалить']].forEach(function (a) {
        var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cb-layer-btn'; btn.setAttribute('data-act', a[0]);
        btn.textContent = a[1]; btn.setAttribute('aria-label', a[2] + ': ' + labelOf(it)); btn.title = a[2];
        if ((a[0] === 'up' && i === L.items.length - 1) || (a[0] === 'down' && i === 0)) btn.disabled = true;
        li.appendChild(btn);
      });
      li.setAttribute('data-i', i);
      ol.appendChild(li);
    }
  }
  $('[data-cb-layers]').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]'); if (!btn) return;
    var L = layout(); var i = Number(btn.closest('[data-i]').getAttribute('data-i')); var act = btn.getAttribute('data-act');
    if (act === 'pick') { choose(i); return; }
    if (act === 'del') { remove(i); return; }
    remember();
    if (act === 'up' && i < L.items.length - 1) { L.items.splice(i + 1, 0, L.items.splice(i, 1)[0]); sel = i + 1; }
    if (act === 'down' && i > 0) { L.items.splice(i - 1, 0, L.items.splice(i, 1)[0]); sel = i - 1; }
    if (act === 'hide') { if (L.items[i].hidden) delete L.items[i].hidden; else L.items[i].hidden = true; }
    if (act === 'copy') {
      if (L.items.length >= MAX_ITEMS) { history.pop(); say('На одной карточке — не больше ' + MAX_ITEMS + ' элементов.', true); return; }
      var c = copy(L.items[i]); c.x += 16; c.y += 16; L.items.splice(i + 1, 0, c); sel = i + 1;
    }
    save(); frames(); layers(); props();
  });

  // ---- the properties of the chosen element ----
  var P = $('[data-cb-props]');
  function row(label, control) {
    var l = document.createElement('label'); l.className = 'cb-field';
    var s = document.createElement('span'); s.textContent = label; l.appendChild(s); l.appendChild(control);
    return l;
  }
  function num(it, key, min, max, step) {
    var i = document.createElement('input'); i.type = 'number'; i.min = min; i.max = max; i.step = step || 1; i.value = it[key];
    i.addEventListener('change', function () { remember(); it[key] = clamp(i.value, min, max); i.value = it[key]; changed(); });
    return i;
  }
  function range(it, key, min, max) {
    var w = document.createElement('span'); w.className = 'cb-range';
    var i = document.createElement('input'); i.type = 'range'; i.min = min; i.max = max; i.value = it[key];
    var o = document.createElement('output'); o.textContent = it[key];
    i.addEventListener('input', function () { o.textContent = i.value; });
    i.addEventListener('change', function () { remember(); it[key] = clamp(i.value, min, max); changed(); });
    w.appendChild(i); w.appendChild(o);
    return w;
  }
  function choice(it, key, list) {
    var s = document.createElement('select');
    list.forEach(function (o) { var op = document.createElement('option'); op.value = o[0]; op.textContent = o[1]; s.appendChild(op); });
    s.value = it[key];
    s.addEventListener('change', function () { remember(); it[key] = s.value; changed(true); });
    return s;
  }
  function check(it, key, label) {
    var l = document.createElement('label'); l.className = 'cb-check';
    var i = document.createElement('input'); i.type = 'checkbox'; i.checked = it[key] === true;
    i.addEventListener('change', function () { remember(); it[key] = i.checked; changed(); });
    l.appendChild(i); var s = document.createElement('span'); s.textContent = label; l.appendChild(s);
    return l;
  }
  // a colour: one of the theme's (it follows the server's theme) or its own #rrggbb; optional ones may be empty
  function colour(it, key, opt) {
    var w = document.createElement('span'); w.className = 'cb-colour';
    var s = document.createElement('select');
    var add = function (v, t) { var op = document.createElement('option'); op.value = v; op.textContent = t; s.appendChild(op); };
    if (opt === 'none') add('none', 'Без заливки'); else if (opt) add('', 'Нет');
    TOKENS.forEach(function (t) { add(t[0], t[1]); });
    add('#', 'Свой цвет…');
    var pick = document.createElement('input'); pick.type = 'color';
    var v = it[key];
    if (HEX.test(String(v || ''))) { s.value = '#'; pick.value = v; } else { s.value = v === null || v === undefined ? '' : v; pick.value = '#808080'; }
    pick.hidden = s.value !== '#';
    s.addEventListener('change', function () {
      remember(); pick.hidden = s.value !== '#';
      it[key] = s.value === '#' ? pick.value : s.value === '' ? null : s.value; changed();
    });
    pick.addEventListener('change', function () { remember(); it[key] = pick.value; changed(); });
    pick.setAttribute('aria-label', 'Свой цвет');
    w.appendChild(s); w.appendChild(pick);
    return w;
  }
  function changed(rebuild) { save(); frames(); layers(); if (rebuild) props(); }
  function group(title) { var h = document.createElement('h4'); h.className = 'cb-group'; h.textContent = title; P.appendChild(h); }
  function grid(list) { var g = document.createElement('div'); g.className = 'cb-grid'; list.forEach(function (x) { g.appendChild(x); }); P.appendChild(g); }

  function props() {
    P.textContent = '';
    var L = layout(); var it = L && L.items[sel];
    var h = document.createElement('h3'); h.textContent = it ? (TYPE_TITLES[it.type] || it.type) : 'Свойства'; P.appendChild(h);
    if (!it) { var p = document.createElement('p'); p.className = 'muted cb-small'; p.textContent = 'Выберите элемент на карточке или в списке слоёв.'; P.appendChild(p); return; }
    var name = document.createElement('input'); name.type = 'text'; name.maxLength = 40; name.value = it.name || ''; name.placeholder = TYPE_TITLES[it.type] || '';
    name.addEventListener('change', function () { remember(); it.name = name.value.trim() || undefined; if (!it.name) delete it.name; save(false); frames(); layers(); });
    P.appendChild(row('Название слоя', name));
    grid([row('X', num(it, 'x', -1500, 3000)), row('Y', num(it, 'y', -1500, 3000)), row('Ширина', num(it, 'w', 1, 3000)), row('Высота', num(it, 'h', 1, 3000))]);
    P.appendChild(row('Непрозрачность', range(it, 'opacity', 0, 100)));
    if (it.type === 'box') {
      group('Заливка');
      grid([row('Цвет', colour(it, 'fill', 'none')), row('Второй цвет — градиент', colour(it, 'fill2', true))]);
      grid([row('Угол градиента', num(it, 'angle', 0, 360, 5)), row('Скругление', num(it, 'radius', 0, 1500))]);
      group('Обводка и тень');
      grid([row('Обводка', colour(it, 'stroke', true)), row('Толщина', num(it, 'strokeW', 0, 60)), row('Тень', num(it, 'shadow', 0, 80))]);
    } else if (it.type === 'text') {
      var ta = document.createElement('textarea'); ta.rows = 3; ta.maxLength = 400; ta.value = it.text || ''; ta.setAttribute('data-cb-text', '1');
      ta.addEventListener('change', function () { remember(); it.text = ta.value; changed(); });
      P.appendChild(row('Текст — переменные вроде {name} ниже', ta));
      grid([row('Шрифт', choice(it, 'font', FONTS)), row('Размер', num(it, 'size', 6, 300)), row('Цвет', colour(it, 'color'))]);
      grid([row('По горизонтали', choice(it, 'align', [['left', 'Слева'], ['center', 'По центру'], ['right', 'Справа']])), row('По вертикали', choice(it, 'valign', [['top', 'Сверху'], ['middle', 'По центру'], ['bottom', 'Снизу']]))]);
      grid([row('Между буквами', num(it, 'spacing', -10, 60)), row('Между строками, %', num(it, 'lineHeight', 80, 250, 5)), row('Тень', num(it, 'shadow', 0, 60)), row('Цвет тени', colour(it, 'shadowColor'))]);
      P.appendChild(check(it, 'upper', 'ЗАГЛАВНЫМИ БУКВАМИ'));
      var note = document.createElement('p'); note.className = 'muted cb-small'; note.textContent = 'Длинный текст переносится по словам и уменьшается, чтобы влезть в рамку.'; P.appendChild(note);
    } else if (it.type === 'avatar') {
      grid([row('Форма', choice(it, 'shape', [['theme', 'Как в теме'], ['circle', 'Круг'], ['rounded', 'Скруглённый'], ['square', 'Квадрат'], ['hexagon', 'Шестиугольник']])), row('Скругление', num(it, 'radius', 0, 1500))]);
      grid([row('Обводка', colour(it, 'ring', true)), row('Толщина обводки', num(it, 'ringW', 0, 60))]);
    } else if (it.type === 'bar' || it.type === 'ring') {
      grid([row('Заполнение', choice(it, 'value', [['xp', 'Опыт участника'], ['fixed', 'Всегда одинаково']])), row('Сколько, % — если одинаково', num(it, 'fixed', 0, 100))]);
      grid([row('Цвет', colour(it, 'fill')), row('Второй цвет — градиент', colour(it, 'fill2', true)), row('Дорожка', colour(it, 'track'))]);
      if (it.type === 'bar') grid([row('Скругление', num(it, 'radius', 0, 1500)), row('Делений — 0 сплошная', num(it, 'segments', 0, 80)), row('Зазор', num(it, 'gap', 0, 40))]);
      else grid([row('Толщина', num(it, 'width', 1, 200)), row('Начало, градусы', num(it, 'start', -360, 360, 5)), row('Свечение', num(it, 'glow', 0, 80))]);
    } else if (it.type === 'image') {
      media(it);
      grid([row('Вписать', choice(it, 'fit', [['cover', 'Заполнить'], ['contain', 'Целиком'], ['stretch', 'Растянуть']])), row('Скругление', num(it, 'radius', 0, 1500))]);
      var n2 = document.createElement('p'); n2.className = 'muted cb-small'; n2.textContent = 'У GIF на карточке — первый кадр. Анимация — у фона и декорации карточек.'; P.appendChild(n2);
    }
    var acts = document.createElement('div'); acts.className = 'cb-acts';
    var del = document.createElement('button'); del.type = 'button'; del.className = 'btn btn-secondary btn-sm'; del.textContent = 'Удалить элемент';
    del.addEventListener('click', function () { remove(sel); });
    acts.appendChild(del); P.appendChild(acts);
  }

  // a picture: upload a file to «Мои файлы» of the design gallery or take one of them (the same store as the design's pictures)
  var library = null;
  function media(it) {
    var w = document.createElement('div'); w.className = 'cb-media';
    var thumb = document.createElement('span'); thumb.className = 'cb-media-thumb';
    if (it.src) { var im = document.createElement('img'); im.src = it.src; im.alt = ''; thumb.appendChild(im); } else thumb.textContent = 'нет';
    var up = document.createElement('label'); up.className = 'btn btn-secondary btn-sm cb-up'; up.textContent = 'Загрузить';
    var file = document.createElement('input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp,image/gif'; up.appendChild(file);
    var mine = document.createElement('button'); mine.type = 'button'; mine.className = 'btn btn-secondary btn-sm'; mine.textContent = 'Мои файлы'; mine.setAttribute('aria-expanded', 'false');
    var lib = document.createElement('div'); lib.className = 'cb-lib'; lib.hidden = true;
    var set = function (u) { remember(); it.src = u; changed(true); };
    file.addEventListener('change', function () {
      var f = file.files && file.files[0]; if (!f) return;
      if (f.size > 25 * 1024 * 1024) { say('Файл больше 25 МБ.', true); return; }
      say('Загружаем…');
      fetch('/designs/media', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: f })
        .then(function (r) { return r.json().catch(function () { return { error: r.status === 413 ? 'Сервер не принял файл такого размера.' : r.status === 429 ? 'Слишком много загрузок — подождите минуту.' : 'Не удалось загрузить файл.' }; }); })
        .then(function (j) { if (!j.url) throw new Error(j.error || 'Не удалось загрузить файл.'); library = null; say('Готово.'); set(j.url); })
        .catch(function (e) { say(e.message, true); });
    });
    mine.addEventListener('click', function () {
      var open = lib.hidden; lib.hidden = !open; mine.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (!open) return;
      lib.textContent = 'Загружаем список…';
      library = library || fetch('/designs/media', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).catch(function () { return { files: [] }; });
      library.then(function (j) {
        lib.textContent = '';
        if (!j.files || !j.files.length) { lib.textContent = 'Пока нет файлов — загрузите первый.'; return; }
        j.files.forEach(function (x) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'cb-lib-item';
          b.setAttribute('aria-label', (x.animated ? 'GIF ' : 'Картинка ') + x.width + ' × ' + x.height);
          var img = document.createElement('img'); img.src = x.url; img.alt = ''; img.loading = 'lazy'; b.appendChild(img);
          b.addEventListener('click', function () { set(x.url); });
          lib.appendChild(b);
        });
      });
    });
    var row1 = document.createElement('div'); row1.className = 'cb-media-row';
    row1.appendChild(thumb); row1.appendChild(up); row1.appendChild(mine);
    w.appendChild(row1); w.appendChild(lib);
    P.appendChild(w);
  }

  // ---- the variables: put into the chosen text ----
  $$('[data-cb-var]').forEach(function (b) {
    b.addEventListener('click', function () {
      var L = layout(); var it = L && L.items[sel];
      var token = '{' + b.getAttribute('data-cb-var') + '}';
      if (!it || it.type !== 'text') { say('Сначала выберите текст на карточке — или добавьте его кнопкой «Текст».', true); return; }
      var ta = P.querySelector('[data-cb-text]');
      remember();
      if (ta) {
        var a = ta.selectionStart || ta.value.length; var z = ta.selectionEnd || a;
        ta.value = ta.value.slice(0, a) + token + ta.value.slice(z);
        it.text = ta.value.slice(0, 400);
      } else it.text = String(it.text || '') + token;
      changed();
      say('Вставлено: ' + token);
    });
  });

  show();
}());
