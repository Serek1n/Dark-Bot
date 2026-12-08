// Tables and small helpers: the search box above a table and copy buttons.

// --- A search box above a table: data-filter-table="<table id>" hides the rows whose data-filter-text does not match.
(function () {
  document.querySelectorAll('[data-filter-table]').forEach(function (inp) {
    var table = document.getElementById(inp.getAttribute('data-filter-table'));
    if (!table) return;
    inp.addEventListener('input', function () {
      var q = inp.value.trim().toLowerCase();
      table.querySelectorAll('tbody tr').forEach(function (tr) { tr.hidden = Boolean(q) && (tr.getAttribute('data-filter-text') || tr.textContent.toLowerCase()).indexOf(q) < 0; });
    });
  });
  document.querySelectorAll('input.switch').forEach(function (s) { s.setAttribute('role', 'switch'); });
})();

// --- [data-copy]: a button that copies its text (e.g. the Platega callback address) and says so
(function () {
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-copy]');
    if (!b) return;
    var text = b.getAttribute('data-copy');
    var ok = function () { if (window.flashToast) window.flashToast('Скопировано'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, function () {});
  });
})();
