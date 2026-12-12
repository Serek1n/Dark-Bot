// CollectionView: one way to show and edit a list of a settings form (partials/cv-head.ejs).
//   [data-cv="<key>"]            the list; data-cv-prefix — the field names' prefix (prefix_<i>_field), data-cv-max
//   [data-cv-items]              where the items are (a tbody or a div); each item is [data-cv-item]
//   template[data-cv-template]   a new item: «__i__» stands for its number
//   [data-cv-cols]               JSON [{ f, t, num? }]: the columns of the compact preview (f: the field after prefix_<i>_)
// «Превью (компактно)» hides every control and shows a short table: sorting by a click on a column (▲/▼) and a search.
// «Редактирование» shows the controls: add, remove (with «Вернуть» until saved), duplicate, ↑/↓, drag by ⋮⋮, select
// several and remove them. The choice is kept per list (dark-cv-<key>). Every change renumbers the names in the order on
// screen, so the server gets the list as it is seen; it also marks the form as edited (the save bar shows up).
(function () {
  var lists = document.querySelectorAll('[data-cv]');
  if (!lists.length) return;
  function store(k, v) { try { if (v === undefined) return localStorage.getItem('dark-cv-' + k); localStorage.setItem('dark-cv-' + k, v); } catch (e) { return null; } return null; }
  function esc(s) { return String(s).replace(/[&<>\u0022]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  lists.forEach(function (cv) {
    var key = cv.getAttribute('data-cv');
    var prefix = cv.getAttribute('data-cv-prefix') || key;
    var max = Number(cv.getAttribute('data-cv-max')) || 0;
    var box = cv.querySelector('[data-cv-items]');
    var tpl = cv.querySelector('template[data-cv-template]');
    var cols = []; try { cols = JSON.parse(cv.getAttribute('data-cv-cols') || '[]'); } catch (e) { cols = []; }
    var pv = cv.querySelector('[data-cv-preview]');
    var count = cv.querySelector('[data-cv-count]');
    var search = cv.querySelector('[data-cv-search]');
    var addBtn = cv.querySelector('[data-cv-add]');
    var bulk = cv.querySelector('[data-cv-bulk]');
    var form = cv.closest('form');
    var sort = { f: null, dir: 1 };
    var re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_(\\d+|__i__)_');

    function items(all) { return Array.prototype.filter.call(box.children, function (x) { return x.hasAttribute('data-cv-item') && (all || !x.classList.contains('cv-removed')); }); }
    function touched() { if (form) form.dispatchEvent(new Event('change', { bubbles: true })); }
    function renumber() {
      items(true).forEach(function (it, i) {
        it.querySelectorAll('[name]').forEach(function (el) { el.name = el.name.replace(re, prefix + '_' + i + '_'); });
        it.querySelectorAll('[id]').forEach(function (el) { if (re.test(el.id)) { var old = el.id; el.id = el.id.replace(re, prefix + '_' + i + '_'); var l = it.querySelector('label[for="' + old + '"]'); if (l) l.htmlFor = el.id; } });
        var n = it.querySelector('[data-cv-n]'); if (n) n.textContent = String(i + 1);
      });
      var live = items().length;
      if (count) count.textContent = String(live);
      if (addBtn) { addBtn.disabled = Boolean(max) && live >= max; addBtn.title = addBtn.disabled ? window.darkFmt('Не больше {0} записей', max) : ''; }
      cv.classList.toggle('cv-empty', !live);
      drawPreview();
    }
    // the text of one field of an item, as a person reads it
    function valueOf(it, f) {
      var els = Array.prototype.filter.call(it.querySelectorAll('[name]'), function (el) { return el.name.replace(re, '') === f; });
      if (!els.length) return '';
      var el = els[0];
      if (el.type === 'checkbox') {
        if (els.length > 1) return els.filter(function (x) { return x.checked; }).map(function (x) { var l = x.closest('label'); return l ? l.textContent.trim() : x.value; }).join(', ');
        return el.checked ? 'да' : 'нет';
      }
      if (el.tagName === 'SELECT') { var o = el.options[el.selectedIndex]; return o && o.value ? o.textContent.trim() : ''; }
      return String(el.value || '').trim();
    }
    function editLabel(n) { return window.darkFmt('Изменить запись {0}', n); }
    function drawPreview() {
      if (!pv) return;
      var q = search ? search.value.trim().toLowerCase() : '';
      var rows = items().map(function (it, i) { return { i: i, it: it, v: cols.map(function (c) { return valueOf(it, c.f); }) }; });
      if (q) rows = rows.filter(function (r) { return r.v.join(' ').toLowerCase().indexOf(q) >= 0; });
      if (sort.f !== null) {
        var ci = sort.f; var num = cols[ci] && cols[ci].num;
        rows.sort(function (a, b) { var x = a.v[ci], y = b.v[ci]; if (num) { x = Number(x) || 0; y = Number(y) || 0; return (x - y) * sort.dir; } return String(x).localeCompare(String(y), document.documentElement.lang || undefined) * sort.dir; });
      }
      var head = '<tr><th scope="col">№</th>' + cols.map(function (c, ci) {
        var on = sort.f === ci; return '<th scope="col" aria-sort="' + (on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none') + '"><button type="button" class="cv-sort" data-cv-sort="' + ci + '">' + esc(c.t) + (on ? (sort.dir > 0 ? ' ▲' : ' ▼') : '') + '</button></th>';
      }).join('') + '<th scope="col"><span class="sr-only">Изменить</span></th></tr>';
      var body = rows.map(function (r) {
        return '<tr><td class="cv-num rt-head">' + (r.i + 1) + '</td>' + r.v.map(function (v, ci) { return '<td data-label="' + esc(cols[ci].t) + '"' + (v.length > 40 ? ' title="' + esc(v) + '"' : '') + '>' + (v ? esc(v.length > 80 ? v.slice(0, 80) + '…' : v) : '<span class="muted">—</span>') + '</td>'; }).join('') +
          '<td><button type="button" class="cv-jump" data-cv-jump="' + r.i + '" aria-label="' + esc(editLabel(r.i + 1)) + '">Изменить</button></td></tr>';
      }).join('');
      var total = items().length;
      pv.innerHTML = total
        ? '<div class="table-wrap"><table class="data-table cv-table rt"><thead>' + head + '</thead><tbody>' + (body || '<tr><td colspan="' + (cols.length + 2) + '" class="muted">Ничего не найдено</td></tr>') + '</tbody></table></div>'
        : '<div class="empty-block compact"><p>Пока пусто. Нажмите «+ Добавить».</p></div>';
    }
    function setMode(m, save) {
      cv.setAttribute('data-cv-mode', m);
      cv.querySelectorAll('[data-cv-mode-btn]').forEach(function (b) { var on = b.getAttribute('data-cv-mode-btn') === m; b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
      if (m === 'preview') drawPreview();
      if (save) store(key, m);
    }
    function tools(it) {
      if (it.querySelector('.cv-tools')) return;
      var t = document.createElement(it.tagName === 'TR' ? 'td' : 'div');
      t.className = 'cv-tools';
      var inner = it.tagName === 'TR' ? document.createElement('div') : t;
      if (inner !== t) { inner.className = 'cv-tools-in'; t.appendChild(inner); }
      inner.innerHTML = '<label class="cv-pick"><input type="checkbox" data-cv-pick aria-label="Выбрать"></label>' +
        '<button type="button" class="cv-handle" draggable="true" aria-label="Перетащить" title="Перетащить">⋮⋮</button>' +
        '<button type="button" data-cv-up aria-label="Выше" title="Выше">↑</button><button type="button" data-cv-down aria-label="Ниже" title="Ниже">↓</button>' +
        '<button type="button" data-cv-dup aria-label="Дублировать" title="Дублировать">⧉</button>' +
        '<button type="button" data-cv-del aria-label="Удалить" title="Удалить">✕</button>' +
        '<button type="button" class="cv-undo" data-cv-undo>Вернуть</button>';
      var slot = it.querySelector('[data-cv-tools-slot]');
      (slot || it).appendChild(t);
    }
    function add(src) {
      if (max && items().length >= max) { if (window.darkToast) window.darkToast(window.darkFmt('Не больше {0} записей', max), true); return null; }
      var it;
      if (src) { it = src.cloneNode(true); it.classList.remove('cv-removed'); it.querySelectorAll('[data-cv-pick]').forEach(function (c) { c.checked = false; }); plain(it); src.after(it); }
      else {
        var frag = tpl.content.cloneNode(true); it = frag.querySelector('[data-cv-item]') || frag.firstElementChild;
        it.querySelectorAll('[name]').forEach(function (el) { el.name = el.name.replace(/__i__/, String(items(true).length)); });
        box.appendChild(it);
      }
      uniqueIds(it);
      // a copied select keeps its choice (cloneNode copies the attribute, not the chosen option)
      if (src) Array.prototype.forEach.call(src.querySelectorAll('select'), function (s, k) { var d = it.querySelectorAll('select')[k]; if (d) d.value = s.value; });
      // a new or copied record gets its own id (a punish role's id must stay unique)
      it.querySelectorAll('[data-cv-uid]').forEach(function (el) { el.value = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); });
      tools(it); renumber(); touched();
      return it;
    }
    // every id inside a new or copied record is made unique on the page (whatever its prefix), and the captions and
    // ARIA links inside the record follow their field
    var idN = 0;
    function uniqueIds(it) {
      var map = {};
      it.querySelectorAll('[id]').forEach(function (el) {
        var old = el.id, id = old.replace(/__i__/g, 'n');
        while (id.indexOf('__i__') >= 0 || document.querySelectorAll('#' + CSS.escape(id)).length > (id === old ? 1 : 0)) id = old.replace(/__i__/g, 'n') + '-c' + (++idN);
        if (id !== old) { el.id = id; map[old] = id; }
      });
      if (!Object.keys(map).length) return;
      it.querySelectorAll('label[for]').forEach(function (l) { if (map[l.htmlFor]) l.htmlFor = map[l.htmlFor]; });
      ['aria-labelledby', 'aria-describedby', 'aria-controls'].forEach(function (a) {
        it.querySelectorAll('[' + a + ']').forEach(function (el) { el.setAttribute(a, el.getAttribute(a).split(/\s+/).map(function (x) { return map[x] || x; }).join(' ')); });
      });
    }
    // a copy gets the page's own controls back: the list button and the number arrows are made again for it (ui-select.js)
    function plain(it) {
      it.querySelectorAll('.fs').forEach(function (w) { var sel = w.querySelector('select'); if (sel) { delete sel.dataset.fs; sel.classList.remove('fs-native'); sel.removeAttribute('tabindex'); w.parentNode.insertBefore(sel, w); } w.remove(); });
      it.querySelectorAll('.num-field').forEach(function (w) { var inp = w.querySelector('input'); if (inp) { delete inp.dataset.stepper; w.parentNode.insertBefore(inp, w); } w.remove(); });
      it.querySelectorAll('.field-error').forEach(function (n) { n.remove(); });
      // a search with chips (ui-select.js multiPick) goes back to its plain list of boxes
      it.querySelectorAll('.ms').forEach(function (w) {
        var box = document.createElement('div'); box.className = 'pick'; box.setAttribute('data-kind', w.getAttribute('data-kind') || 'roles');
        w.querySelectorAll('.ms-item').forEach(function (l) { l.classList.remove('ms-item'); l.hidden = false; l.removeAttribute('aria-selected'); l.removeAttribute('role'); l.removeAttribute('id'); box.appendChild(l); });
        w.parentNode.insertBefore(box, w); w.remove();
      });
    }
    function remove(it, on) {
      it.classList.toggle('cv-removed', on);
      it.querySelectorAll('input, select, textarea').forEach(function (el) { if (!el.hasAttribute('data-cv-pick')) el.disabled = on; });
      renumber(); touched();
    }

    items(true).forEach(tools);
    cv.querySelectorAll('[data-cv-mode-btn]').forEach(function (b) { b.addEventListener('click', function () { setMode(b.getAttribute('data-cv-mode-btn'), true); }); });
    if (addBtn) addBtn.addEventListener('click', function () {
      setMode('edit', true);
      var it = add(null);
      if (it) { var f = it.querySelector('input:not([type=hidden]):not([data-cv-pick]), select, textarea'); it.scrollIntoView({ block: 'center' }); if (f) f.focus(); }
    });
    if (search) search.addEventListener('input', drawPreview);
    if (bulk) bulk.addEventListener('click', function () {
      var picked = items().filter(function (it) { var c = it.querySelector('[data-cv-pick]'); return c && c.checked; });
      if (!picked.length) { if (window.darkToast) window.darkToast('Отметьте записи галочками', true); return; }
      picked.forEach(function (it) { remove(it, true); });
    });
    cv.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('button') : null;
      if (!t || !cv.contains(t)) return;
      var it = t.closest('[data-cv-item]');
      if (t.hasAttribute('data-cv-sort')) { var ci = Number(t.getAttribute('data-cv-sort')); sort.dir = sort.f === ci ? -sort.dir : 1; sort.f = ci; drawPreview(); var b = pv.querySelector('[data-cv-sort="' + ci + '"]'); if (b) b.focus(); return; }
      if (t.hasAttribute('data-cv-jump')) { var target = items()[Number(t.getAttribute('data-cv-jump'))]; setMode('edit', true); if (target) { target.scrollIntoView({ block: 'center' }); target.classList.add('cv-flash'); setTimeout(function () { target.classList.remove('cv-flash'); }, 1200); var f = target.querySelector('input:not([type=hidden]):not([data-cv-pick]), select, textarea'); if (f) f.focus({ preventScroll: true }); } return; }
      if (!it) return;
      if (t.hasAttribute('data-cv-del')) remove(it, true);
      else if (t.hasAttribute('data-cv-undo')) remove(it, false);
      else if (t.hasAttribute('data-cv-dup')) add(it);
      else if (t.hasAttribute('data-cv-up') && it.previousElementSibling && it.previousElementSibling.hasAttribute('data-cv-item')) { box.insertBefore(it, it.previousElementSibling); renumber(); touched(); t.focus(); }
      else if (t.hasAttribute('data-cv-down') && it.nextElementSibling && it.nextElementSibling.hasAttribute('data-cv-item')) { box.insertBefore(it.nextElementSibling, it); renumber(); touched(); t.focus(); }
    });
    // drag by the handle
    var dragged = null;
    box.addEventListener('dragstart', function (e) { var h = e.target.closest && e.target.closest('.cv-handle'); if (!h) { return; } dragged = h.closest('[data-cv-item]'); dragged.classList.add('cv-dragging'); try { e.dataTransfer.setData('text/plain', ''); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* old browsers */ } });
    box.addEventListener('dragover', function (e) {
      if (!dragged) return; e.preventDefault();
      var over = e.target.closest && e.target.closest('[data-cv-item]');
      if (!over || over === dragged || over.parentNode !== box) return;
      var r = over.getBoundingClientRect();
      box.insertBefore(dragged, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    box.addEventListener('dragend', function () { if (!dragged) return; dragged.classList.remove('cv-dragging'); dragged = null; renumber(); touched(); });
    // «по порядку»: sort the items by a numeric field (the ladder by its threshold)
    cv.querySelectorAll('[data-cv-autosort]').forEach(function (b) {
      b.addEventListener('click', function () {
        var f = b.getAttribute('data-cv-autosort');
        items(true).sort(function (a, c) { return (Number(valueOf(a, f)) || 1e9) - (Number(valueOf(c, f)) || 1e9); }).forEach(function (it) { box.appendChild(it); });
        renumber(); touched();
      });
    });
    // a ready set of denies ticks its boxes (data-perm-presets on the list: { preset: { Perm: false } })
    var permSets = null; try { permSets = JSON.parse(cv.getAttribute('data-perm-presets') || 'null'); } catch (e) { permSets = null; }
    if (permSets) box.addEventListener('change', function (e) {
      var sel = e.target; if (!sel.hasAttribute || !sel.hasAttribute('data-perm-preset')) return;
      var set = permSets[sel.value]; if (!set || sel.value === 'custom') return;
      sel.closest('[data-cv-item]').querySelectorAll('input[type=checkbox][name$="_deny"]').forEach(function (c) { c.checked = set[c.value] === false; });
    });
    // edits in the fields change the preview too
    box.addEventListener('input', function () { if (cv.getAttribute('data-cv-mode') === 'preview') drawPreview(); });

    renumber();
    var saved = store(key);
    setMode(saved === 'edit' || saved === 'preview' ? saved : (items().length ? 'preview' : 'edit'), false);
    cv.__cvReveal = function () { setMode('edit', false); };
    // presets (js/guild-presets.js): the raw values of the live records, and a whole list put in their place
    cv.__cvGet = function () {
      return items().map(function (it) {
        var o = {};
        it.querySelectorAll('[name]').forEach(function (el) {
          if (el.hasAttribute('data-cv-pick') || !re.test(el.name)) return;
          var f = el.name.replace(re, '');
          if (el.type === 'checkbox') { if (/_deny$/.test(el.name) || it.querySelectorAll('[name="' + el.name + '"]').length > 1) { o[f] = o[f] || []; if (el.checked) o[f].push(el.value); } else o[f] = el.checked; } else o[f] = el.value;
        });
        return o;
      });
    };
    cv.__cvSet = function (rows) {
      items(true).forEach(function (it) { it.remove(); });
      (rows || []).slice(0, max || 500).forEach(function (row) {
        var it = add(null); if (!it) return;
        it.querySelectorAll('[name]').forEach(function (el) {
          if (el.hasAttribute('data-cv-pick') || el.hasAttribute('data-cv-uid')) return;
          var f = el.name.replace(re, ''); if (!(f in row)) return;
          var v = row[f];
          if (el.type === 'checkbox') el.checked = Array.isArray(v) ? v.indexOf(el.value) >= 0 : v === true || v === 'on';
          else el.value = v === null || v === undefined ? '' : String(v);
          el.dispatchEvent(new Event('change', { bubbles: true }));
        });
      });
      renumber(); touched();
    };
  });
  // a refused save marks a field that may be hidden in the preview: its list opens for editing first
  window.darkCv = function (key) { var cv = document.querySelector('[data-cv="' + key + '"]'); return cv && cv.__cvGet ? { get: cv.__cvGet, set: cv.__cvSet } : null; };
  window.darkCvReveal = function (el) { var cv = el && el.closest && el.closest('[data-cv]'); if (cv && cv.__cvReveal && cv.getAttribute('data-cv-mode') !== 'edit') cv.__cvReveal(); };
})();

// --- A filterable table: table[data-ft] in a card with type buttons [data-ft-kind], a search [data-ft-search] and sort
// buttons [data-ft-sort=<column>] (data-ft-num: by number). A row says its type (data-ft-type), its text (data-ft-text)
// and the values to sort by (data-ft-v on a cell).
(function () {
  document.querySelectorAll('table[data-ft]').forEach(function (t) {
    var card = t.closest('.card') || document;
    var body = t.tBodies[0]; var kind = ''; var sort = { c: -1, dir: 1 };
    var search = card.querySelector('[data-ft-search]'); var none = card.querySelector('[data-ft-none]');
    // a plain list of records gets its own head: how many there are and a search over them
    if (!search && body && body.rows.length > 1) {
      var head = document.createElement('div'); head.className = 'ft-head';
      var cnt = document.createElement('span'); cnt.className = 'cv-count'; cnt.textContent = window.darkFmt('Всего: {0}', body.rows.length);
      var inp = document.createElement('input'); inp.type = 'search'; inp.className = 'ft-search'; inp.setAttribute('data-ft-search', ''); inp.placeholder = 'Поиск по списку'; inp.setAttribute('aria-label', 'Поиск по списку');
      head.appendChild(cnt); head.appendChild(inp);
      var wrap = t.closest('.table-wrap, .table-scroll') || t; wrap.parentNode.insertBefore(head, wrap);
      search = head.querySelector('input');
      none = document.createElement('div'); none.className = 'empty-block compact'; none.hidden = true; none.appendChild(document.createElement('p')).textContent = 'Ничего не найдено — измените поиск.'; wrap.after(none);
    }
    function apply() {
      var q = search ? search.value.trim().toLowerCase() : ''; var shown = 0;
      var chips = Array.prototype.filter.call(card.querySelectorAll('[data-ft-chip]'), function (c) { return c.getAttribute('aria-pressed') === 'true'; }).map(function (c) { return c.getAttribute('data-ft-chip'); });
      Array.prototype.forEach.call(body.rows, function (r) {
        var flags = ' ' + (r.getAttribute('data-ft-flags') || '') + ' ';
        var on = (!kind || r.getAttribute('data-ft-type') === kind) && (!q || (r.getAttribute('data-ft-text') || r.textContent.toLowerCase()).indexOf(q) >= 0) && chips.every(function (c) { return flags.indexOf(' ' + c + ' ') >= 0; });
        r.hidden = !on; if (on) shown++;
      });
      if (none) none.hidden = shown > 0;
    }
    card.querySelectorAll('[data-ft-kind]').forEach(function (b) {
      b.addEventListener('click', function () { kind = b.getAttribute('data-ft-kind'); card.querySelectorAll('[data-ft-kind]').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); apply(); });
    });
    // quick chips [data-ft-chip=<flag>]: each one pressed keeps only the rows with that flag (data-ft-flags="today noreason auto")
    card.querySelectorAll('[data-ft-chip]').forEach(function (c) {
      c.addEventListener('click', function () { c.setAttribute('aria-pressed', c.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); apply(); });
    });
    if (search) search.addEventListener('input', apply);
    t.querySelectorAll('[data-ft-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        var c = Number(b.getAttribute('data-ft-sort')); var num = b.hasAttribute('data-ft-num');
        sort.dir = sort.c === c ? -sort.dir : 1; sort.c = c;
        var val = function (r) { var cell = r.cells[c]; var v = cell ? (cell.getAttribute('data-ft-v') || cell.textContent.trim()) : ''; return num ? Number(v) || 0 : v; };
        Array.prototype.slice.call(body.rows).sort(function (a, z) { var x = val(a), y = val(z); return (num ? x - y : String(x).localeCompare(String(y), document.documentElement.lang || undefined)) * sort.dir; }).forEach(function (r) { body.appendChild(r); });
        t.querySelectorAll('[data-ft-sort]').forEach(function (x) { var th = x.closest('th'); if (th) th.setAttribute('aria-sort', x === b ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'); x.setAttribute('data-dir', x === b ? (sort.dir > 0 ? '▲' : '▼') : ''); });
      });
    });
  });
})();
