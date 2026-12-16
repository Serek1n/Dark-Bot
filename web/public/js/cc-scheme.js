// Свои команды: the scheme of the rule being edited — «Когда → Если → Сделать / Иначе» — drawn from the form and redrawn
// on every change, so the whole rule (with its delay and the «otherwise» branch) is seen at once before saving.
(function () {
  var box = document.querySelector('[data-cc-scheme]');
  if (!box) return;
  var form = box.closest('form');
  var prefix = box.getAttribute('data-prefix') || '!';
  var q = function (s) { return form.querySelector(s); };
  var val = function (n) { var el = q('[name="' + n + '"]'); return el ? String(el.value || '').trim() : ''; };
  var on = function (n) { var el = q('[name="' + n + '"]'); return Boolean(el && el.checked); };
  var picked = function (n) { return Array.prototype.slice.call(form.querySelectorAll('[name="' + n + '"]:checked')).map(function (el) { var s = el.parentNode.querySelector('span'); return s ? s.textContent : el.value; }); };
  var optText = function (n) { var el = q('[name="' + n + '"]'); if (!el || !el.value) return ''; var o = el.options[el.selectedIndex]; return o ? o.textContent : ''; };
  var num = function (n) { var v = Number(val(n)); return isFinite(v) && v > 0 ? Math.floor(v) : 0; };
  var short = function (t) { return t.length > 40 ? t.slice(0, 40) + '…' : t; };

  function node(cls, title, items, empty) {
    var el = document.createElement('div'); el.className = 'cc-node ' + cls;
    var h = document.createElement('div'); h.className = 'cc-node-title'; h.textContent = title; el.appendChild(h);
    var ul = document.createElement('ul');
    (items.length ? items : [empty]).forEach(function (t) { var li = document.createElement('li'); li.textContent = t; if (!items.length) li.className = 'muted'; ul.appendChild(li); });
    el.appendChild(ul);
    return el;
  }
  function arrow(text) { var a = document.createElement('div'); a.className = 'cc-arrow'; a.setAttribute('aria-hidden', 'true'); a.textContent = text || '→'; return a; }

  function draw() {
    var kind = val('kind') || 'command';
    var when = [];
    if (kind === 'command') when.push(val('trigger') ? 'сообщение ' + prefix + val('trigger').replace(/^\S*?(\S+)$/, '$1') : 'команда (слово не задано)');
    else if (kind === 'keyword') when.push(val('trigger') ? 'в сообщении есть «' + short(val('trigger')) + '»' : 'ключевое слово (не задано)');
    else if (kind === 'join') when.push('участник зашёл на сервер');
    else if (kind === 'event') when.push(optText('eventKey') ? 'событие: ' + optText('eventKey').toLowerCase() : 'событие (не выбрано)');
    else when.push(optText('roleKey') ? 'выдана роль ' + optText('roleKey') : 'выдана роль (не выбрана)');

    var cond = [];
    var r = picked('cond_roles'); if (r.length) cond.push('есть роль: ' + r.join(', '));
    var nr = picked('cond_notRoles'); if (nr.length) cond.push('нет роли: ' + nr.join(', '));
    var ch = picked('cond_channels'); if (ch.length && kind !== 'join' && kind !== 'role' && kind !== 'event') cond.push('в канале: ' + ch.join(', '));
    if (num('cond_minBalance')) cond.push('баланс ≥ ' + num('cond_minBalance'));

    var act = [];
    var delay = num('act_delayMin');
    if (delay) act.push('подождать ' + delay + ' мин');
    if (on('act_reply')) act.push(val('response') ? 'ответить: «' + short(val('response')) + '»' : 'ответить (эмбедом)');
    if (optText('act_giveRole')) act.push('выдать ' + optText('act_giveRole'));
    if (optText('act_takeRole')) act.push('снять ' + optText('act_takeRole'));
    if (num('act_xp')) act.push('+' + num('act_xp') + ' опыта');
    if (num('act_coins')) act.push('+' + num('act_coins') + ' монет');
    if (on('act_thread') && kind !== 'join' && kind !== 'role' && kind !== 'event') act.push(delay ? 'ветка не откроется: есть задержка' : 'открыть приватную ветку');

    var els = [];
    if (val('else_response')) els.push('ответить: «' + short(val('else_response')) + '»');
    if (optText('else_giveRole')) els.push('выдать ' + optText('else_giveRole'));
    if (optText('else_takeRole')) els.push('снять ' + optText('else_takeRole'));

    box.textContent = '';
    var row = document.createElement('div'); row.className = 'cc-flow';
    row.appendChild(node('cc-when', 'Когда', when, ''));
    row.appendChild(arrow());
    row.appendChild(node('cc-if', 'Если', cond, 'всегда'));
    row.appendChild(arrow('да →'));
    row.appendChild(node('cc-then', 'Сделать', act, 'ничего — добавьте действие'));
    box.appendChild(row);
    if (cond.length) {
      var row2 = document.createElement('div'); row2.className = 'cc-flow cc-flow-else';
      row2.appendChild(arrow('нет →'));
      row2.appendChild(node('cc-else', 'Иначе', els, 'промолчать'));
      box.appendChild(row2);
    }
    var cd = num('cooldownSec');
    var foot = document.createElement('p'); foot.className = 'hint m-0';
    foot.textContent = 'Перезарядка для участника: ' + (cd || 0) + ' с. Не больше 60 срабатываний в минуту на сервер.';
    box.appendChild(foot);
  }
  form.addEventListener('input', draw);
  form.addEventListener('change', draw);
  draw();
})();
