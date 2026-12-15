// The modules in the panel: the "Модули ▾" menu (open, close, filter) and every module switch — in the menu, the phone
// menu, a module's header, the home page and the modules page. A switch saves at once; switching a module off first
// says what stops working and offers to switch off the modules that need it (Магазин without Экономика).
(function () {
  'use strict';
  var bar = document.getElementById('topbar');
  if (!bar) return;
  var guild = bar.getAttribute('data-guild');
  var menu = document.getElementById('modsMenu');
  var opener = document.querySelector('[data-mods-open]');
  var dataEl = document.getElementById('mods-data');
  var MODS = [];
  try { MODS = JSON.parse(dataEl ? dataEl.textContent : '[]'); } catch (_) { MODS = []; }
  var byKey = {};
  MODS.forEach(function (m) { byKey[m.key] = m; });

  // ---- the menu ----
  function place() {
    if (!menu || menu.hidden) return;
    var r = bar.getBoundingClientRect();
    menu.style.top = Math.round(r.bottom) + 'px';
  }
  function openMenu() {
    if (!menu) return;
    menu.hidden = false; opener.setAttribute('aria-expanded', 'true'); place();
    var f = menu.querySelector('[data-mods-filter]'); if (f && matchMedia('(pointer: fine)').matches) f.focus();
    document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', esc, true);
  }
  function closeMenu(back) {
    if (!menu || menu.hidden) return;
    menu.hidden = true; opener.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc, true);
    if (back) opener.focus();
  }
  function outside(e) { if (!menu.contains(e.target) && !opener.contains(e.target) && !e.target.closest('.ask')) closeMenu(false); }
  function esc(e) { if (e.key === 'Escape' && !document.querySelector('.ask')) { e.preventDefault(); closeMenu(true); } }
  if (opener && menu) {
    opener.addEventListener('click', function () { if (menu.hidden) openMenu(); else closeMenu(false); });
    window.addEventListener('resize', place);
    var filter = menu.querySelector('[data-mods-filter]');
    if (filter) filter.addEventListener('input', function () {
      var q = filter.value.trim().toLowerCase();
      menu.querySelectorAll('[data-mod-row]').forEach(function (row) {
        row.hidden = Boolean(q) && row.getAttribute('data-mod-name').indexOf(q) < 0;
      });
      menu.querySelectorAll('.mm-col').forEach(function (col) {
        col.hidden = !col.querySelector('[data-mod-row]:not([hidden])');
      });
    });
  }

  // ---- switching ----
  function post(key, on, also) {
    var body = new URLSearchParams();
    body.set('on', on ? '1' : '0');
    (also || []).forEach(function (k) { body.append('also', k); });
    return fetch('/dashboard/' + guild + '/modules/' + encodeURIComponent(key), {
      method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' }, body: body
    }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  function reflect(key, on) {
    if (byKey[key]) byKey[key].on = on;
    document.querySelectorAll('[data-mod-switch="' + key + '"]').forEach(function (i) { i.checked = on; });
    document.querySelectorAll('[data-mod-row="' + key + '"]').forEach(function (r) { r.classList.toggle('is-on', on); r.classList.toggle('is-off', !on); });
    navMove(key, on);
    document.querySelectorAll('[data-mod-pill="' + key + '"]').forEach(function (p) { p.textContent = on ? 'Включён' : 'Выключен'; p.classList.toggle('off', !on); });
    var count = MODS.filter(function (m) { return m.on; }).length;
    document.querySelectorAll('[data-mods-count]').forEach(function (c) { c.textContent = count; });
  }

  // ---- the side menu: a switched-off module moves to «Отключённые модули», a switched-on one back to its group ----
  var offBox = document.querySelector('[data-nd-off]');
  var offList = offBox && offBox.querySelector('[data-nd-off-list]');
  var offHead = offBox && offBox.querySelector('[data-nd-off-toggle]');
  var offBody = offBox && offBox.querySelector('.nd-off-body');
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var OPEN_KEY = 'dark-nav-off-open';
  function store(v) { try { if (v == null) localStorage.removeItem(OPEN_KEY); else localStorage.setItem(OPEN_KEY, v); } catch (_) { /* no storage */ } }
  function stored() { try { return localStorage.getItem(OPEN_KEY); } catch (_) { return null; } }
  function offOpen() { return offHead && offHead.getAttribute('aria-expanded') === 'true'; }
  function setOffOpen(open, animate) {
    if (!offHead) return;
    offHead.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      offBody.hidden = false;
      if (animate && !calm) { offBody.classList.add('is-closing'); void offBody.offsetHeight; }
      offBody.classList.remove('is-closing');
    } else if (animate && !calm) {
      offBody.classList.add('is-closing');
      setTimeout(function () { if (!offOpen()) offBody.hidden = true; }, 240);
    } else { offBody.hidden = true; }
  }
  function syncOff() {
    if (!offBox) return;
    var n = offList.querySelectorAll('[data-nd-item]').length;
    var c = offBox.querySelector('[data-nd-off-count]');
    if (c && String(n) !== c.textContent) { c.textContent = n; c.classList.remove('is-bump'); void c.offsetWidth; c.classList.add('is-bump'); }
    offBox.hidden = n === 0;
    document.querySelectorAll('[data-nd-group]').forEach(function (g) { g.hidden = !g.querySelector('[data-nd-item]'); });
  }
  if (offHead) {
    if (offHead.getAttribute('aria-expanded') !== 'true' && stored() === '1') setOffOpen(true, false);
    offHead.addEventListener('click', function () { var open = !offOpen(); setOffOpen(open, true); store(open ? '1' : null); });
  }
  // the item leaves its place (its height folds), then unfolds in the other list
  function navMove(key, on) {
    var item = document.querySelector('[data-nd-item="' + key + '"]');
    if (!item || !offList) return;
    var target = on ? document.querySelector('[data-nd-group="' + item.getAttribute('data-nd-home') + '"] .nd-list') : offList;
    if (!target || item.parentNode === target) return;
    var order = Number(item.getAttribute('data-nd-order'));
    function insert() {
      var before = null;
      Array.prototype.some.call(target.querySelectorAll(':scope > [data-nd-item]'), function (x) { if (Number(x.getAttribute('data-nd-order')) > order) { before = x; return true; } return false; });
      target.insertBefore(item, before);
      if (on) { var g = target.closest('[data-nd-group]'); if (g) g.hidden = false; }
      if (!on) offBox.hidden = false;
    }
    if (calm) { insert(); syncOff(); return; }
    var h = item.offsetHeight;
    item.style.height = h + 'px';
    item.classList.add('is-moving');
    void item.offsetHeight;
    item.style.height = '0px';
    item.classList.add('is-gone');
    setTimeout(function () {
      insert();
      var shown = target.offsetParent !== null; // the closed «Отключённые модули» list: just the counter moves
      syncOff();
      if (!shown) { item.classList.remove('is-moving', 'is-gone'); item.style.height = ''; return; }
      var full = item.scrollHeight;
      void item.offsetHeight;
      item.style.height = full + 'px';
      item.classList.remove('is-gone');
      item.classList.add('is-arrived');
      setTimeout(function () { item.classList.remove('is-moving'); item.style.height = ''; }, 260);
      setTimeout(function () { item.classList.remove('is-arrived'); }, 950);
    }, 240);
  }

  function toast(text, bad) { if (window.flashToast) window.flashToast(text, bad); }

  // What switching it off means, and the modules that need it (only those that are on).
  function askOff(m) {
    var extra = document.createElement('div');
    extra.className = 'mod-ask';
    var cmds = (m.commands || []).filter(function (c) { return !/[A-Z]/.test(c); });
    var ul = document.createElement('ul');
    function li(text, keep) { var x = document.createElement('li'); x.textContent = text; if (keep) x.className = 'keep'; ul.appendChild(x); }
    li(cmds.length ? 'Перестанут работать команды: ' + cmds.map(function (c) { return '/' + c; }).join(', ') : 'Бот перестанет это выполнять на всём сервере');
    li('Настройки и данные сохранятся — после включения всё вернётся', true);
    extra.appendChild(ul);
    var deps = MODS.filter(function (d) { return d.on && d.switchable && (d.depends || []).indexOf(m.key) >= 0; });
    if (deps.length) {
      var box = document.createElement('div'); box.className = 'mod-deps';
      var cap = document.createElement('b'); cap.textContent = 'Эти модули используют его:'; box.appendChild(cap);
      deps.forEach(function (d) {
        var l = document.createElement('label'); var c = document.createElement('input');
        c.type = 'checkbox'; c.checked = true; c.value = d.key;
        l.appendChild(c); l.appendChild(document.createTextNode(' Выключить и «' + d.title + '»'));
        box.appendChild(l);
      });
      extra.appendChild(box);
    }
    var ask = window.darkConfirm;
    return ask('Выключить модуль «' + m.title + '»?', { ok: 'Выключить', extra: extra }).then(function (yes) {
      if (!yes) return null;
      return Array.prototype.filter.call(extra.querySelectorAll('.mod-deps input'), function (c) { return c.checked; }).map(function (c) { return c.value; });
    });
  }

  function change(key, on, reload, input) {
    var m = byKey[key] || { key: key, title: input ? input.getAttribute('data-mod-title') : key, commands: [] };
    var go = on ? Promise.resolve([]) : askOff(m);
    return go.then(function (also) {
      if (also === null) { if (input) input.checked = !on; return; }
      document.querySelectorAll('[data-mod-switch="' + key + '"]').forEach(function (i) { i.disabled = true; });
      return post(key, on, also).then(function (res) {
        (res.changed || [key]).forEach(function (k) { reflect(k, k === key ? on : false); });
        if (reload) { location.reload(); return; }
        toast(on ? 'Модуль «' + m.title + '» включён' : 'Модуль «' + m.title + '» выключен');
      }).catch(function () {
        if (input) input.checked = !on;
        toast('Не удалось сохранить. Обновите страницу и попробуйте ещё раз', true);
      }).then(function () {
        document.querySelectorAll('[data-mod-switch="' + key + '"]').forEach(function (i) { i.disabled = false; });
      });
    });
  }

  document.addEventListener('change', function (e) {
    var i = e.target;
    if (!i.matches || !i.matches('input[data-mod-switch]')) return;
    var key = i.getAttribute('data-mod-switch');
    // the page of this very module changes with it (the "switched off" notice), so it is reloaded
    var reload = i.hasAttribute('data-mod-reload') || bar.getAttribute('data-page-mods') && (' ' + bar.getAttribute('data-page-mods') + ' ').indexOf(' ' + key + ' ') >= 0;
    change(key, i.checked, reload, i);
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-mod-enable]');
    if (!b) return;
    b.disabled = true;
    change(b.getAttribute('data-mod-enable'), true, true, null);
  });
})();
