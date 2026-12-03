// «Оформление»: live previews while the form is edited. The pictures are drawn by the server with the look the form holds
// now (theme, own colours, corners, avatar, XP line, background); the music panel, the replies, polls and moderation are
// mocks in the page. A message is never left without both a picture and a text.
(function () {
  var form = document.querySelector('[data-look-form]');
  if (!form) return;
  var base = form.getAttribute('data-base');
  var THEMES = {};
  try { THEMES = JSON.parse(form.getAttribute('data-themes') || '{}'); } catch (e) { THEMES = {}; }
  var $ = function (sel) { return form.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(form.querySelectorAll(sel)); };
  var val = function (name) { var el = form.querySelector('[name="' + name + '"]'); return el ? el.value : ''; };
  var checked = function (name) { var el = form.querySelector('[name="' + name + '"]:checked'); return el ? el.value : ''; };
  var on = function (name) { var el = form.querySelector('[name="' + name + '"]'); return Boolean(el && el.checked); };
  var HEX = /^#[0-9a-f]{6}$/i;

  // ---- the look the form holds now, as the query of a preview ----
  function lookQuery() {
    var q = [];
    var theme = checked('theme');
    if (theme) {
      q.push('theme=' + encodeURIComponent(theme));
      q.push('accent=' + encodeURIComponent(on('accentOn') ? val('accent').replace('#', '') : ''));
      if (on('paletteOn')) {
        q.push('pal=1');
        ['bg', 'panel', 'paper', 'fog'].forEach(function (k) { var v = val('pal_' + k).trim(); if (HEX.test(v)) q.push('pal_' + k + '=' + v.replace('#', '')); });
      }
    }
    if (checked('card_radius')) {
      q.push('radius=' + checked('card_radius'), 'avatar=' + checked('card_avatarShape'), 'bar=' + checked('card_barStyle'));
      if (checked('card_bg') === 'image' && /^https:\/\//i.test(val('card_bgImageUrl').trim())) q.push('bg=' + encodeURIComponent(val('card_bgImageUrl').trim()));
      q.push('dim=' + val('card_bgDim'), 'blur=' + val('card_bgBlur'), 'wm=' + (on('card_watermark') ? '1' : '0'));
    }
    var metrics = $$('[data-metric]');
    if (metrics.length) q.push('m=' + (metrics.filter(function (m) { return m.checked; }).map(function (m) { return m.getAttribute('data-metric'); }).join('') || '-'));
    var wbg = $('[data-look-wbg]');
    if (wbg && /^https:\/\//i.test(wbg.value.trim())) q.push('wbg=' + encodeURIComponent(wbg.value.trim()));
    return q;
  }
  function setSrc(img, kind) {
    var q = lookQuery();
    var head = form.querySelector('[data-look-headline="' + kind + '"]');
    if (head && head.value.trim()) q.push('headline=' + encodeURIComponent(head.value.trim()));
    var fmt = form.querySelector('[data-look-format="' + kind + '"]:checked');
    if (fmt) q.push('format=' + encodeURIComponent(fmt.value));
    var src = base + '/appearance/preview/' + kind + '.png' + (q.length ? '?' + q.join('&') : '');
    if (img.getAttribute('src') === src) return;
    img.classList.add('is-loading');
    img.onload = img.onerror = function () { img.classList.remove('is-loading'); };
    img.src = src;
  }

  // ---- the showcase of «Палитра и стиль»: one picture or mock at a time ----
  var stage = document.querySelector('[data-stage]');
  var stageKind = 'profile';
  var stageImg = stage && stage.querySelector('[data-stage-img]');
  function showStage(kind) {
    stageKind = kind;
    Array.prototype.forEach.call(stage.querySelectorAll('[data-stage-tab]'), function (b) { b.setAttribute('aria-selected', b.getAttribute('data-stage-tab') === kind ? 'true' : 'false'); });
    var view = kind === 'music' ? 'music' : kind === 'embed' ? 'embed' : 'card';
    Array.prototype.forEach.call(stage.querySelectorAll('[data-stage-view]'), function (v) { v.hidden = v.getAttribute('data-stage-view') !== view; });
    if (view === 'card') setSrc(stageImg, kind);
  }
  if (stage) {
    stage.addEventListener('click', function (e) {
      var tab = e.target.closest('[data-stage-tab]');
      if (tab) { showStage(tab.getAttribute('data-stage-tab')); return; }
      var light = e.target.closest('[data-stage-light]');
      if (light) {
        var lit = light.getAttribute('aria-pressed') !== 'true';
        light.setAttribute('aria-pressed', lit ? 'true' : 'false');
        stage.classList.toggle('is-light', lit);
      }
    });
    // arrows move between the tabs of the showcase
    stage.querySelector('.ls-tabs').addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var tabs = Array.prototype.slice.call(stage.querySelectorAll('[data-stage-tab]'));
      var i = tabs.indexOf(document.activeElement); if (i < 0) return;
      var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next.focus(); showStage(next.getAttribute('data-stage-tab')); e.preventDefault();
    });
  }

  var timer = null;
  function refresh(only) {
    clearTimeout(timer);
    timer = setTimeout(function () {
      $$('[data-look-preview]').forEach(function (img) {
        var kind = img.getAttribute('data-look-preview');
        if (!only || only === kind) setSrc(img, kind);
      });
      if (stage && stageImg && !stageImg.closest('[hidden]')) setSrc(stageImg, stageKind);
      paintMocks();
    }, 250);
  }

  // ---- colours: the accent, own colours of the cards, their contrast ----
  function currentColors() {
    var t = THEMES[checked('theme')] || THEMES.dark || {};
    var c = { accent: on('accentOn') ? val('accent') : t.accent, bg: t.bg, panel: t.panel, paper: t.paper, fog: t.fog };
    if (on('paletteOn')) ['bg', 'panel', 'paper', 'fog'].forEach(function (k) { var v = val('pal_' + k).trim(); if (HEX.test(v)) c[k] = v; });
    return c;
  }
  function lum(hex) {
    var c = [1, 3, 5].map(function (i) { var v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) { var x = lum(a); var y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function paintMocks() {
    var c = currentColors();
    // the showcase's message mocks take the accent and the replies' own colours
    $$('[data-dc-kind]').forEach(function (e) {
      var kind = e.getAttribute('data-dc-kind');
      var own = { info: val('status_info'), success: val('status_success'), warning: val('status_warning'), danger: val('status_danger') }[kind] || '';
      var ph = (form.querySelector('[name="status_' + kind + '"]') || {}).placeholder || c.accent;
      e.style.setProperty('--dc-ac', HEX.test(own.trim()) ? own.trim() : kind === 'info' ? c.accent : ph);
    });
    $$('[data-dc-foot]').forEach(function (f) { var t = val('msg_footer').trim(); f.textContent = t; f.hidden = !t; });
    $$('[data-dc-ok]').forEach(function (s) { s.textContent = val('msg_emojiSuccess'); });
    $$('[data-dc-err]').forEach(function (s) { s.textContent = val('msg_emojiError'); });
    var music = $$('[data-dc-music]');
    music.forEach(function (m) {
      var themed = form.querySelector('[data-mp="theme"]') ? on('musicPanel_themeColor') : null;
      if (themed === null) { if (checked('theme')) m.style.setProperty('--dc-ac', c.accent); return; }
      m.style.setProperty('--dc-ac', themed ? m.getAttribute('data-theme-accent') : '#e3a857');
    });
    // the contrast of the card's text on its background
    var note = $('[data-contrast]');
    if (note && c.bg && c.paper) {
      var k = contrast(c.paper, c.bg); var kf = contrast(c.fog, c.bg);
      var msgs = [];
      if (k < 4.5) msgs.push('Текст и фон почти сливаются (контраст ' + k.toFixed(1) + ' из 4.5) — бот возьмёт более читаемый цвет текста.');
      else if (kf < 3) msgs.push('Подписи плохо видны на фоне (контраст ' + kf.toFixed(1) + ') — бот смешает их с цветом текста.');
      if (checked('card_bg') === 'image' && Number(val('card_bgDim')) < 30) msgs.push('На яркой картинке текст читается хуже — прибавьте затемнение.');
      note.textContent = msgs.join(' ');
      note.hidden = !msgs.length;
    }
  }

  // a hex field and its colour picker follow each other
  $$('.look-hex').forEach(function (box) {
    var pick = box.querySelector('[data-hex-pick]'); var text = box.querySelector('[data-hex]');
    var sync = function () { var v = text.value.trim(); pick.value = HEX.test(v) ? v : text.placeholder; };
    pick.addEventListener('input', function () { text.value = pick.value; text.dispatchEvent(new Event('input', { bubbles: true })); text.dispatchEvent(new Event('change', { bubbles: true })); });
    text.addEventListener('input', sync);
    box.querySelector('[data-hex-pick]').tabIndex = -1;
    sync();
  });
  // the sliders show their value
  $$('[data-range]').forEach(function (r) {
    var out = r.parentNode.querySelector('[data-range-out]');
    r.addEventListener('input', function () { if (out) out.textContent = r.value + r.getAttribute('data-range'); });
  });

  // ---- what changes what ----
  var accentOn = $('[data-accent-on]'); var accentBox = $('[data-accent-box]');
  var accent = $('[data-accent]'); var hex = $('[data-accent-hex]');
  var palOn = $('[data-palette-on]'); var palBox = $('[data-palette-box]');
  var bgBox = $('[data-bg-box]');
  form.addEventListener('change', function (e) {
    var t = e.target;
    if (t.getAttribute && t.getAttribute('data-look-format')) { refresh(t.getAttribute('data-look-format')); return; }
    if (t === accentOn && accentBox) accentBox.hidden = !accentOn.checked;
    if (t === palOn && palBox) palBox.hidden = !palOn.checked;
    if (t.name === 'card_bg' && bgBox) bgBox.hidden = t.value !== 'image';
    if (t.name === 'theme') { // the placeholders of own colours show the new theme's colours
      var th = THEMES[t.value] || {};
      ['bg', 'panel', 'paper', 'fog'].forEach(function (k) { var f = form.querySelector('[name="pal_' + k + '"]'); if (f && th[k]) { f.placeholder = th[k]; f.dispatchEvent(new Event('input', { bubbles: true })); } });
    }
    refresh();
  });
  form.addEventListener('input', function (e) {
    var t = e.target;
    if (t === accent && hex) hex.textContent = accent.value;
    if (t.matches && t.matches('[data-look-headline]')) { refresh(t.getAttribute('data-look-headline')); return; }
    if (t.type === 'range' || t.matches('[data-hex], [data-accent], [name="card_bgImageUrl"], [data-look-wbg]')) refresh();
    else paintMocks();
  });

  // a picture, a text or both — never neither: unticking the last one ticks the other
  $$('[data-look-parts]').forEach(function (box) {
    var boxes = box.querySelectorAll('input[type="checkbox"]');
    var hint = box.parentNode.querySelector('[data-look-hint]');
    Array.prototype.forEach.call(boxes, function (cb) {
      cb.addEventListener('change', function () {
        var any = Array.prototype.some.call(boxes, function (x) { return x.checked; });
        if (!any) {
          var other = Array.prototype.find.call(boxes, function (x) { return x !== cb; });
          if (other) other.checked = true;
          if (hint) { hint.classList.remove('is-flash'); void hint.offsetWidth; hint.classList.add('is-flash'); }
        }
      });
    });
  });

  // the room panel mock follows the switches and the texts
  var mock = $('[data-vp-mock]');
  if (mock) {
    var get = function (n) { return form.querySelector('[name="' + n + '"]'); };
    var syncVp = function () {
      mock.classList.toggle('own', get('voicePanel_card').checked);
      Array.prototype.forEach.call(mock.querySelectorAll('[data-vp-line]'), function (l) { l.hidden = !get('voicePanel_text').checked; });
      Array.prototype.forEach.call(mock.querySelectorAll('[data-vp-btns]'), function (b) { b.classList.toggle('labels', get('voicePanel_labels').checked); });
      var title = get('voicePanel_headline'); var intro = get('voicePanel_intro');
      mock.querySelector('[data-vp-title]').textContent = title.value.trim() || title.placeholder;
      mock.querySelector('[data-vp-intro]').textContent = intro.value.trim() || intro.placeholder;
    };
    form.addEventListener('change', syncVp);
    form.addEventListener('input', syncVp);
  }

  // the music panel mock: requester, cover, rows of the queue
  var mp = $('[data-mp="rows"]');
  if (mp) {
    var syncMp = function () {
      var m = $('[data-dc-music]');
      var styleOn = form.querySelector('input[name="musicPanel_style"]:checked');
      var compact = Boolean(styleOn && styleOn.value === 'v2_compact');
      var rows = Math.max(0, Math.min(10, parseInt(mp.value, 10) || 0));
      if (compact) rows = Math.min(2, rows);
      m.querySelector('[data-mp-card]').classList.toggle('is-compact', compact);
      m.querySelector('[data-mp-requester]').hidden = !on('musicPanel_showRequester');
      m.querySelector('[data-mp-cover]').hidden = compact || !on('musicPanel_showCover');
      m.querySelector('[data-mp-source]').hidden = compact;
      m.querySelector('[data-mp-queue]').hidden = rows === 0;
      m.querySelector('[data-mp-count]').hidden = rows > 0;
      Array.prototype.forEach.call(m.querySelectorAll('[data-mp-row]'), function (r) { r.hidden = Number(r.getAttribute('data-mp-row')) > rows; });
      m.querySelector('[data-mp-more]').textContent = '…и ещё ' + (12 - rows) + ' треков';
      m.querySelector('[data-mp-more]').hidden = rows >= 12;
    };
    form.addEventListener('change', syncMp);
    form.addEventListener('input', syncMp);
    syncMp();
  }

  // polls: the colour of the results and the bar's symbols
  var pollMock = $('[data-poll-mock]');
  if (pollMock) {
    var syncPoll = function () {
      var full = val('polls_barFull') || '█'; var empty = val('polls_barEmpty') || '░';
      Array.prototype.forEach.call(pollMock.querySelectorAll('[data-poll-bar]'), function (b) { var n = Number(b.getAttribute('data-poll-bar')); b.textContent = full.repeat(n) + empty.repeat(10 - n); });
      var c = val('polls_resultColor').trim();
      pollMock.style.setProperty('--dc-ac', HEX.test(c) ? c : '#2b2d31');
    };
    form.addEventListener('input', syncPoll);
    form.addEventListener('change', syncPoll);
  }

  // moderation: the view of a case and of a DM, in the colour of a mute
  var modMock = $('[data-mod-mock]');
  if (modMock) {
    var syncMod = function () {
      var cs = checked('mod_caseStyle'); var dm = checked('mod_dmStyle');
      Array.prototype.forEach.call(modMock.querySelectorAll('[data-mod-sample]'), function (s) { s.hidden = s.getAttribute('data-mod-sample') !== cs; });
      Array.prototype.forEach.call(modMock.querySelectorAll('[data-mod-dm-sample]'), function (s) { s.hidden = s.getAttribute('data-mod-dm-sample') !== dm; });
      var c = val('mod_color_mute').trim();
      Array.prototype.forEach.call(modMock.querySelectorAll('.dc-embed'), function (e) { e.style.setProperty('--dc-ac', HEX.test(c) ? c : form.querySelector('[name="mod_color_mute"]').placeholder); });
    };
    form.addEventListener('input', syncMod);
    form.addEventListener('change', syncMod);
  }

  paintMocks();
})();
