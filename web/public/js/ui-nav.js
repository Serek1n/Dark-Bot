// Navigation of the panel: broken icons, the "≡" menu, quick jump (Ctrl+K), find on page, same-page links, the side
// menu and the module's tabs docked into the top bar.

// Small touches for the panel: a letter instead of a broken server icon, and a quiet scroll indicator for the side menu.
(function () {
  // 1) A server icon that fails to load (Discord CDN hiccup) becomes a tile with the first letter of the name.
  function tile(img) {
    var span = document.createElement('span');
    span.className = (img.className || '') + ' guild-initial';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = img.getAttribute('data-initial') || '?';
    img.replaceWith(span);
  }
  // A member's avatar that fails (deleted, CDN hiccup) becomes a round letter of the name next to it.
  function avatarTile(img) {
    var person = img.closest('.person');
    var name = person ? (person.textContent || '').trim() : '';
    var span = document.createElement('span');
    span.className = 'avatar-initial';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = (name.charAt(0) || '?').toUpperCase();
    img.replaceWith(span);
  }
  function broken(img) {
    if (img.hasAttribute('data-initial')) tile(img);
    else if (img.closest('.person')) avatarTile(img);
    else if (img.hasAttribute('data-fallback') && img.src !== img.getAttribute('data-fallback')) img.src = img.getAttribute('data-fallback');
  }
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (img && img.tagName === 'IMG') broken(img);
  }, true);
  document.addEventListener('DOMContentLoaded', function () {
    Array.prototype.forEach.call(document.querySelectorAll('img[data-initial], .person img, img[data-fallback]'), function (img) {
      if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) broken(img);
    });
    navUi();
    quickJump();
    findOnPage();
  });

  // 2) Navigation: "≡" opens the list of all pages (Esc, the backdrop or a link closes it); the strip of the group's pages
  //    scrolls so the current page is in view (on a phone the strip is wider than the screen).
  function navUi() {
    var drawer = document.getElementById('navDrawer');
    var openers = document.querySelectorAll('[data-menu-open]');
    if (drawer) {
      var lastFocus = null, unInert = null;
      var modal = function () { return !drawer.classList.contains('is-rail'); }; // below 1024px the menu is a window over the page
      var open = function () {
        lastFocus = document.activeElement; drawer.hidden = false; document.documentElement.classList.add('nd-open');
        if (modal() && window.darkFocus && !unInert) unInert = window.darkFocus.inertOthers(drawer);
        Array.prototype.forEach.call(openers, function (b) { b.setAttribute('aria-expanded', 'true'); });
        var cur = drawer.querySelector('.nd-nav a.active') || drawer.querySelector('.nd-nav a');
        if (cur) { cur.scrollIntoView({ block: 'center' }); cur.focus({ preventScroll: true }); }
      };
      var close = function () {
        if (unInert) { unInert(); unInert = null; }
        drawer.hidden = true; document.documentElement.classList.remove('nd-open');
        Array.prototype.forEach.call(openers, function (b) { b.setAttribute('aria-expanded', 'false'); });
        if (lastFocus && lastFocus.focus) lastFocus.focus();
      };
      Array.prototype.forEach.call(openers, function (b) { b.addEventListener('click', open); });
      Array.prototype.forEach.call(drawer.querySelectorAll('[data-menu-close]'), function (b) { b.addEventListener('click', close); });
      drawer.addEventListener('click', function (e) { if (e.target.closest('[data-quick-jump]')) close(); });
      document.addEventListener('keydown', function (e) {
        if (drawer.hidden || !modal() || !document.documentElement.classList.contains('nd-open')) return;
        if (e.key === 'Escape') close();
        else if (window.darkFocus) window.darkFocus.trapTab(drawer, e); // Tab goes round inside the menu
      });
      // the screen grew to 1024px+ while the menu was open: it is a side rail now, the page is reachable again
      if (window.matchMedia) {
        var wide = window.matchMedia('(min-width: 1024px)');
        var onWide = function () { if (wide.matches && unInert) { unInert(); unInert = null; } };
        if (wide.addEventListener) wide.addEventListener('change', onWide); else if (wide.addListener) wide.addListener(onWide);
      }
    }
    // the profile menu closes when clicking elsewhere
    var user = document.querySelector('.tb-user');
    if (user) document.addEventListener('click', function (e) { if (user.open && !user.contains(e.target)) user.open = false; });
  }


  // 4) Search: Ctrl+K (⌘K) or "/" opens it. It finds pages and the settings inside them (card headings, fields, switches);
  //    a setting opens its page scrolled to it.
  function quickJump() {
    var links = Array.prototype.slice.call(document.querySelectorAll('.nd-nav a[title], .sidebar nav a[title]'));
    if (!links.length) return;
    var pages = links.map(function (a) {
      var t = a.getAttribute('title').split(' — ');
      return { name: t[0], desc: t[1] || '', kw: a.getAttribute('data-kw') || '', href: a.getAttribute('href'), icon: (function (ic) { return ic ? ic.outerHTML : ''; })(a.querySelector('.em-badge, svg')) }; // the brand badge, else a bare icon
    });
    var base = (pages[0].href.match(/^\/dashboard\/\d+/) || [''])[0];
    var iconOf = {}; pages.forEach(function (p) { iconOf[(p.href.split('/')[3] || 'overview')] = p; });
    var settings = null, loading = false;
    function loadSettings() {
      if (settings || loading) return; loading = true;
      fetch('/dashboard/settings-index.json', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        settings = [];
        ((d && d.pages) || []).forEach(function (pg) {
          var host = iconOf[pg.page]; if (!host) return;
          pg.entries.forEach(function (e) { settings.push({ name: e.text, desc: host.name, href: base + (pg.page === 'overview' ? '' : '/' + pg.page) + '#find=' + encodeURIComponent(e.text), icon: host.icon, setting: true }); });
        });
        if (!box.hidden) draw();
      }).catch(function () { settings = []; });
    }
    var box = document.createElement('div');
    box.className = 'qj';
    box.hidden = true;
    box.innerHTML = '<div class="qj-panel" role="dialog" aria-modal="true" aria-label="Поиск по панели">' +
      '<div class="qj-field"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="8.8" cy="8.8" r="5.3"/><path d="M12.8 12.8L16.5 16.5"/></svg>' +
      '<input class="qj-input" type="search" placeholder="Раздел или настройка: магазин, пауза, мат…" autocomplete="off" aria-label="Поиск раздела или настройки" role="combobox" aria-expanded="true" aria-controls="qjList" aria-autocomplete="list" />' +
      '<button type="button" class="qj-close" aria-label="Закрыть поиск">Esc</button></div>' +
      '<div class="qj-list" id="qjList" role="listbox" aria-label="Результаты поиска"></div><div class="qj-hint"><span><kbd>↑</kbd><kbd>↓</kbd> выбрать</span><span><kbd>Enter</kbd> открыть</span><span><kbd>Esc</kbd> закрыть</span></div></div>';
    document.body.appendChild(box);
    var input = box.querySelector('.qj-input'), list = box.querySelector('.qj-list'), shown = [], sel = 0;
    function norm(s) { return s.toLowerCase().replace(/ё/g, 'е'); }
    function match(it, words) { var h = norm(it.name + ' ' + it.desc + ' ' + (it.kw || '')); return words.every(function (w) { return h.indexOf(w) !== -1; }); }
    function head(text) { var d = document.createElement('div'); d.className = 'qj-head'; d.textContent = text; return d; }
    // the typed words are lit in the result (built from text nodes: nothing typed can become markup)
    function mark(el, text, words) {
      var low = norm(text), spans = [];
      words.forEach(function (w) { var i = low.indexOf(w); if (w && i !== -1) spans.push([i, i + w.length]); });
      spans.sort(function (a, b) { return a[0] - b[0]; });
      var pos = 0;
      spans.forEach(function (sp) {
        if (sp[0] < pos) return;
        el.appendChild(document.createTextNode(text.slice(pos, sp[0])));
        var m = document.createElement('mark'); m.textContent = text.slice(sp[0], sp[1]); el.appendChild(m); pos = sp[1];
      });
      el.appendChild(document.createTextNode(text.slice(pos)));
    }
    var frame = 0;
    function drawSoon() { if (frame) return; frame = requestAnimationFrame(function () { frame = 0; draw(); }); }
    function draw() {
      var q = norm(input.value.trim()); var words = q ? q.split(/\s+/) : [];
      var foundPages = pages.filter(function (it) { return !words.length || match(it, words); });
      var foundSettings = words.length && settings ? settings.filter(function (it) { return norm(it.name).indexOf(words[0]) !== -1 && match(it, words); }).slice(0, 30) : [];
      shown = foundPages.concat(foundSettings);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.innerHTML = '';
      if (!shown.length) { list.innerHTML = '<div class="qj-empty" role="status">Ничего не найдено</div>'; input.removeAttribute('aria-activedescendant'); return; }
      shown.forEach(function (it, i) {
        if (i === 0 && foundPages.length && words.length) list.appendChild(head('Разделы'));
        if (i === foundPages.length) list.appendChild(head('Настройки'));
        var a = document.createElement('a');
        a.href = it.href; a.className = 'qj-item' + (i === sel ? ' sel' : '') + (it.setting ? ' qj-setting' : ''); a.setAttribute('role', 'option'); a.id = 'qjOpt' + i; a.setAttribute('aria-selected', i === sel ? 'true' : 'false');
        a.innerHTML = '<span class="qj-ic">' + it.icon + '</span><span class="qj-txt"><b></b><small></small></span>' + (i === sel ? '<kbd class="qj-enter">↵</kbd>' : '');
        mark(a.querySelector('b'), it.name, words); a.querySelector('small').textContent = it.setting ? '↳ ' + it.desc : it.desc;
        list.appendChild(a);
      });
      var cur = list.querySelectorAll('.qj-item')[sel]; if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
      if (cur) input.setAttribute('aria-activedescendant', cur.id); else input.removeAttribute('aria-activedescendant'); // the chosen result is announced
    }
    function go(it) { var here = location.pathname === it.href.split('#')[0]; location.href = it.href; if (here) { close(); findOnPage(); } }
    var opener = null;
    // while the search is open the page behind it is out of reach of the keyboard and of screen readers
    function shut(on) { Array.prototype.forEach.call(document.body.children, function (el) { if (el !== box && el.tagName !== 'SCRIPT') { if (on) { if (!el.inert) { el.inert = true; el.setAttribute('data-qj-inert', ''); } } else if (el.hasAttribute('data-qj-inert')) { el.inert = false; el.removeAttribute('data-qj-inert'); } } }); }
    // the window drops down under the top bar, right under the "Поиск" button (like the "Модули" menu)
    function place() {
      var bar = document.querySelector('.topbar'), btn = document.querySelector('.tb-search');
      var top = bar ? Math.round(bar.getBoundingClientRect().bottom) + 6 : 64;
      var r = btn && btn.offsetParent !== null ? btn.getBoundingClientRect() : null;
      box.style.setProperty('--qj-top', top + 'px');
      box.style.setProperty('--qj-right', (r ? Math.max(12, Math.round(window.innerWidth - r.right)) : 12) + 'px');
    }
    window.addEventListener('resize', function () { if (!box.hidden) place(); });
    function open() {
      if (window.darkCloseSelect) window.darkCloseSelect();
      var mm = document.getElementById('modsMenu'); if (mm && !mm.hidden) { var mb = document.querySelector('[data-mods-open]'); if (mb) mb.click(); }
      opener = document.activeElement; shut(true); place(); box.hidden = false; input.value = ''; sel = 0; draw(); input.focus(); document.documentElement.classList.add('qj-open'); requestAnimationFrame(function () { box.classList.add('in'); }); loadSettings(); }
    function close() { if (box.hidden) return; box.classList.remove('in'); box.hidden = true; document.documentElement.classList.remove('qj-open'); shut(false); if (opener && opener.focus && document.contains(opener)) opener.focus(); opener = null; }
    input.addEventListener('input', function () { sel = 0; drawSoon(); });
    box.querySelector('.qj-close').addEventListener('click', function () { close(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { sel = Math.min(shown.length - 1, sel + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter' && shown[sel]) { go(shown[sel]); e.preventDefault(); }
      else if (e.key === 'Escape') close();
    });
    list.addEventListener('click', function (e) { var a = e.target.closest('.qj-item'); if (!a) return; var i = Array.prototype.indexOf.call(list.querySelectorAll('.qj-item'), a); if (shown[i]) { e.preventDefault(); go(shown[i]); } });
    box.addEventListener('mousedown', function (e) { if (e.target === box) close(); });
    document.addEventListener('keydown', function (e) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || (e.target && e.target.isContentEditable);
      if ((e.key === 'k' || e.key === 'K' || e.key === 'л' || e.key === 'Л') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); box.hidden ? open() : close(); }
      else if (e.key === '/' && !typing && box.hidden) { e.preventDefault(); open(); }
      else if (e.key === 'Escape' && !box.hidden) close();
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-quick-jump]'), function (b) { b.addEventListener('click', open); });
  }

  // 4b) A setting found by the search (#find=…): the page scrolls to it, opens a folded block around it and lights it briefly.
  window.addEventListener('hashchange', findOnPage);
  function findOnPage() {
    var m = /#find=([^&]+)/.exec(location.hash); if (!m) return;
    var want; try { want = decodeURIComponent(m[1]).toLowerCase().replace(/ё/g, 'е').trim(); } catch (e) { return; }
    var norm = function (el) { return (el.textContent || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); };
    var cands = Array.prototype.slice.call(document.querySelectorAll('.content h2, .content .rule-text b, .content label, .content .set-text > .set-title, .content .card h3, .dz-h'));
    var exact = cands.filter(function (el) { var t = norm(el); return t === want || t.replace(/[:：]$/, '') === want || t.indexOf(want + ' ') === 0 || (/^H[23]$/.test(el.tagName) && t.indexOf(want) === 0); });
    var el = exact[0] || cands.filter(function (x) { return norm(x).indexOf(want) !== -1; })[0];
    if (!el) return;
    // a setting row (.set-row) or a rule goes whole; a card's own title (h2, h3, .dz-h) lights its card
    var heading = /^H[23]$/.test(el.tagName) || el.classList.contains('dz-h');
    var target = el.closest('.rule') || el.closest('.set-row') || (heading && el.closest('.card, section')) || el.parentElement;
    var d = el.closest('details'); while (d) { d.open = true; d = d.parentElement && d.parentElement.closest('details'); }
    setTimeout(function () {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('find-hit'); void target.offsetWidth; target.classList.add('find-hit');
      var field = target.querySelector('input:not([type=hidden]), select, textarea');
      if (field && target !== el.closest('.card')) setTimeout(function () { try { field.focus({ preventScroll: true }); } catch (e) { /* old browsers */ } }, 450);
    }, 60);
    history.replaceState(null, '', location.pathname + location.search);
  }
})();

// A link to the page that is already open (the active tab, a menu item, the logo) does not reload it: the page stays as it
// is and scrolls back to the top. Links with a #part, new-tab links, downloads and Ctrl/⌘/Shift/middle clicks are left alone.
(function () {
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download') || a.hasAttribute('data-reload')) return;
    var url;
    try { url = new URL(a.getAttribute('href'), location.href); } catch (err) { return; }
    if (url.origin !== location.origin || url.hash) return;
    var here = location.pathname.replace(/\/+$/, '') + location.search;
    var there = url.pathname.replace(/\/+$/, '') + url.search;
    if (here !== there) return;
    e.preventDefault();
    // a menu that was opened to get here is closed
    var open = document.querySelector('[data-mods-open][aria-expanded="true"]');
    if (open) open.click();
    if (document.documentElement.classList.contains('nd-open')) { var x = document.querySelector('#navDrawer [data-menu-close]'); if (x) x.click(); }
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  });
})();

// --- The side menu: on wide screens the list of pages stays on the left (not a dialog); on narrow ones it is the
// drawer opened by «≡». The same markup serves both.
(function () {
  var drawer = document.getElementById('navDrawer');
  if (!drawer || !window.matchMedia) return;
  var panel = drawer.querySelector('.nd-panel');
  var mq = window.matchMedia('(min-width: 1024px)');
  function apply() {
    if (mq.matches) {
      drawer.hidden = false; drawer.classList.add('is-rail'); document.documentElement.classList.remove('nd-open');
      if (panel) { panel.removeAttribute('role'); panel.removeAttribute('aria-modal'); panel.setAttribute('aria-label', 'Меню панели'); }
      var mini = document.documentElement.classList.contains('sb-mini');
      document.querySelectorAll('[data-sb-toggle]').forEach(function (x) { x.setAttribute('aria-pressed', mini ? 'true' : 'false'); });
    } else {
      drawer.classList.remove('is-rail');
      if (!document.documentElement.classList.contains('nd-open')) drawer.hidden = true;
      if (panel) { panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); }
    }
  }
  apply();
  if (mq.addEventListener) mq.addEventListener('change', apply); else if (mq.addListener) mq.addListener(apply);
})();

// --- The tabs of the current module in the top bar. Scrolled down past the module's tabs (.mh-tabs, from
// partials/module-head.ejs; a module of one page: past its .page-header), a copy of them slides into the left side of the
// top bar (.tb-dock): the current tab marked and scrolled into view on a narrow screen, counters kept. A module of one
// page gets its title there instead. Scrolled up, it leaves again. The strip of groups (#grpBar) stays on the page only.
// Whether the tabs are in view comes from an IntersectionObserver; the direction counts only after 12 px in one
// direction (no flicker at the edge), read once per frame. A tab of #grpBar opens the list of its group (#grpPop).
(function () {
  var root = document.documentElement;
  var top = document.getElementById('topbar');
  var pop = document.getElementById('grpPop');
  var bar = document.getElementById('grpBar');
  var tabs = document.querySelector('.content .mh-tabs');
  var head = tabs || document.querySelector('.content .page-header');
  var dock = top && top.querySelector('.tb-dock');
  var setTopH = function () { if (top) root.style.setProperty('--topbar-h', Math.round(top.getBoundingClientRect().height) + 'px'); };
  setTopH(); window.addEventListener('resize', setTopH); // the bar is lower on a phone: sticky blocks and anchors follow it
  if (head && dock) {
    if (tabs) {
      tabs.querySelectorAll('a').forEach(function (a) {
        var c = a.cloneNode(true); c.className = 'dk-tab' + (a.classList.contains('on') ? ' is-cur' : ''); c.setAttribute('tabindex', '-1');
        dock.appendChild(c);
      });
    } else {
      var h = head.querySelector('h1');
      if (h && h.textContent.trim()) { var t = document.createElement('span'); t.className = 'dk-title'; t.textContent = h.textContent.trim(); dock.appendChild(t); }
    }
  }
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var past = false, dir = 0, acc = 0, lastY = window.scrollY, docked = false, frame = 0, leaveTimer = 0;
  var STEP = 12;

  function setDocked(on) {
    if (on === docked) return;
    docked = on;
    clearTimeout(leaveTimer);
    if (on) {
      root.classList.remove('tb-leaving'); root.classList.add('tb-docked', 'tb-subdocked');
      dock.setAttribute('aria-hidden', 'false'); dock.querySelectorAll('.dk-tab').forEach(function (t) { t.removeAttribute('tabindex'); });
      // a narrow top bar scrolls its strip so that the current tab is in view
      var cur = dock.querySelector('.is-cur'); if (cur && dock.scrollWidth > dock.clientWidth) dock.scrollLeft = Math.max(0, cur.getBoundingClientRect().left - dock.getBoundingClientRect().left + dock.scrollLeft - 8);
    } else {
      dock.setAttribute('aria-hidden', 'true'); dock.querySelectorAll('.dk-tab').forEach(function (t) { t.setAttribute('tabindex', '-1'); });
      if (reduce && reduce.matches) { root.classList.remove('tb-docked', 'tb-subdocked'); return; }
      root.classList.add('tb-leaving');
      leaveTimer = setTimeout(function () { root.classList.remove('tb-docked', 'tb-subdocked', 'tb-leaving'); }, 170);
    }
  }
  function decide() { setDocked(past && dir > 0); }
  function onScroll() {
    if (frame) return;
    frame = requestAnimationFrame(function () {
      frame = 0;
      var y = window.scrollY, d = y - lastY; lastY = y;
      if (!d) return;
      // the distance counts in one direction; a turn starts the count again
      acc = (acc > 0) === (d > 0) ? acc + d : d;
      if (acc >= STEP) dir = 1; else if (acc <= -STEP) dir = -1;
      if (y <= 0) dir = -1;
      decide();
    });
  }
  if (head && dock && dock.firstChild && 'IntersectionObserver' in window) {
    var topH = Math.round(top.getBoundingClientRect().height);
    var io = new IntersectionObserver(function (entries) {
      var e = entries[entries.length - 1];
      // out of view above (under the top bar), not below
      past = !e.isIntersecting && e.boundingClientRect.top < topH;
      if (!past) dir = 0;
      decide();
    }, { rootMargin: '-' + topH + 'px 0px 0px 0px', threshold: 0 });
    io.observe(head);
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  if (!bar || !pop) return;

  // ---- the list of a group's modules ----
  var opener = null;
  function place(btn) {
    var r = btn.getBoundingClientRect();
    pop.style.top = Math.round(r.bottom + 6) + 'px';
    var w = pop.offsetWidth || 260;
    pop.style.left = Math.round(Math.max(12, Math.min(r.left, window.innerWidth - w - 12))) + 'px';
  }
  function openPop(btn) {
    var id = btn.getAttribute('data-grp-open');
    pop.querySelectorAll('[data-grp-list]').forEach(function (l) { l.hidden = l.getAttribute('data-grp-list') !== id; });
    pop.hidden = false; place(btn);
    document.querySelectorAll('[data-grp-open]').forEach(function (b) { b.setAttribute('aria-expanded', b === btn ? 'true' : 'false'); });
    opener = btn;
    document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', keys, true);
    window.addEventListener('resize', closeOnMove); window.addEventListener('scroll', closeOnMove, { passive: true });
  }
  function closePop(back) {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    document.querySelectorAll('[data-grp-open]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', keys, true);
    window.removeEventListener('resize', closeOnMove); window.removeEventListener('scroll', closeOnMove);
    if (back && opener) opener.focus();
    opener = null;
  }
  var moved = 0;
  function closeOnMove() { if (++moved > 3) { moved = 0; closePop(false); } }
  function outside(e) { if (!pop.contains(e.target) && !(opener && opener.contains(e.target))) closePop(false); }
  function keys(e) {
    var items = Array.prototype.slice.call(pop.querySelectorAll('[data-grp-list]:not([hidden]) .gp-item'));
    var i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closePop(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); (items[i + 1] || items[0]).focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
    else if (e.key === 'Tab' && i >= 0) closePop(false);
  }
  if (pop) document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-grp-open]');
    if (!btn) return;
    moved = 0;
    if (opener === btn && !pop.hidden) { closePop(false); return; }
    openPop(btn);
    if (e.detail === 0) { var first = pop.querySelector('[data-grp-list]:not([hidden]) .gp-item'); if (first) first.focus(); } // opened by the keyboard
  });
})();
