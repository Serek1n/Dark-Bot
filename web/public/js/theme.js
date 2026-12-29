// Colour theme (dark / light) and the pinned state of the side menu. The choices stay in
// this browser only.
// Loaded in <head> without defer so the right theme is on the page before it is first painted (no flash).
// window.darkFmt('Готово: импортировано {0}, пропущено {1}.', a, b): a whole sentence with its slots is one string, so the
// English panel gets it from i18n/en.json as one sentence (web/i18n.js translates whole string literals of the scripts).
if (typeof window !== 'undefined') window.darkFmt = function (text) {
  var args = arguments;
  return String(text).replace(/\{(\d+)\}/g, function (m, i) { var v = args[Number(i) + 1]; return v == null ? '' : String(v); });
};
(function () {
  var root = document.documentElement;
  function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function write(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private window: the choice just is not remembered */ } }

  // The account-scoped choice is read before paint, including on the server picker.
  var viewer = document.currentScript && document.currentScript.getAttribute('data-viewer');
  if (viewer && /^\/dashboard(?:\/|$)/.test(location.pathname)) {
    var layoutKey = 'dark-layout:' + viewer;
    function applyLayout(value) {
      var layout = ['classic', 'orbit', 'dusk'].includes(value) ? value : 'dusk';
      root.setAttribute('data-layout', layout);
      document.querySelectorAll('[data-layout-choice]').forEach(function (field) { field.value = layout; });
    }
    applyLayout(read(layoutKey));
    document.addEventListener('DOMContentLoaded', function () { applyLayout(root.getAttribute('data-layout')); });
    document.addEventListener('change', function (event) {
      if (!event.target.matches('[data-layout-choice]')) return;
      applyLayout(event.target.value);
      write(layoutKey, event.target.value);
    });
    window.addEventListener('storage', function (event) {
      if (event.key === layoutKey) applyLayout(event.newValue);
    });
  }

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f5f8' : '#0e1016');
  }
  var theme = read('dark-theme');
  applyTheme(theme === 'light' ? 'light' : 'dark');
  if (read('dark-rail') === '1') root.classList.add('rail-pinned');
  // the side menu on wide screens: full or folded to icons — only by a click on its button, remembered here
  if (read('dark-sidebar-mini') === '1') root.classList.add('sb-mini');
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-sb-toggle]');
    if (!b) return;
    var mini = root.classList.toggle('sb-mini');
    write('dark-sidebar-mini', mini ? '1' : '0');
    Array.prototype.forEach.call(document.querySelectorAll('[data-sb-toggle]'), function (x) { x.setAttribute('aria-pressed', mini ? 'true' : 'false'); x.setAttribute('aria-label', mini ? 'Развернуть меню' : 'Свернуть меню'); x.setAttribute('title', mini ? 'Развернуть меню' : 'Свернуть меню'); });
  });

  document.addEventListener('DOMContentLoaded', function () {
    function syncPin() {
      var on = root.classList.contains('rail-pinned');
      Array.prototype.forEach.call(document.querySelectorAll('[data-rail-pin]'), function (b) {
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        var label = on ? 'Открепить меню' : 'Закрепить меню';
        b.setAttribute('aria-label', label); b.setAttribute('title', label);
      });
    }
    syncPin();
    document.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-theme-toggle], [data-rail-pin]') : null;
      if (!t) return;
      if (t.hasAttribute('data-theme-toggle')) {
        var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        applyTheme(next); write('dark-theme', next);
      } else {
        var pinned = root.classList.toggle('rail-pinned');
        write('dark-rail', pinned ? '1' : '0'); syncPin();
      }
    });
  });
})();
