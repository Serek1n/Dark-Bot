// Lists and number fields of the panel: deleted channels and roles kept visible, channel lists grouped by category,
// number steppers, the multi-pick field, names for screen readers and the searchable single-choice dropdown.
// Loaded first of the ui-*.js scripts (web/views/partials/head.ejs): the lists are dressed before anything reads them.

// --- Saved channels and roles gone in Discord get their «Удалённый …» option before anything reads the lists (see below).
(function () {
  var data = null;
  try { var el = document.getElementById('guild-entities'); data = el ? JSON.parse(el.textContent) : null; } catch (e) { data = null; }
  var gone = (data && data.gone) || {};
  Object.keys(gone).forEach(function (field) {
    var g = gone[field];
    document.querySelectorAll('.content select[name="' + field + '"]').forEach(function (sel) {
      if (sel.querySelector('option[value="' + g.id + '"]')) return;
      var o = document.createElement('option');
      o.value = g.id; o.selected = true; o.defaultSelected = true;
      // unknown: Discord did not send its lists this time — the saved value is kept as it is, not called deleted
      if (g.unknown) o.textContent = window.darkFmt(g.kind === 'role' ? 'Роль (ID: {0})' : 'Канал (ID: {0})', g.id);
      else { o.setAttribute('data-gone', g.kind); o.textContent = window.darkFmt(g.kind === 'role' ? 'Удалённая роль (ID: {0})' : 'Удалённый канал (ID: {0})', g.id); }
      sel.appendChild(o);
    });
  });
})();

// --- Lists of channels and roles, before they become searchable lists below: a channel list is grouped by its Discord
// category with the kind of each channel (data-ch: text, voice, forum, category — drawn as a line icon in the dropdown,
// a text channel also keeps «#» in its name), a role gets its colour. The data comes from the page
// (#guild-entities, web/middleware/ensureGuildAccess.js); a list that is not of channels or roles stays as it is.
(function () {
  var box = document.getElementById('guild-entities');
  if (!box) return;
  var data; try { data = JSON.parse(box.textContent); } catch (e) { return; }
  var ch = {}; (data.channels || []).forEach(function (c) { ch[c.id] = c; });
  var roles = {}; (data.roles || []).forEach(function (r) { roles[r.id] = r; });
  var KIND = { 0: 'text', 5: 'text', 2: 'voice', 13: 'voice', 15: 'forum', 16: 'forum', 4: 'category' };
  document.querySelectorAll('.content select:not([multiple])').forEach(function (sel) {
    var opts = Array.prototype.slice.call(sel.options);
    var known = opts.filter(function (o) { return ch[o.value]; });
    if (known.length && known.length >= opts.filter(function (o) { return o.value; }).length / 2 && !sel.querySelector('optgroup')) {
      var groups = {}; var order = [];
      known.forEach(function (o) {
        var c = ch[o.value];
        var kind = KIND[c.t] || 'text';
        o.setAttribute('data-ch', kind);
        o.textContent = (kind === 'text' ? '# ' : '') + o.textContent.replace(/^\s*#\s*/, '').trim();
        var cat = c.t === 4 ? null : (c.p && ch[c.p] ? ch[c.p] : null);
        var key = cat ? cat.id : '';
        if (!groups[key]) { groups[key] = []; order.push(key); }
        groups[key].push(o);
      });
      if (order.length > 1) {
        order.sort(function (a, b) { return (a ? ch[a].o : -1) - (b ? ch[b].o : -1); });
        order.forEach(function (key) {
          var g = document.createElement('optgroup');
          g.label = key ? ch[key].n : 'Без категории';
          groups[key].sort(function (x, y) { var vx = ch[x.value].t === 2 || ch[x.value].t === 13 ? 1 : 0, vy = ch[y.value].t === 2 || ch[y.value].t === 13 ? 1 : 0; return vx - vy || ch[x.value].o - ch[y.value].o; }).forEach(function (o) { g.appendChild(o); });
          sel.appendChild(g);
        });
        // what is not a channel («не выбрано», a deleted one) stays first
        opts.filter(function (o) { return !ch[o.value]; }).forEach(function (o) { sel.insertBefore(o, sel.firstChild); });
        var cur = opts.filter(function (o) { return o.defaultSelected; })[0]; if (cur) cur.selected = true;
      }
      return;
    }
    opts.forEach(function (o) {
      var r = roles[o.value];
      if (r && r.c) o.setAttribute('data-color', '#' + Number(r.c).toString(16).padStart(6, '0'));
    });
  });
})();

// Number fields, the multi-pick field, screen-reader names and the single-choice dropdown.
(function () {
  // 8) Number fields get the panel's own up/down arrows instead of the browser's grey ones. Arrow keys and typing work as before;
  //    holding a button keeps stepping. Fields added later (e.g. by the message builder) are picked up too.
  var arrow = function (d) { return '<svg width="10" height="10" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>'; };
  function stepper(input) {
    if (input.dataset.stepper || input.closest('.num-field')) return;
    input.dataset.stepper = '1';
    var wrap = document.createElement('span'); wrap.className = 'num-field';
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(input);
    var box = document.createElement('span'); box.className = 'num-step';
    box.innerHTML = '<button type="button" tabindex="-1" data-dir="1" aria-label="Больше">' + arrow('M5 12.5L10 7.5L15 12.5') + '</button>' +
      '<button type="button" tabindex="-1" data-dir="-1" aria-label="Меньше">' + arrow('M5 7.5L10 12.5L15 7.5') + '</button>';
    wrap.appendChild(box);
    var timer = 0;
    var step = function (dir) {
      if (input.disabled || input.readOnly) return;
      try { if (dir > 0) input.stepUp(); else input.stepDown(); } catch (e) { input.value = (Number(input.value) || 0) + dir; }
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    var stop = function () { clearTimeout(timer); clearInterval(timer); timer = 0; };
    box.addEventListener('pointerdown', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      ev.preventDefault(); var dir = Number(b.getAttribute('data-dir'));
      step(dir); input.focus({ preventScroll: true });
      timer = setTimeout(function () { timer = setInterval(function () { step(dir); }, 70); }, 400);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (e) { box.addEventListener(e, stop); });
  }
  document.querySelectorAll('input[type=number]').forEach(stepper);

  // 7) Choosing several channels or roles: a cloud of chips became a field with the chosen items (× removes one),
  //    a search box and a dropdown list with ticks, grouped by category. The checkboxes stay real, so forms send the same data.
  function multiPick(box) {
    if (box.dataset.ms) return;
    box.dataset.ms = '1';
    var items = Array.prototype.slice.call(box.querySelectorAll('label'));
    if (!items.length) return;
    var kind = box.getAttribute('data-kind') || (items[0].textContent.trim().charAt(0) === '#' ? 'channels' : 'roles');
    var wrap = document.createElement('div'); wrap.className = 'ms'; wrap.setAttribute('data-kind', kind);
    var tokens = document.createElement('div'); tokens.className = 'ms-tokens';
    var search = document.createElement('input'); search.type = 'search'; search.className = 'ms-search'; search.autocomplete = 'off';
    search.placeholder = kind === 'channels' ? 'Поиск каналов…' : 'Поиск ролей…';
    search.setAttribute('aria-label', search.placeholder);
    // a group of real checkboxes (not a listbox: it holds group captions and checkboxes, which a listbox may not)
    var list = document.createElement('div'); list.className = 'ms-list'; list.hidden = true; list.setAttribute('role', 'group'); list.setAttribute('aria-label', kind === 'channels' ? 'Каналы' : 'Роли');
    var empty = document.createElement('div'); empty.className = 'ms-none'; empty.textContent = 'Ничего не найдено';
    box.parentNode.insertBefore(wrap, box);
    wrap.appendChild(tokens); wrap.appendChild(search); wrap.appendChild(list);
    var lastGroup = null;
    items.forEach(function (label) {
      var g = label.getAttribute('data-group') || '';
      if (g && g !== lastGroup) { var h = document.createElement('div'); h.className = 'ms-group'; h.textContent = g; list.appendChild(h); }
      lastGroup = g;
      label.classList.add('ms-item');
      list.appendChild(label);
    });
    list.appendChild(empty);
    box.remove();
    function draw() {
      tokens.innerHTML = '';
      var chosen = items.filter(function (l) { return l.querySelector('input').checked; });
      if (!chosen.length) { var n = document.createElement('span'); n.className = 'ms-placeholder'; n.textContent = 'Ничего не выбрано'; tokens.appendChild(n); }
      chosen.forEach(function (l) {
        var t = document.createElement('span'); t.className = 'ms-token';
        t.appendChild(document.createTextNode(l.querySelector('span').textContent));
        var x = document.createElement('button'); x.type = 'button'; x.className = 'ms-x'; x.setAttribute('aria-label', 'Убрать'); x.textContent = '×';
        x.addEventListener('click', function () { var i = l.querySelector('input'); i.checked = false; i.dispatchEvent(new Event('change', { bubbles: true })); draw(); });
        t.appendChild(x); tokens.appendChild(t);
      });
    }
    function filter() {
      var q = search.value.trim().toLowerCase(); var shown = 0;
      items.forEach(function (l) { var ok = !q || l.textContent.toLowerCase().indexOf(q) >= 0; l.hidden = !ok; if (ok) shown++; });
      Array.prototype.forEach.call(list.querySelectorAll('.ms-group'), function (h) {
        var n = h.nextElementSibling, any = false;
        while (n && !n.classList.contains('ms-group')) { if (n.classList.contains('ms-item') && !n.hidden) any = true; n = n.nextElementSibling; }
        h.hidden = !any;
      });
      empty.hidden = shown > 0;
    }
    var open = function () { list.hidden = false; wrap.classList.add('open'); };
    var close = function () { list.hidden = true; wrap.classList.remove('open'); };
    search.addEventListener('focus', open);
    search.addEventListener('click', open);
    search.addEventListener('input', function () { open(); filter(); });
    // the visible checkboxes, in order: ↓ from the search goes into the list, ↑/↓ move in it, ↑ from the first goes back
    function boxes() { return items.filter(function (l) { return !l.hidden; }).map(function (l) { return l.querySelector('input'); }); }
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { close(); search.blur(); }
      if (e.key === 'Enter') e.preventDefault();
      if (e.key === 'ArrowDown') { e.preventDefault(); open(); var b = boxes(); if (b.length) b[0].focus(); }
    });
    list.addEventListener('keydown', function (e) {
      var b = boxes(), at = b.indexOf(document.activeElement);
      if (at === -1) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var next = at + (e.key === 'ArrowDown' ? 1 : -1);
        if (next < 0) search.focus(); else if (next < b.length) b[next].focus();
      } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); b[e.key === 'Home' ? 0 : b.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); search.focus(); }
      if (document.activeElement && document.activeElement.scrollIntoView && b.indexOf(document.activeElement) >= 0) document.activeElement.closest('label').scrollIntoView({ block: 'nearest' });
    });
    tokens.addEventListener('click', function (e) { if (!e.target.closest('.ms-x')) search.focus(); });
    list.addEventListener('change', draw);
    document.addEventListener('pointerdown', function (e) { if (!wrap.contains(e.target)) close(); });
    wrap.addEventListener('focusout', function (e) { if (e.relatedTarget && !wrap.contains(e.relatedTarget)) close(); });
    draw(); filter();
  }
  // 7a) Names for screen readers. A caption written next to its field (not around it and without "for") is tied to that
  //     field here, once, for every page; table headers say that they head a column. Runs before the lists below are
  //     rebuilt, so the custom dropdown finds its caption too.
  var labelN = 0, FIELD = 'input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea';
  // also for parts drawn later by scripts (the message builder, the add forms): see the MutationObserver at the end
  function bindLabels(root) {
    var labs = root.matches && root.matches('label:not([for])') ? [root] : [];
    Array.prototype.push.apply(labs, root.querySelectorAll ? root.querySelectorAll('label:not([for])') : []);
    labs.forEach(function (lab) {
      if (lab.querySelector(FIELD)) return; // wraps its field: already tied
      var el = lab.nextElementSibling, field = null;
      for (var steps = 0; el && steps < 4 && !field; steps++, el = el.nextElementSibling) {
        if (el.tagName === 'LABEL') break;
        field = el.matches(FIELD) ? el : el.querySelector(FIELD);
      }
      if (!field || (field.labels && field.labels.length)) return;
      if (!field.id) { do { field.id = 'fld' + (++labelN); } while (document.querySelectorAll('#' + field.id).length > 1); }
      lab.htmlFor = field.id;
    });
  }
  (function () {
    bindLabels(document);
    Array.prototype.forEach.call(document.querySelectorAll('thead th:not([scope])'), function (th) { th.setAttribute('scope', 'col'); });
    // On a phone a table row becomes a card: every cell says which column it belongs to (CSS shows it as a caption).
    Array.prototype.forEach.call(document.querySelectorAll('.content table, .cm-page table'), function (t) {
      // a wide table scrolls inside its own box, never the page
      if (!t.closest('.table-wrap, .table-scroll') && t.parentNode) { var w = document.createElement('div'); w.className = 'table-wrap'; t.parentNode.insertBefore(w, t); w.appendChild(t); }
      var heads = t.tHead ? Array.prototype.map.call(t.tHead.rows[0] ? t.tHead.rows[0].cells : [], function (th) { return { text: th.textContent.trim(), span: th.colSpan || 1 }; }) : [];
      if (!heads.length) return;
      var names = []; heads.forEach(function (h) { for (var k = 0; k < h.span; k++) names.push(k ? '' : h.text); });
      Array.prototype.forEach.call(t.tBodies, function (tb) {
        Array.prototype.forEach.call(tb.rows, function (tr) {
          var col = 0;
          Array.prototype.forEach.call(tr.cells, function (td) { if (names[col] && !td.hasAttribute('data-label')) td.setAttribute('data-label', names[col]); var fld = names[col] && td.querySelector('input:not([type=hidden]), select, textarea'); if (fld && !(fld.labels && fld.labels.length) && !fld.getAttribute('aria-label')) fld.setAttribute('aria-label', names[col]); if (td.colSpan > 1) td.classList.add('rt-wide'); if (/^(№|#|No\.?)$/i.test(names[col] || '')) td.classList.add('rt-head'); else if (!td.children.length && /^[\s—–-]*$/.test(td.textContent)) td.classList.add('rt-empty'); col += td.colSpan || 1; });
        });
      });
      t.classList.add('rt');
    });
  })();

  document.querySelectorAll('.pick').forEach(multiPick);

  // 8) Dropdowns: every single-choice list becomes a button with a popover list (search in long ones, keyboard, groups).
  //    The real <select> stays underneath: forms, labels and scripts that read or set .value keep working.
  // the kind of a channel in the dropdown: the same drawings as shared/icons.js CHANNEL
  var CH_ICON = {
    text: '<path d="M7.5 3.5L6 16.5M14 3.5L12.5 16.5M3.5 7.5H16.5M3 12.5H16"/>',
    voice: '<path d="M3.5 8H6.5L10.5 4.5V15.5L6.5 12H3.5Z"/><path d="M13.5 7.5C14.4 8.8 14.4 11.2 13.5 12.5M15.8 5.5C17.6 8 17.6 12 15.8 14.5"/>',
    forum: '<path d="M3.5 4.5H13V11H7.5L4.5 13.5V11H3.5Z"/><path d="M13 7.5H16.5V14H15.5V16.5L12.5 14H8.5V11"/>',
    category: '<path d="M3 5.5C3 4.9 3.4 4.5 4 4.5H8L9.5 6H16C16.6 6 17 6.4 17 7V14.5C17 15.1 16.6 15.5 16 15.5H4C3.4 15.5 3 15.1 3 14.5Z"/>'
  };
  function chIcon(kind) { return '<svg class="ch-ic" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + CH_ICON[kind] + '</svg>'; }
  var openSelect = null, fsCount = 0;
  window.darkCloseSelect = function () { if (openSelect) openSelect(); };
  function fancySelect(sel) {
    if (sel.dataset.fs || sel.multiple || sel.size > 1 || sel.closest('[data-native], .ms')) return;
    sel.dataset.fs = '1';
    var w = sel.offsetWidth, pw = sel.parentElement ? sel.parentElement.clientWidth : 0;
    var wrap = document.createElement('div'); wrap.className = 'fs';
    if (w && pw && w < pw * 0.85) { wrap.classList.add('fs-inline'); wrap.style.minWidth = 'min(' + w + 'px, 100%)'; }
    sel.parentNode.insertBefore(wrap, sel); wrap.appendChild(sel); sel.classList.add('fs-native'); sel.tabIndex = -1;
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'fs-btn'; btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
    if (sel.id) { var lab = document.querySelector('label[for="' + sel.id + '"]'); if (lab) { if (!lab.id) lab.id = sel.id + '-lbl'; btn.setAttribute('aria-labelledby', lab.id + ' ' + (sel.id + '-val')); } }
    if (!btn.hasAttribute('aria-labelledby')) { // a list inside its label, or with only a title: the button still gets a name
      var named = sel.getAttribute('aria-label') || sel.getAttribute('title') || (sel.labels && sel.labels[0] ? sel.labels[0].textContent.replace(/\s+/g, ' ').trim() : '');
      if (named) btn.setAttribute('aria-label', named);
    }
    btn.innerHTML = '<span class="fs-val"></span><svg class="fs-chev" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8l4 4 4-4"/></svg>';
    var val = btn.querySelector('.fs-val'); if (sel.id) val.id = sel.id + '-val';
    wrap.appendChild(btn);
    // Mount the menu above the form's scroll area, inside its dialog when one owns the field.
    var pop = document.createElement('div'); pop.className = 'fs-pop'; pop.hidden = true;
    var viewport = window.visualViewport, host = null;
    var listId = 'fs' + (++fsCount) + '-list'; // unique on the page: the options are fs<N>-list-o<k>
    btn.setAttribute('aria-controls', listId);
    var items = [], active = -1, search = null;
    function label() {
      var o = sel.options[sel.selectedIndex];
      val.textContent = o ? o.textContent.trim() : '';
      if (o && CH_ICON[o.getAttribute('data-ch')]) { val.textContent = val.textContent.replace(/^#\s*/, ''); val.insertAdjacentHTML('afterbegin', chIcon(o.getAttribute('data-ch'))); }
      wrap.classList.toggle('fs-empty', !o || o.value === '');
      wrap.classList.toggle('fs-gone', Boolean(o && o.hasAttribute('data-gone'))); // a deleted channel or role: marked by colour, not an emoji
      btn.disabled = sel.disabled; wrap.hidden = sel.hidden;
    }
    function build() {
      pop.innerHTML = ''; items = [];
      var opts = Array.prototype.filter.call(sel.options, function (o) { return !o.hidden; });
      if (opts.length > 8) {
        var f = document.createElement('div'); f.className = 'fs-search';
        search = document.createElement('input'); search.type = 'search'; search.placeholder = 'Поиск…'; search.autocomplete = 'off'; search.setAttribute('aria-label', 'Поиск в списке');
        f.appendChild(search); pop.appendChild(f);
        search.setAttribute('aria-controls', listId); search.setAttribute('aria-autocomplete', 'list');
        search.addEventListener('input', filter);
        search.addEventListener('keydown', keys);
      } else search = null;
      var list = document.createElement('div'); list.className = 'fs-list'; list.id = listId; list.setAttribute('role', 'listbox'); pop.appendChild(list);
      if (btn.getAttribute('aria-labelledby')) list.setAttribute('aria-labelledby', btn.getAttribute('aria-labelledby').split(' ')[0]);
      else if (btn.getAttribute('aria-label')) list.setAttribute('aria-label', btn.getAttribute('aria-label'));
      var lastGroup = null;
      opts.forEach(function (o) {
        var g = o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : '';
        if (g && g !== lastGroup) { var h = document.createElement('div'); h.className = 'fs-group'; h.textContent = g; list.appendChild(h); }
        lastGroup = g;
        var it = document.createElement('div'); it.className = 'fs-opt'; it.setAttribute('role', 'option'); it.id = listId + '-o' + items.length;
        it.textContent = o.textContent.trim();
        if (o.getAttribute('data-color')) { var dot = document.createElement('i'); dot.className = 'fs-dot'; dot.style.background = o.getAttribute('data-color'); it.insertBefore(dot, it.firstChild); }
        if (o.hasAttribute('data-gone')) it.classList.add('gone');
        if (o.getAttribute('data-ch') && CH_ICON[o.getAttribute('data-ch')]) { it.textContent = it.textContent.replace(/^#\s*/, ''); it.insertAdjacentHTML('afterbegin', chIcon(o.getAttribute('data-ch'))); }
        if (o.disabled) { it.classList.add('off'); it.setAttribute('aria-disabled', 'true'); }
        it.setAttribute('aria-selected', o.selected ? 'true' : 'false');
        if (o.selected) it.classList.add('sel');
        if (o.value === '') it.classList.add('none');
        it.addEventListener('mousedown', function (e) { e.preventDefault(); });
        it.addEventListener('click', function () { if (!o.disabled) choose(o); });
        it.addEventListener('mousemove', function () { var k = items.indexOf(entry); if (k !== active) setActive(k, false); }); // the mouse marks, it does not scroll
        var entry = { el: it, o: o }; items.push(entry); list.appendChild(it);
      });
      var none = document.createElement('div'); none.className = 'fs-nothing'; none.textContent = 'Ничего не найдено'; none.hidden = true; list.appendChild(none);
    }
    function visible() { return items.filter(function (x) { return !x.el.hidden && !x.o.disabled; }); }
    function setActive(i, scroll) {
      items.forEach(function (x, k) { x.el.classList.toggle('act', k === i); });
      active = i; var x = items[i];
      // the screen reader follows the marked option while the focus stays on the button (or the search box)
      [btn, search].forEach(function (el) { if (!el) return; if (x && !pop.hidden) el.setAttribute('aria-activedescendant', x.el.id); else el.removeAttribute('aria-activedescendant'); });
      if (x && scroll !== false) {
        var list = x.el.parentElement;
        var itemRect = x.el.getBoundingClientRect(), listRect = list.getBoundingClientRect();
        // Keep the active item in view without scrolling the surrounding drawer or the page.
        if (itemRect.top < listRect.top) list.scrollTop += itemRect.top - listRect.top;
        else if (itemRect.bottom > listRect.bottom) list.scrollTop += itemRect.bottom - listRect.bottom;
      }
    }
    function filter() {
      var q = search.value.trim().toLowerCase().replace(/ё/g, 'е');
      items.forEach(function (x) { x.el.hidden = q && x.el.textContent.toLowerCase().replace(/ё/g, 'е').indexOf(q) === -1; });
      Array.prototype.forEach.call(pop.querySelectorAll('.fs-group'), function (h) { var n = h.nextElementSibling, any = false; while (n && !n.classList.contains('fs-group')) { if (n.classList.contains('fs-opt') && !n.hidden) any = true; n = n.nextElementSibling; } h.hidden = !any; });
      pop.querySelector('.fs-nothing').hidden = visible().length > 0;
      var v = visible(); setActive(v.length ? items.indexOf(v[0]) : -1);
    }
    function place() {
      var r = btn.getBoundingClientRect();
      var top = viewport ? viewport.offsetTop : 0, left = viewport ? viewport.offsetLeft : 0;
      var bottom = top + (viewport ? viewport.height : window.innerHeight);
      var right = left + (viewport ? viewport.width : document.documentElement.clientWidth);
      if (!btn.getClientRects().length || btn.closest('[inert]') || r.bottom <= top || r.top >= bottom) {
        close();
        return false;
      }
      var below = bottom - r.bottom, above = r.top - top;
      var up = below < 300 && above > below;
      var width = Math.min(Math.max(r.width, 220), right - left - 16);
      var x = Math.max(left + 8, Math.min(r.left, right - width - 8));
      var anchor = host && pop.offsetParent;
      var origin = anchor ? anchor.getBoundingClientRect() : null;
      pop.style.width = width + 'px';
      pop.style.left = (origin ? x - origin.left - anchor.clientLeft + anchor.scrollLeft : x) + 'px';
      var room = Math.max(0, (up ? above : below) - 16 - (search ? search.parentElement.offsetHeight : 0));
      pop.querySelector('.fs-list').style.maxHeight = Math.min(280, room) + 'px';
      var y = up ? r.top - 6 - pop.offsetHeight : r.bottom + 6;
      pop.style.top = (origin ? y - origin.top - anchor.clientTop + anchor.scrollTop : y) + 'px';
      return true;
    }
    function follow() { if (!pop.hidden) place(); }
    function open() {
      if (sel.disabled) return;
      if (openSelect) openSelect();
      host = btn.closest('[aria-modal="true"], dialog');
      (host || document.body).appendChild(pop);
      pop.classList.toggle('fs-in-dialog', Boolean(host));
      build(); pop.hidden = false;
      if (!place()) return;
      if (host) host.addEventListener('transitionend', follow);
      wrap.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); openSelect = close;
      window.addEventListener('scroll', follow, true); window.addEventListener('resize', follow);
      if (viewport) { viewport.addEventListener('resize', follow); viewport.addEventListener('scroll', follow); }
      var cur = items.findIndex(function (x) { return x.o.selected; }); setActive(cur);
      // A touch screen opens the search keyboard only when the user taps the search field.
      if (search && !window.matchMedia('(pointer: coarse)').matches) search.focus({ preventScroll: true });
    }
    function close() {
      if (host) { host.removeEventListener('transitionend', follow); host = null; }
      pop.hidden = true; pop.remove(); btn.removeAttribute('aria-activedescendant');
      wrap.classList.remove('open'); btn.setAttribute('aria-expanded', 'false');
      if (openSelect === close) openSelect = null;
      window.removeEventListener('scroll', follow, true); window.removeEventListener('resize', follow);
      if (viewport) { viewport.removeEventListener('resize', follow); viewport.removeEventListener('scroll', follow); }
    }
    function choose(o) {
      var changed = sel.value !== o.value;
      setValue.call(sel, o.value); label(); close(); btn.focus({ preventScroll: true });
      if (changed) { sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    function step(d) { var v = visible(); if (!v.length) return; var pos = v.indexOf(items[active]); pos = pos === -1 ? 0 : Math.max(0, Math.min(v.length - 1, pos + d)); setActive(items.indexOf(v[pos])); }
    function keys(e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (pop.hidden) open(); else step(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (pop.hidden) open(); else step(-1); }
      else if (e.key === 'Enter' || (e.key === ' ' && e.target === btn)) { e.preventDefault(); if (pop.hidden) open(); else if (items[active]) choose(items[active].o); }
      else if ((e.key === 'Home' || e.key === 'End') && !pop.hidden && (e.target === btn || !search || !search.value)) { e.preventDefault(); var v2 = visible(); if (v2.length) setActive(items.indexOf(v2[e.key === 'Home' ? 0 : v2.length - 1])); }
      else if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); }
      else if (e.key === 'Tab' && !pop.hidden) { if (e.target === search) btn.focus({ preventScroll: true }); close(); }
      else if (!search && e.key.length === 1 && !pop.hidden) { var ch = e.key.toLowerCase(); var v = visible(); var hit = v.filter(function (x) { return x.el.textContent.trim().toLowerCase().indexOf(ch) === 0; })[0]; if (hit) setActive(items.indexOf(hit)); }
    }
    btn.addEventListener('click', function () { pop.hidden ? open() : close(); });
    btn.addEventListener('keydown', keys);
    sel.addEventListener('focus', function () { btn.focus(); });
    sel.addEventListener('change', label);
    document.addEventListener('pointerdown', function (e) { if (!pop.hidden && !wrap.contains(e.target) && !pop.contains(e.target)) close(); });
    // scripts set .value / .selectedIndex / .disabled / .hidden directly: the button follows
    var proto = HTMLSelectElement.prototype;
    var setValue = Object.getOwnPropertyDescriptor(proto, 'value').set;
    ['value', 'selectedIndex'].forEach(function (k) {
      var d = Object.getOwnPropertyDescriptor(proto, k);
      Object.defineProperty(sel, k, { configurable: true, get: function () { return d.get.call(sel); }, set: function (v) { d.set.call(sel, v); label(); } });
    });
    ['disabled', 'hidden'].forEach(function (k) {
      var d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, k) || Object.getOwnPropertyDescriptor(proto, k) || Object.getOwnPropertyDescriptor(Element.prototype, k);
      if (!d) return;
      Object.defineProperty(sel, k, { configurable: true, get: function () { return d.get.call(sel); }, set: function (v) { d.set.call(sel, v); label(); } });
    });
    if (sel.form) sel.form.addEventListener('reset', function () { setTimeout(label, 0); });
    label();
  }
  // on every kind of screen: a touch laptop or a tablet keeps the search, the channel icons and the role colours
  // (on a touch screen the options are taller, 30-components.css)
  document.querySelectorAll('.content select, .topbar select, select[data-ai-model-provider], select[data-ai-model-choice]').forEach(fancySelect);
  window.darkFancySelect = function (root) { (root || document).querySelectorAll('.content select, .drawer select').forEach(fancySelect); };
  if (window.MutationObserver) {
    new MutationObserver(function (list) {
      list.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType !== 1) return; if (n.matches && n.matches('input[type=number]')) stepper(n); if (n.querySelectorAll) n.querySelectorAll('input[type=number]').forEach(stepper); bindLabels(n); if (n.matches && n.matches('.pick')) multiPick(n); if (n.querySelectorAll) n.querySelectorAll('.pick').forEach(multiPick); if (n.closest && n.closest('.content, .drawer')) { if (n.matches('select')) fancySelect(n); if (n.querySelectorAll) n.querySelectorAll('select').forEach(fancySelect); } }); });
    }).observe(document.body, { childList: true, subtree: true });
  }
})();

// --- A saved channel or role that was deleted in Discord: the list shows it as «Удалённый …» (option[data-gone]),
// and a note under the field asks to pick another, instead of an empty or silently changed field. The server names
// such settings in #guild-entities (gone: { field: { id, kind } }); a list without its own such option gets it at the
// very start of this file, before the lists are dressed.
(function () {
  document.querySelectorAll('option[data-gone]').forEach(function (o) {
    var sel = o.parentNode; if (!sel || !o.selected) return;
    var role = o.getAttribute('data-gone') === 'role';
    var note = document.createElement('div');
    note.className = 'gone-note'; note.setAttribute('role', 'note');
    note.textContent = role ? 'Сохранённая роль удалена в Discord — эта настройка сейчас не работает. Выберите другую роль и сохраните.'
      : 'Сохранённый канал удалён в Discord — эта настройка сейчас не работает. Выберите другой канал и сохраните.';
    // a dressed list sits in its .fs wrapper: the note goes after the wrapper, into the field's own box, so the button
    // keeps its width and the row its alignment
    var host = sel.closest('.fs') || sel;
    var box = host.parentElement && host.parentElement.closest('.set-ctl, .fld');
    if (box) box.appendChild(note); else host.insertAdjacentElement('afterend', note);
    sel.addEventListener('change', function () { if (!o.selected) note.remove(); });
  });
})();

// --- a role at or above the bot's highest one (option[data-above]): a live badge by the list — the bot cannot give such a role
(function () {
  function sync(sel) {
    var badge = sel.parentNode && sel.parentNode.querySelector('[data-role-above]');
    if (!badge) return;
    var opt = sel.options[sel.selectedIndex];
    badge.hidden = !(opt && opt.hasAttribute('data-above'));
  }
  document.querySelectorAll('select').forEach(function (s) { if (s.querySelector('option[data-above]')) sync(s); });
  document.addEventListener('change', function (e) { if (e.target && e.target.tagName === 'SELECT') sync(e.target); });
})();
