// The design gallery's form of a new panel theme (web/views/designs/new.ejs): each colour field and its picker follow each
// other, and the small page beside them shows the theme as it is typed.
(function () {
  var HEX = /^#[0-9a-f]{6}$/i;
  var form = document.querySelector('[data-dz-new]');
  if (!form) return;
  var swatch = form.querySelector('.dz-swatch');
  function val(k) { var i = form.querySelector('[name="c_' + k + '"]'); return i && HEX.test(i.value.trim()) ? i.value.trim() : null; }
  function paint() {
    if (!swatch) return;
    var set = function (sel, prop, k) { var c = val(k); var el = swatch.querySelectorAll(sel); if (!c) return; Array.prototype.forEach.call(el, function (e) { e.style[prop] = c; }); };
    if (val('ink')) swatch.style.background = val('ink');
    if (val('hairline')) swatch.style.borderColor = val('hairline');
    set('.dz-sw-rail', 'background', 'rail');
    set('.dz-sw-rail i:first-child', 'background', 'ember');
    set('.dz-sw-rail i + i', 'background', 'fog');
    set('.dz-sw-card', 'background', 'panel');
    set('.dz-sw-card', 'borderColor', 'hairline');
    set('.dz-sw-card b', 'color', 'paper');
    set('.dz-sw-card small', 'color', 'fog');
    set('.dz-sw-row', 'background', 'raised');
    set('.dz-sw-btn', 'background', 'ember');
  }
  Array.prototype.forEach.call(form.querySelectorAll('.look-hex'), function (box) {
    var pick = box.querySelector('[data-hex-pick]'); var text = box.querySelector('input[type=text]');
    pick.addEventListener('input', function () { text.value = pick.value; paint(); });
    text.addEventListener('input', function () { if (HEX.test(text.value.trim())) pick.value = text.value.trim(); paint(); });
  });
  paint();
}());
