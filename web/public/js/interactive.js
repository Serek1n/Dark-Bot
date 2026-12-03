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
  kind.addEventListener('change', sync);
  sync();
})();
