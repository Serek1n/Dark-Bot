// Windows over the page: the confirmation dialog (window.darkConfirm), notices (window.flashToast) and the slide-over
// drawer for add forms.

// Shared by the windows over the page (here and in ui-nav.js): what Tab can reach inside a window, a Tab loop that keeps
// the focus inside it, and «inert» on the rest of the page while it is open (a screen reader and Tab do not reach it).
(function () {
  var SEL = 'a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
  function focusables(root) {
    return Array.prototype.filter.call(root.querySelectorAll(SEL), function (el) {
      if (el.matches('select.fs-native')) return false; // the native list behind a custom one: its visible .fs-btn takes the focus
      if (el.closest('[inert]') || el.closest('[hidden]')) return false;
      return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    });
  }
  function trapTab(root, e) {
    if (e.key !== 'Tab') return;
    var items = focusables(root);
    if (!items.length) { e.preventDefault(); return; }
    var first = items[0], last = items[items.length - 1], at = items.indexOf(document.activeElement);
    if (at === -1) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    else if (e.shiftKey && at === 0) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === items.length - 1) { e.preventDefault(); first.focus(); }
  }
  // inert on everything on the page but the given windows: the siblings of each window and of every block around it,
  // up to <body> (a window may sit inside the page layout, like the side menu); the returned function takes it off again
  function inertOthers(keep) {
    if (window.darkCloseSelect) window.darkCloseSelect();
    var list = [].concat(keep).filter(Boolean);
    var hidden = [];
    var keeps = function (el) { return list.some(function (k) { return k === el || el.contains(k); }); };
    var skip = function (el) { return el.tagName === 'SCRIPT' || el.inert || el.classList.contains('toast-stack'); }; // notices stay readable
    var levels = [];
    list.forEach(function (k) { for (var el = k; el && el !== document.body && el.parentElement; el = el.parentElement) if (levels.indexOf(el.parentElement) < 0) levels.push(el.parentElement); });
    levels.forEach(function (parent) {
      Array.prototype.forEach.call(parent.children, function (el) { if (keeps(el) || skip(el) || levels.indexOf(el) >= 0) return; el.inert = true; hidden.push(el); });
    });
    return function () { hidden.forEach(function (el) { el.inert = false; }); };
  }
  window.darkFocus = { focusables: focusables, trapTab: trapTab, inertOthers: inertOthers };
})();

// Confirmation in the panel's own window.
(function () {
  // 10) Confirmation in the panel's own window instead of the browser's grey box: it says what will happen, the
  //     dangerous button is red and "Отмена" has the focus, so Enter on a stray press cancels. Used by forms and
  //     buttons with data-confirm (the text) and by scripts through window.darkConfirm(text, options) → Promise<boolean>.
  var askOpen = null;
  function darkConfirm(text, opts) {
    opts = opts || {};
    if (askOpen) askOpen(false);
    return new Promise(function (resolve) {
      var opener = document.activeElement;
      var box = document.createElement('div'); box.className = 'ask';
      box.innerHTML = '<div class="ask-panel" role="alertdialog" aria-modal="true" aria-labelledby="askText"><p class="ask-text" id="askText"></p><div class="ask-row"><button type="button" class="btn btn-secondary ask-no"></button><button type="button" class="btn ask-yes"></button></div></div>';
      box.querySelector('.ask-text').textContent = text;
      if (opts.extra) box.querySelector('.ask-panel').insertBefore(opts.extra, box.querySelector('.ask-row')); // more than a sentence: a list, choices
      var yes = box.querySelector('.ask-yes'), no = box.querySelector('.ask-no');
      yes.textContent = opts.ok || 'Да'; no.textContent = opts.cancel || 'Отмена';
      if (opts.danger !== false) yes.classList.add('btn-danger');
      document.body.appendChild(box);
      var restore = window.darkFocus.inertOthers(box);
      requestAnimationFrame(function () { box.classList.add('in'); });
      no.focus();
      function done(v) {
        if (askOpen !== done) return; askOpen = null;
        restore();
        box.remove(); document.removeEventListener('keydown', key, true);
        if (opener && opener.focus && document.contains(opener)) opener.focus();
        resolve(v);
      }
      function key(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
        else window.darkFocus.trapTab(box, e); // every control of the window, the extra part (opts.extra) included
      }
      askOpen = done;
      yes.addEventListener('click', function () { done(true); });
      no.addEventListener('click', function () { done(false); });
      box.addEventListener('mousedown', function (e) { if (e.target === box) done(false); });
      document.addEventListener('keydown', key, true);
    });
  }
  window.darkConfirm = darkConfirm;
  // a form with data-confirm: asked once, then sent as it would have been (with the same button)
  document.addEventListener('submit', function (e) {
    var f = e.target; var text = f && f.getAttribute && f.getAttribute('data-confirm');
    if (!text) return;
    if (f.__confirmed) { f.__confirmed = false; return; }
    e.preventDefault(); e.stopPropagation();
    var by = e.submitter || null;
    var askText = (by && by.getAttribute('data-confirm')) || text;
    darkConfirm(askText, { ok: f.getAttribute('data-confirm-ok') || (by && by.getAttribute('data-confirm-ok')) || 'Да', danger: !f.hasAttribute('data-confirm-soft') }).then(function (ok) {
      if (!ok) return; f.__confirmed = true;
      if (f.requestSubmit) f.requestSubmit(by && by.form === f ? by : undefined); else f.submit();
    });
  }, true);
  // a single button with its own question (in a form that otherwise needs none)
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[data-confirm]');
    if (!b || !b.form || b.form.hasAttribute('data-confirm')) return;
    if (b.__confirmed) { b.__confirmed = false; return; }
    e.preventDefault(); e.stopPropagation();
    darkConfirm(b.getAttribute('data-confirm'), { ok: b.getAttribute('data-confirm-ok') || 'Да' }).then(function (ok) {
      if (!ok) return; b.__confirmed = true; b.click();
    });
  }, true);
  // a read-only field with a link: one click selects it whole
  document.addEventListener('click', function (e) { var t = e.target; if (t && t.matches && t.matches('input[data-select-all]')) t.select(); });
})();

// Notices after an action (web/views/partials/flash.ejs) and from scripts: one component, one queue. They sit in a stack
// in the corner (at most three at once, the rest wait their turn); each goes away by itself (an error later than a
// success), hovering or focusing holds it, the cross closes it at once. The query that brought a server notice
// (?msg=…, ?error=…) is taken out of the address, so a reload does not repeat it.
// window.flashToast(text, error) shows one from a script (e.g. «Ссылка скопирована»); window.darkToast is the older name.
(function () {
  var MAX = 3;
  var waiting = [];
  var stack = null;
  var ICON = { ok: 'M4.5 10.5L8.2 14L15.5 6', error: 'M10 6V11M10 14H10.01' };
  function holder() {
    if (stack && stack.isConnected) return stack;
    stack = document.createElement('div');
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
    return stack;
  }
  function shown() { return holder().querySelectorAll('.toast.flash:not(.leaving)').length; }
  function next() { while (waiting.length && shown() < MAX) wire(waiting.shift()); }
  function wire(t) {
    holder().appendChild(t); // out of the page's flow, whatever block it was written in
    var gone = function () {
      if (t.classList.contains('leaving')) return;
      clearTimeout(timer);
      t.classList.add('leaving');
      setTimeout(function () { t.remove(); next(); }, 200);
    };
    t.querySelector('[data-flash-x]').addEventListener('click', gone);
    var err = t.getAttribute('data-flash') !== 'ok';
    var long = t.textContent.trim().length > 90;
    var timer = setTimeout(gone, err ? (long ? 10000 : 7000) : (long ? 8000 : 4500));
    var hold = function () { clearTimeout(timer); };
    var resume = function () { clearTimeout(timer); timer = setTimeout(gone, err ? 4000 : 2500); };
    t.addEventListener('mouseenter', hold); t.addEventListener('focusin', hold);
    t.addEventListener('mouseleave', resume); t.addEventListener('focusout', resume);
  }
  function show(t) { if (shown() < MAX) wire(t); else waiting.push(t); }
  window.flashToast = function (text, error) {
    var t = document.createElement('div');
    t.className = 'toast flash' + (error ? ' error' : ''); t.setAttribute('role', error ? 'alert' : 'status'); t.setAttribute('data-flash', error ? 'error' : 'ok');
    t.innerHTML = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (error ? ICON.error : ICON.ok) + '"/></svg><span></span><button type="button" class="toast-x" data-flash-x aria-label="Закрыть">×</button>';
    t.querySelector('span').textContent = text;
    show(t);
  };
  window.darkToast = window.flashToast;
  var all = document.querySelectorAll('[data-flash]');
  if (!all.length) return;
  var params = new URLSearchParams(location.search); var changed = false;
  Array.prototype.forEach.call(all, function (t) {
    show(t);
    (t.getAttribute('data-flash-param') || '').split(',').forEach(function (k) { k = k.trim(); if (k && params.has(k)) { params.delete(k); changed = true; } });
  });
  if (changed) { var q = params.toString(); history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash); }
})();

// --- Slide-over drawer: a form marked data-drawer="Title" is shown in a panel from the right instead of sitting above its
// table; buttons with data-drawer-open="<form id>" open it. Without scripts the form simply stays on the page.
(function () {
  var forms = document.querySelectorAll('form[data-drawer]');
  if (!forms.length) return;
  var back = document.createElement('div'); back.className = 'drawer-back'; back.hidden = true;
  document.body.appendChild(back);
  var opened = null, returnTo = null, unInert = null, hideBackdrop = 0;
  function close() {
    if (!opened) return;
    var d = opened; opened = null;
    if (window.darkCloseSelect) window.darkCloseSelect();
    if (unInert) { unInert(); unInert = null; }
    d.classList.remove('open'); back.classList.remove('open'); document.body.classList.remove('drawer-on');
    d.inert = true;
    d.hideTimer = setTimeout(function () { d.hidden = true; d.inert = false; }, 200);
    hideBackdrop = setTimeout(function () { back.hidden = true; }, 200);
    if (returnTo && returnTo.focus) returnTo.focus({ preventScroll: true });
  }
  function open(d, from) {
    if (opened) close();
    returnTo = from || document.activeElement;
    clearTimeout(d.hideTimer); clearTimeout(hideBackdrop);
    d.inert = false; d.hidden = false; back.hidden = false;
    requestAnimationFrame(function () { if (opened === d) { d.classList.add('open'); back.classList.add('open'); } });
    document.body.classList.add('drawer-on');
    opened = d;
    unInert = window.darkFocus.inertOthers([d, back]);
    setTimeout(function () {
      if (opened !== d || d.contains(document.activeElement)) return;
      var first = !window.matchMedia('(pointer: coarse)').matches &&
        window.darkFocus.focusables(d).filter(function (el) { return el.matches('input, select, textarea, .fs-btn'); })[0];
      (first || d.querySelector('.drawer-close')).focus({ preventScroll: true });
    }, 60);
  }
  var byId = Object.create(null);
  forms.forEach(function (f) {
    var d = document.createElement('aside');
    d.className = 'drawer'; d.hidden = true;
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
    var hid = 'dr-' + (f.id || Math.random().toString(36).slice(2));
    d.setAttribute('aria-labelledby', hid);
    d.innerHTML = '<div class="drawer-head"><h2></h2><button type="button" class="drawer-close"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M5 5L15 15M15 5L5 15"/></svg></button></div><div class="drawer-body"></div>';
    d.querySelector('h2').id = hid;
    d.querySelector('h2').textContent = f.getAttribute('data-drawer');
    d.querySelector('.drawer-close').setAttribute('aria-label', 'Закрыть');
    d.querySelector('.drawer-close').addEventListener('click', close);
    var keep = f.querySelector('.hint[role=status], [data-keep-open]');
    f.parentNode.insertBefore(document.createComment('drawer: ' + (f.id || '')), f);
    d.querySelector('.drawer-body').appendChild(f);
    document.body.appendChild(d);
    if (f.id) byId[f.id] = d;
    // a result of the last action, or a link straight to the form (#id): open it right away
    if (keep || (f.id && location.hash === '#' + f.id)) setTimeout(function () { open(d); }, 50);
  });
  document.querySelectorAll('[data-drawer-open]').forEach(function (b) {
    if (byId[b.getAttribute('data-drawer-open')]) b.hidden = false;
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-drawer-open]');
    if (!b) return;
    var d = byId[b.getAttribute('data-drawer-open')];
    if (!d) return;
    e.preventDefault();
    // a row's button fills the form with its member
    var f = d.querySelector('form');
    if (b.hasAttribute('data-fill-user') && f && f.elements.userId) {
      f.elements.userId.value = b.getAttribute('data-fill-user');
      var out = f.querySelector('[data-fill-name-out]'); if (out) out.textContent = b.getAttribute('data-fill-name') || '';
    }
    open(d, b);
  });
  back.addEventListener('click', close);
  document.addEventListener('keydown', function (e) {
    if (!opened) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    window.darkFocus.trapTab(opened, e);
  });
})();
