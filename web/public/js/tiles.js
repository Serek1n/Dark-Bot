// «Изменить плитки»: a person's own arrangement of the settings tiles on a page — the order, the wide tiles and the hidden
// ones (bot/modules/tileLayout.js keeps it, web/index.js puts it in #tile-layout). Loaded only when the panel theme shows
// settings as tiles (shared/panelShape.js → «Настройки на страницах»). Tiles move only inside their own card, and the
// rows are really moved in the page, so the keyboard goes through them in the order they are seen. A hidden tile is not
// lost: «Скрытые настройки: N — показать» at the end of its card. Nothing here changes a setting of the server.
(function () {
  'use strict';
  var data = document.getElementById('tile-layout');
  if (!data) return;
  var saved = null;
  try { saved = JSON.parse(data.textContent || 'null'); } catch (e) { saved = null; }

  var sections = [].filter.call(document.querySelectorAll('.set-section'), function (s) { return getComputedStyle(s).display === 'grid'; });
  if (!sections.length) return;

  var rowsOf = function (sec) { return [].filter.call(sec.children, function (el) { return el.classList.contains('set-row'); }); };
  var used = {};
  var keyOf = function (row) {
    if (row.getAttribute('data-tile')) return row.getAttribute('data-tile');
    var f = row.querySelector('[name]'); var k;
    if (f) k = 'n:' + f.getAttribute('name');
    else if (row.querySelector('[id]')) k = 'i:' + row.querySelector('[id]').id;
    else k = 't:' + ((row.querySelector('.set-text label, .set-text .set-title') || row).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (used[k]) { used[k] += 1; k = k + '#' + used[k]; } else used[k] = 1;
    row.setAttribute('data-tile', k);
    return k;
  };
  sections.forEach(function (s) { rowsOf(s).forEach(keyOf); });

  var wide = {}; var hidden = {};
  var vis = function (el, on) { el.hidden = !on; el.style.display = on ? '' : 'none'; };
  var toast = function (t, bad) { if (window.flashToast) window.flashToast(t, bad); };
  var isTile = function (row) { return !row.style.gridColumn && getComputedStyle(row).gridColumnStart === 'auto'; };

  // the saved order: known tiles in their saved order, a tile the page got later stays at its own place
  var order = function (sec, list) {
    var rows = rowsOf(sec); if (rows.length < 2) return;
    var pos = {}; list.forEach(function (k, i) { pos[k] = i; });
    var known = rows.filter(function (r) { return pos[r.getAttribute('data-tile')] !== undefined; })
      .sort(function (a, b) { return pos[a.getAttribute('data-tile')] - pos[b.getAttribute('data-tile')]; });
    var result = known.slice();
    rows.forEach(function (r, i) { if (pos[r.getAttribute('data-tile')] === undefined) result.splice(Math.min(i, result.length), 0, r); });
    var marks = rows.map(function (r) { var m = document.createComment('tile'); sec.insertBefore(m, r); return m; });
    result.forEach(function (r, i) { sec.insertBefore(r, marks[i]); });
    marks.forEach(function (m) { m.parentNode.removeChild(m); });
  };

  var editing = false;
  var paint = function () {
    sections.forEach(function (sec) {
      var n = 0;
      rowsOf(sec).forEach(function (row) {
        var k = row.getAttribute('data-tile');
        row.classList.toggle('tile-wide', !!wide[k]);
        row.style.gridColumn = wide[k] ? '1 / -1' : '';
        var hide = !!hidden[k];
        row.classList.toggle('tile-hidden', hide);
        if (hide) n += 1;
        var show = !hide || editing || sec.classList.contains('tiles-show-hidden') || row.querySelector('[aria-invalid="true"]');
        if (!show && row.getAttribute('data-tile-off') === null) { row.setAttribute('data-tile-off', row.style.display || ''); row.style.display = 'none'; }
        if (show && row.getAttribute('data-tile-off') !== null) { row.style.display = row.getAttribute('data-tile-off'); row.removeAttribute('data-tile-off'); }
        var tools = row.querySelector(':scope > .tile-tools');
        if (tools) {
          tools.querySelector('[data-t="wide"]').setAttribute('aria-pressed', wide[k] ? 'true' : 'false');
          vis(tools.querySelector('[data-t="wide"]'), !!wide[k] || isTile(row));
          tools.querySelector('[data-t="hide"]').setAttribute('aria-pressed', hide ? 'true' : 'false');
          tools.querySelector('[data-t="hide"]').textContent = hide ? 'Показать' : 'Скрыть';
        }
      });
      var note = sec.querySelector(':scope > .tiles-hidden-note');
      if (n && !editing) {
        if (!note) {
          note = document.createElement('button'); note.type = 'button'; note.className = 'tiles-hidden-note';
          var acts = sec.querySelector(':scope > .set-actions');
          sec.insertBefore(note, acts || null);
          note.addEventListener('click', function () { sec.classList.toggle('tiles-show-hidden'); paint(); });
        }
        note.textContent = 'Скрытые настройки: ' + n + ' — ' + (sec.classList.contains('tiles-show-hidden') ? 'спрятать' : 'показать');
      } else if (note) { note.parentNode.removeChild(note); sec.classList.remove('tiles-show-hidden'); }
    });
  };

  if (saved && saved.o) {
    sections.forEach(function (s) { order(s, saved.o); });
    (saved.w || []).forEach(function (k) { wide[k] = true; });
    (saved.h || []).forEach(function (k) { hidden[k] = true; });
  }
  paint();
  // a field the server refused is never left hidden
  document.addEventListener('invalid', function () { paint(); }, true);
  new MutationObserver(function (list) { if (list.some(function (m) { return m.attributeName === 'aria-invalid'; })) paint(); })
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-invalid'] });

  // ---- the bar: «Изменить плитки», and while editing what to do and «Готово» ----
  var bar = document.createElement('div'); bar.className = 'tiles-bar';
  bar.innerHTML = '<button type="button" class="btn btn-secondary btn-sm" data-tb="edit">Изменить плитки</button>' +
    '<span class="tiles-bar-hint" data-tb-edit hidden style="display:none">Перетаскивайте плитки или двигайте стрелками. «Широкая» — плитка на всю строку, «Скрыть» — убрать её вниз карточки. Видите это только вы.</span>' +
    '<span class="tiles-bar-acts" data-tb-edit hidden style="display:none"><button type="button" class="btn btn-secondary btn-sm" data-tb="reset">Вернуть как было</button>' +
    '<button type="button" class="btn btn-secondary btn-sm" data-tb="cancel">Отмена</button><button type="button" class="btn btn-sm" data-tb="done">Готово</button></span>';
  sections[0].parentNode.insertBefore(bar, sections[0]);

  var changed = false; var dragged = null;
  var tools = function (row) {
    var t = document.createElement('div'); t.className = 'tile-tools';
    t.innerHTML = '<span class="tile-grip" aria-hidden="true">⠿</span>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-t="prev" aria-label="Раньше" title="Раньше">←</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-t="next" aria-label="Позже" title="Позже">→</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-t="wide" aria-pressed="false">Широкая</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-t="hide" aria-pressed="false">Скрыть</button>';
    row.appendChild(t);
  };
  var setInert = function (row, on) {
    [].forEach.call(row.children, function (c) { if (!c.classList.contains('tile-tools')) { if (on) c.setAttribute('inert', ''); else c.removeAttribute('inert'); } });
    // room on top for the tools, which lie over the tile (the tile keeps its own layout)
    if (on) { row.setAttribute('data-tile-pad', row.style.paddingTop || ''); row.style.paddingTop = (parseFloat(getComputedStyle(row).paddingTop) || 0) + 48 + 'px'; }
    else if (row.getAttribute('data-tile-pad') !== null) { row.style.paddingTop = row.getAttribute('data-tile-pad'); row.removeAttribute('data-tile-pad'); }
  };
  var enter = function () {
    editing = true; changed = false;
    document.documentElement.classList.add('tiles-editing');
    [].forEach.call(bar.querySelectorAll('[data-tb-edit]'), function (el) { vis(el, true); });
    vis(bar.querySelector('[data-tb="edit"]'), false);
    sections.forEach(function (s) { rowsOf(s).forEach(function (r) { tools(r); setInert(r, true); r.draggable = true; }); });
    paint();
    var first = document.querySelector('.tile-tools button'); if (first) first.focus();
  };
  var leave = function () {
    editing = false;
    document.documentElement.classList.remove('tiles-editing');
    [].forEach.call(bar.querySelectorAll('[data-tb-edit]'), function (el) { vis(el, false); });
    vis(bar.querySelector('[data-tb="edit"]'), true);
    sections.forEach(function (s) { rowsOf(s).forEach(function (r) { var t = r.querySelector(':scope > .tile-tools'); if (t) r.removeChild(t); setInert(r, false); r.draggable = false; r.classList.remove('tile-drag', 'tile-over'); }); });
    paint();
    bar.querySelector('[data-tb="edit"]').focus();
  };
  var post = function (body) {
    body.page = location.pathname;
    return fetch('/me/tiles', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || 'Не сохранилось'); return j; }); });
  };
  var collect = function () {
    var o = []; var w = []; var h = [];
    sections.forEach(function (s) { rowsOf(s).forEach(function (r) { var k = r.getAttribute('data-tile'); o.push(k); if (wide[k]) w.push(k); if (hidden[k]) h.push(k); }); });
    return { o: o, w: w, h: h };
  };

  bar.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tb]'); if (!b) return;
    var what = b.getAttribute('data-tb');
    if (what === 'edit') enter();
    else if (what === 'cancel') { if (changed) location.reload(); else leave(); }
    else if (what === 'done') {
      if (!changed) return leave();
      b.disabled = true;
      post(collect()).then(function () { b.disabled = false; changed = false; leave(); toast('Плитки сохранены — так страница будет выглядеть у вас'); })
        .catch(function (err) { b.disabled = false; toast(err.message, true); });
    } else if (what === 'reset') {
      post({ reset: true }).then(function () { location.reload(); }).catch(function (err) { toast(err.message, true); });
    }
  });

  var move = function (row, dir) {
    var rows = rowsOf(row.parentNode); var i = rows.indexOf(row); var j = i + dir;
    if (j < 0 || j >= rows.length) return;
    row.parentNode.insertBefore(row, dir < 0 ? rows[j] : rows[j].nextSibling);
    changed = true;
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.tile-tools [data-t]'); if (!b || !editing) return;
    var row = b.closest('.set-row'); var k = row.getAttribute('data-tile'); var t = b.getAttribute('data-t');
    if (t === 'prev' || t === 'next') { move(row, t === 'prev' ? -1 : 1); b.focus(); }
    if (t === 'wide') { wide[k] = !wide[k]; changed = true; }
    if (t === 'hide') { hidden[k] = !hidden[k]; changed = true; }
    paint();
  });
  document.addEventListener('keydown', function (e) { if (editing && e.key === 'Escape') bar.querySelector('[data-tb="cancel"]').click(); });

  // dragging with a mouse: only inside the same card
  document.addEventListener('dragstart', function (e) {
    var row = editing && e.target.closest && e.target.closest('.set-section > .set-row'); if (!row) return;
    dragged = row; row.classList.add('tile-drag');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', row.getAttribute('data-tile')); } catch (err) { /* old browsers */ }
  });
  document.addEventListener('dragover', function (e) {
    var row = dragged && e.target.closest && e.target.closest('.set-section > .set-row');
    if (!row || row === dragged || row.parentNode !== dragged.parentNode) return;
    e.preventDefault();
    [].forEach.call(document.querySelectorAll('.tile-over'), function (el) { if (el !== row) el.classList.remove('tile-over'); });
    row.classList.add('tile-over');
  });
  document.addEventListener('drop', function (e) {
    var row = dragged && e.target.closest && e.target.closest('.set-section > .set-row');
    if (!row || row === dragged || row.parentNode !== dragged.parentNode) return;
    e.preventDefault();
    var rows = rowsOf(row.parentNode);
    row.parentNode.insertBefore(dragged, rows.indexOf(dragged) < rows.indexOf(row) ? row.nextSibling : row);
    changed = true; paint();
  });
  document.addEventListener('dragend', function () {
    if (dragged) dragged.classList.remove('tile-drag');
    dragged = null;
    [].forEach.call(document.querySelectorAll('.tile-over'), function (el) { el.classList.remove('tile-over'); });
  });
})();
