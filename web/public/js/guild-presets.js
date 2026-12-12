// --- The server's own presets («+ Создать пресет»). A bar <div data-preset-scope="automod" data-preset-form="<form id>">
// next to the built-in preset buttons gets the server's presets (a «Свой» badge) and the button that saves the form's
// current values as a new one. Applying one is the usual data-preset button (ui-forms.js): it fills the form, «Сохранить» saves.
// Optional: data-preset-fields="a,b" (only these fields), data-preset-lists="ladder" (CollectionView lists to take whole).
(function () {
  var bars = document.querySelectorAll('[data-preset-scope]');
  if (!bars.length) return;
  var m = /^\/dashboard\/(\d+)/.exec(location.pathname);
  if (!m) return;
  var base = '/dashboard/' + m[1] + '/presets';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>\u0022]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function toast(t, bad) { if (window.darkToast) window.darkToast(t, bad); }
  function post(url, body) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', body: new URLSearchParams(body), headers: { accept: 'application/json', 'x-requested-with': 'fetch' } })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: window.darkFmt('Сервер ответил ошибкой {0}', r.status) }; }); })
      .catch(function () { return { ok: false, error: 'Нет связи с сервером — проверьте интернет и повторите' }; });
  }

  // ---- what the form holds now, as a preset keeps it ----
  function formOf(bar) { return document.getElementById(bar.getAttribute('data-preset-form')) || bar.closest('form'); }
  function listKeys(bar) { return (bar.getAttribute('data-preset-lists') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean); }
  function capture(bar) {
    var form = formOf(bar); var out = {}; if (!form) return out;
    var only = (bar.getAttribute('data-preset-fields') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var lists = listKeys(bar);
    var prefixes = lists.map(function (k) { var cv = document.querySelector('[data-cv="' + k + '"]'); return cv ? (cv.getAttribute('data-cv-prefix') || k) : k; });
    var groups = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      var n = el.name;
      if (!n || el.disabled || el.type === 'hidden' || el.type === 'submit' || el.type === 'button' || el.type === 'file' || el.hasAttribute('data-cv-pick') || /^_/.test(n)) return;
      if (only.length && only.indexOf(n) < 0) return;
      if (/_(\d+|__i__)_/.test(n) && prefixes.some(function (p) { return n.indexOf(p + '_') === 0; })) return;
      if (el.closest('template')) return;
      (groups[n] = groups[n] || []).push(el);
    });
    Object.keys(groups).forEach(function (n) {
      var els = groups[n]; var el = els[0];
      if (el.type === 'checkbox') out[n] = els.length > 1 ? els.filter(function (x) { return x.checked; }).map(function (x) { return x.value; }) : el.checked;
      else if (el.type === 'radio') { var c = els.filter(function (x) { return x.checked; })[0]; out[n] = c ? c.value : ''; }
      else if (el.multiple) out[n] = Array.prototype.filter.call(el.options, function (o) { return o.selected; }).map(function (o) { return o.value; });
      else out[n] = els.length > 1 ? els.map(function (x) { return x.value; }) : el.value;
    });
    if (lists.length) { out.__lists = {}; lists.forEach(function (k) { var cv = window.darkCv && window.darkCv(k); if (cv) out.__lists[k] = cv.get(); }); }
    return out;
  }
  // a readable list of the captured values for the preview of the drawer
  function labelOf(form, name) {
    var el = form.querySelector('[name="' + name + '"]'); if (!el) return name;
    var l = el.id && form.querySelector('label[for="' + el.id + '"]');
    var row = el.closest('.set-row, .fld, label');
    var t = (l && l.textContent) || (row && (row.querySelector('.set-title, label, b') || row).textContent) || name;
    return t.replace(/\s+/g, ' ').trim().slice(0, 60);
  }
  function show(form, name, v) {
    var el = form.querySelector('[name="' + name + '"]');
    if (typeof v === 'boolean') return v ? 'вкл.' : 'выкл.';
    if (Array.isArray(v)) {
      if (el && el.type === 'checkbox') return v.map(function (x) { var b = form.querySelector('[name="' + name + '"][value="' + x + '"]'); var l = b && b.closest('label'); return l ? (l.querySelector('b') || l).textContent.trim() : x; }).join(', ') || '—';
      return v.join(', ') || '—';
    }
    if (el && el.tagName === 'SELECT') { var o = Array.prototype.filter.call(el.options, function (x) { return x.value === v; })[0]; if (o) return o.textContent.trim(); }
    return v === '' ? '—' : String(v);
  }
  function previewHtml(bar, data) {
    var form = formOf(bar); var rows = [];
    Object.keys(data).forEach(function (n) {
      if (n === '__lists') { Object.keys(data.__lists).forEach(function (k) { rows.push('<dt>' + esc(k === 'ladder' ? 'Лестница наказаний' : k === 'reasonPresets' ? 'Шаблоны причин' : 'Список') + '</dt><dd>' + esc(window.darkFmt('{0} зап.', data.__lists[k].length)) + '</dd>'); }); return; }
      rows.push('<dt>' + esc(labelOf(form, n)) + '</dt><dd>' + esc(show(form, n, data[n])) + '</dd>');
    });
    return rows.length ? '<dl class="gp-values">' + rows.slice(0, 40).join('') + (rows.length > 40 ? '<dt>…</dt><dd>' + esc(window.darkFmt('ещё {0}', rows.length - 40)) + '</dd>' : '') + '</dl>' : '<p class="muted">В форме нет значений.</p>';
  }

  // ---- one drawer for creating and renaming ----
  var back = document.createElement('div'); back.className = 'drawer-back'; back.hidden = true;
  var dr = document.createElement('aside'); dr.className = 'drawer gp-drawer'; dr.hidden = true; dr.setAttribute('role', 'dialog'); dr.setAttribute('aria-modal', 'true'); dr.setAttribute('aria-labelledby', 'gpTitle');
  dr.innerHTML = '<div class="drawer-head"><h2 id="gpTitle"></h2><button type="button" class="drawer-close" aria-label="Закрыть"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M5 5L15 15M15 5L5 15"/></svg></button></div>' +
    '<div class="drawer-body"><form class="form-stack gp-form" novalidate data-no-guard><div class="fld"><label for="gpName">Название</label><input id="gpName" name="name" maxlength="64" required autocomplete="off" /></div>' +
    '<div class="fld"><label for="gpDesc">Описание <span class="muted">— необязательно</span></label><input id="gpDesc" name="description" maxlength="200" autocomplete="off" /></div>' +
    '<div class="gp-preview" data-gp-preview></div><div class="set-actions"><button class="btn" type="submit" data-gp-submit></button><button class="btn btn-secondary" type="button" data-gp-cancel>Отмена</button></div></form></div>';
  document.body.appendChild(back); document.body.appendChild(dr);
  var gf = dr.querySelector('form'); var job = null; var from = null;
  function close() { dr.classList.remove('open'); back.classList.remove('open'); document.body.classList.remove('drawer-on'); setTimeout(function () { dr.hidden = true; back.hidden = true; }, 200); job = null; if (from && from.focus) from.focus(); }
  function open(j, btn) {
    job = j; from = btn;
    if (window.darkClearFormErrors) window.darkClearFormErrors(gf);
    dr.querySelector('h2').textContent = j.title;
    gf.elements.name.value = j.name || ''; gf.elements.description.value = j.description || '';
    dr.querySelector('[data-gp-submit]').textContent = j.ok;
    var pv = dr.querySelector('[data-gp-preview]'); pv.hidden = !j.payload;
    if (j.payload) pv.innerHTML = '<h3>Что войдёт в пресет</h3>' + previewHtml(j.bar, j.payload);
    dr.hidden = false; back.hidden = false; document.body.classList.add('drawer-on');
    requestAnimationFrame(function () { dr.classList.add('open'); back.classList.add('open'); });
    setTimeout(function () { gf.elements.name.focus(); gf.elements.name.select(); }, 60);
  }
  dr.querySelector('.drawer-close').addEventListener('click', close);
  dr.querySelector('[data-gp-cancel]').addEventListener('click', close);
  back.addEventListener('click', close);
  document.addEventListener('keydown', function (e) { if (job && e.key === 'Escape') { e.preventDefault(); close(); } });
  gf.addEventListener('submit', function (e) {
    e.preventDefault(); if (!job) return;
    if (window.darkClearFormErrors) window.darkClearFormErrors(gf);
    var name = gf.elements.name.value.trim();
    if (!name) { if (window.darkFormErrors) window.darkFormErrors(gf, 'Укажите название пресета.', { name: 'Укажите название пресета.' }); return; }
    var btn = dr.querySelector('[data-gp-submit]'); btn.disabled = true;
    var j = job;
    j.send({ name: name, description: gf.elements.description.value.trim() }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) { if (window.darkFormErrors) window.darkFormErrors(gf, r.error || 'Не удалось сохранить пресет', r.fieldErrors || {}); else toast(r.error, true); return; }
      toast(r.message || 'Пресет сохранён', false); close(); j.done(r);
    });
  });

  // ---- the bar ----
  bars.forEach(function (bar) {
    var scope = bar.getAttribute('data-preset-scope');
    var own = document.createElement('span'); own.className = 'gp-own'; own.setAttribute('role', 'list'); own.setAttribute('aria-label', 'Свои пресеты');
    var add = document.createElement('button'); add.type = 'button'; add.className = 'btn btn-secondary gp-add'; add.textContent = '+ Создать пресет';
    add.title = 'Сохранить то, что сейчас в форме, как пресет сервера';
    bar.appendChild(own); bar.appendChild(add);
    var list = [];
    function draw() {
      own.innerHTML = list.map(function (p, i) {
        return '<span class="gp-chip" role="listitem" data-gp-id="' + p.id + '"><button type="button" class="btn btn-secondary gp-apply" data-preset="' + esc(JSON.stringify(p.payload)) + '" data-preset-name="' + esc(p.name) + '"' + (bar.getAttribute('data-preset-form') ? ' data-preset-form="' + esc(bar.getAttribute('data-preset-form')) + '"' : '') + (p.description ? ' title="' + esc(p.description) + '"' : '') + '>' + esc(p.name) + ' <span class="badge gp-badge">Свой</span></button>' +
          '<details class="gp-menu"><summary class="btn btn-secondary gp-more" aria-label="' + esc(window.darkFmt('Действия с пресетом «{0}»', p.name)) + '">⋯</summary><div class="gp-pop" role="menu">' +
          '<button type="button" role="menuitem" data-gp-act="update">Обновить из текущей формы</button>' +
          '<button type="button" role="menuitem" data-gp-act="rename">Переименовать</button>' +
          (i > 0 ? '<button type="button" role="menuitem" data-gp-act="up">Сдвинуть раньше</button>' : '') +
          (i < list.length - 1 ? '<button type="button" role="menuitem" data-gp-act="down">Сдвинуть позже</button>' : '') +
          '<button type="button" role="menuitem" class="danger" data-gp-act="delete">Удалить</button></div></details></span>';
      }).join('');
      bar.classList.toggle('gp-has-own', list.length > 0);
      bar.dispatchEvent(new CustomEvent('dark-presets', { bubbles: true, detail: { scope: scope, presets: list } }));
    }
    function load() {
      fetch(base + '?scope=' + encodeURIComponent(scope), { credentials: 'same-origin', headers: { accept: 'application/json' } })
        .then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok) { list = j.presets; draw(); } }).catch(function () { /* the bar stays with the built-in presets */ });
    }
    bar.__gpCapture = function () { return capture(bar); };
    add.addEventListener('click', function () {
      var payload = bar.__gpPayload ? bar.__gpPayload() : capture(bar);
      open({ bar: bar, title: 'Новый пресет', ok: 'Создать пресет', payload: payload,
        send: function (v) { return post(base, { scope: scope, name: v.name, description: v.description, payload: JSON.stringify(payload) }); },
        done: function (r) { list.push(r.preset); draw(); } }, add);
    });
    own.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-gp-act]'); if (!b) return;
      var chip = b.closest('[data-gp-id]'); var id = Number(chip.getAttribute('data-gp-id'));
      var i = list.findIndex(function (p) { return p.id === id; }); var p = list[i];
      var menu = b.closest('details'); if (menu) menu.open = false;
      var act = b.getAttribute('data-gp-act');
      if (act === 'rename') {
        open({ bar: bar, title: 'Переименовать пресет', ok: 'Сохранить', name: p.name, description: p.description,
          send: function (v) { return post(base + '/' + id, { name: v.name, description: v.description }); },
          done: function (r) { list[i] = r.preset; draw(); } }, chip.querySelector('.gp-apply'));
      } else if (act === 'update') {
        var payload = bar.__gpPayload ? bar.__gpPayload() : capture(bar);
        var body = { payload: JSON.stringify(payload) };
        var ask = bar.__gpBeforeUpdate ? bar.__gpBeforeUpdate(p) : Promise.resolve({});
        Promise.resolve(ask).then(function (extra) {
          if (extra === false) return;
          Object.keys(extra || {}).forEach(function (k) { body[k] = extra[k]; });
          post(base + '/' + id, body).then(function (r) { if (!r.ok) return toast(r.error || 'Не удалось обновить пресет', true); list[i] = r.preset; draw(); toast(r.message || 'Пресет обновлён', false); if (bar.__gpAfterUpdate) bar.__gpAfterUpdate(r); });
        });
      } else if (act === 'delete') {
        var go = window.darkConfirm(window.darkFmt('Удалить пресет «{0}»? Сохранённые настройки не изменятся.', p.name), { ok: 'Удалить', danger: true });
        Promise.resolve(go).then(function (yes) {
          if (!yes) return;
          post(base + '/' + id + '/delete', {}).then(function (r) { if (!r.ok) return toast(r.error || 'Не удалось удалить пресет', true); list.splice(i, 1); draw(); toast(r.message, false); });
        });
      } else if (act === 'up' || act === 'down') {
        var j = act === 'up' ? i - 1 : i + 1; var t = list[j]; list[j] = p; list[i] = t; draw();
        post(base + '/reorder', { scope: scope, ids: list.map(function (x) { return x.id; }).join(',') }).then(function (r) { if (!r.ok) toast(r.error || 'Порядок не сохранён', true); });
        var again = own.querySelector('[data-gp-id="' + id + '"] .gp-apply'); if (again) again.focus();
      }
    });
    // a click elsewhere closes an open menu
    document.addEventListener('click', function (e) { own.querySelectorAll('details.gp-menu[open]').forEach(function (d) { if (!d.contains(e.target)) d.open = false; }); });
    load();
  });
})();
