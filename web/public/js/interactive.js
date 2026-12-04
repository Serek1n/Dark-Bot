// The "Интерактивные сообщения" form: show more item rows, and the fields that fit buttons or a list.
(function () {
  var more = document.getElementById('imMore');
  var kind = document.getElementById('imKind');
  if (!more || !kind) return;
  // a new row from the template, up to the limit of the message (25: what Discord shows in one message)
  var tpl = document.getElementById('imItemTpl'); var box = document.querySelector('.im-items');
  var max = Number(more.getAttribute('data-max')) || 25;
  more.addEventListener('click', function () {
    if (!tpl || !box) return;
    box.appendChild(tpl.content.cloneNode(true));
    sync();
    var rows = box.querySelectorAll('.im-item'); var last = rows[rows.length - 1];
    var f = last && last.querySelector('input[name=label]'); if (f) f.focus();
    more.hidden = rows.length >= max;
  });
  function sync() {
    var list = kind.value === 'select';
    Array.prototype.forEach.call(document.querySelectorAll('.im-select-only'), function (el) { el.hidden = !list; });
    Array.prototype.forEach.call(document.querySelectorAll('.im-buttons-only'), function (el) { el.hidden = list; });
  }
  // order of the items: ↑/↓, ✕ and dragging by ⋮⋮ (the form sends the rows in the order on screen)
  function count() { more.hidden = box.querySelectorAll('.im-item').length >= max; }
  if (box) {
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-im]'); if (!b) return;
      var row = b.closest('.im-item'); var what = b.getAttribute('data-im');
      if (what === 'up' && row.previousElementSibling) box.insertBefore(row, row.previousElementSibling);
      else if (what === 'down' && row.nextElementSibling) box.insertBefore(row.nextElementSibling, row);
      else if (what === 'del') { if (box.querySelectorAll('.im-item').length > 1) row.remove(); else row.querySelectorAll('input').forEach(function (i) { i.value = ''; }); count(); return; }
      b.focus();
    });
    var dragged = null;
    box.addEventListener('dragstart', function (e) {
      if (!e.target.closest || !e.target.closest('.im-grip')) return;
      dragged = e.target.closest('.im-item'); dragged.classList.add('im-drag');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); e.dataTransfer.setDragImage(dragged, 10, 10); } catch (_) { /* old browsers */ }
    });
    box.addEventListener('dragover', function (e) {
      if (!dragged) return; e.preventDefault();
      var over = e.target.closest('.im-item'); if (!over || over === dragged) return;
      var r = over.getBoundingClientRect();
      box.insertBefore(dragged, e.clientY > r.top + r.height / 2 ? over.nextElementSibling : over);
    });
    box.addEventListener('dragend', function () { if (dragged) dragged.classList.remove('im-drag'); dragged = null; });
  }
  kind.addEventListener('change', sync);
  sync();
})();
