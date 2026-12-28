// «Свои команды» → «Код» (views/dashboard/custom-code.ejs): the blocks editor, the code box, examples and «Проверить».
// The blocks become code through js/script-blocks.js — the same file the server builds the saved code with.
(function () {
  'use strict';
  var form = document.getElementById('scForm');
  if (!form || !window.ScriptBlocks) return;
  var SB = window.ScriptBlocks;
  var modeInput = form.querySelector('[data-sc-mode]');
  var blocksInput = form.querySelector('[data-sc-blocks]');
  var tree = form.querySelector('[data-sc-tree]');
  var gen = form.querySelector('[data-sc-gen]');
  var code = form.querySelector('#scCode');
  var len = form.querySelector('[data-sc-len]');
  var roles = []; var channels = [];
  try { roles = JSON.parse(tree.getAttribute('data-roles') || '[]'); channels = JSON.parse(tree.getAttribute('data-channels') || '[]'); } catch (e) { /* empty lists */ }
  var roleName = function (id) { var r = roles.filter(function (x) { return x.id === id; })[0]; return r ? '@' + r.name : id; };
  var chName = function (id) { var c = channels.filter(function (x) { return x.id === id; })[0]; return c ? '#' + c.name : id; };

  var state = { steps: [] };
  try { var saved = JSON.parse(blocksInput.value || 'null'); if (saved && Array.isArray(saved.steps)) state = saved; } catch (e) { /* start fresh */ }
  if (!state.steps.length) state.steps = [{ t: 'reply', text: 'Привет, {name}!' }];

  // ---- small DOM helpers (all text goes in as text, never as HTML) ----
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (attrs[k] == null) return;
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (k === 'value') n.value = attrs[k];
      else if (k === 'checked') n.checked = Boolean(attrs[k]);
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (k) { if (k) n.appendChild(k); });
    return n;
  }
  var uid = 0;
  function field(label, control) { var id = 'scf' + (++uid); control.id = id; return el('div', { class: 'fld' }, [el('label', { for: id, text: label }), control]); }
  function select(items, value, onChange, empty) {
    var s = el('select', { onchange: function () { onChange(s.value); } });
    if (empty) s.appendChild(el('option', { value: '', text: empty }));
    items.forEach(function (it) { s.appendChild(el('option', { value: it[0], text: it[1] })); });
    s.value = value == null ? '' : value;
    return s;
  }
  function input(type, value, onInput, extra) { var i = el('input', Object.assign({ type: type, value: value == null ? '' : value }, extra || {})); i.addEventListener('input', function () { onInput(type === 'checkbox' ? i.checked : i.value); }); if (type === 'checkbox') { i.checked = Boolean(value); i.addEventListener('change', function () { onInput(i.checked); }); } return i; }
  function check(label, value, onInput) { return el('label', { class: 'checkbox-row' }, [input('checkbox', value, onInput), el('span', { text: label })]); }
  var roleItems = function () { return roles.map(function (r) { return [r.id, '@' + r.name]; }); };
  var chItems = function () { return channels.map(function (c) { return [c.id, '#' + c.name]; }); };

  function sync() {
    var c = SB.generate(state);
    blocksInput.value = JSON.stringify(state);
    if (gen) gen.textContent = c;
    return c;
  }

  // ---- the fields of each kind of step ----
  function messageFields(st, box) {
    box.appendChild(field('Текст', (function () { var t = el('textarea', { rows: '3', maxlength: '2000', value: st.text || '' }); t.value = st.text || ''; t.addEventListener('input', function () { st.text = t.value; sync(); }); return t; })()));
    var card = el('div', { class: 'fld-pair' }, [
      field('Заголовок', input('text', st.title, function (v) { st.title = v; sync(); }, { maxlength: '256' })),
      field('Цвет полосы', input('color', st.color || '#9a93ff', function (v) { st.color = v; sync(); }))
    ]);
    card.style.display = st.card ? '' : 'none'; // .fld-pair is a grid: [hidden] alone does not hide it
    box.appendChild(check('Карточкой (эмбед)', st.card, function (v) { st.card = v; card.style.display = v ? '' : 'none'; sync(); }));
    box.appendChild(card);
    // buttons: pressing one runs this script again with event.type 'button' (check it with «Если… нажата кнопка»)
    var list = el('div', { class: 'sc-btns' });
    function drawButtons() {
      list.textContent = '';
      (st.buttons || []).forEach(function (b, i) {
        list.appendChild(el('div', { class: 'sc-btn-row' }, [
          input('text', b.label, function (v) { b.label = v; sync(); }, { maxlength: '80', placeholder: 'Надпись', 'aria-label': 'Надпись кнопки' }),
          input('text', b.id, function (v) { b.id = v.replace(/[^\w-]/g, ''); sync(); }, { maxlength: '40', placeholder: 'id', 'aria-label': 'ID кнопки', class: 'mono' }),
          select([['secondary', 'Серая'], ['primary', 'Синяя'], ['success', 'Зелёная'], ['danger', 'Красная']], b.style || 'secondary', function (v) { b.style = v; sync(); }),
          el('button', { type: 'button', class: 'btn btn-sm btn-secondary', 'aria-label': 'Убрать кнопку', text: '✕', onclick: function () { st.buttons.splice(i, 1); drawButtons(); sync(); } })
        ]));
      });
      if ((st.buttons || []).length < 5) list.appendChild(el('button', { type: 'button', class: 'btn btn-sm btn-secondary', text: '+ Кнопка', onclick: function () { st.buttons = st.buttons || []; st.buttons.push({ label: '', id: 'b' + (st.buttons.length + 1), style: 'secondary' }); drawButtons(); sync(); } }));
    }
    drawButtons();
    box.appendChild(list);
    box.appendChild(check('Видно только нажавшему (для ответа на кнопку)', st.hidden, function (v) { st.hidden = v; sync(); }));
  }
  var COND_ORDER = ['hasRole', 'notRole', 'textHas', 'argIs', 'button', 'chance', 'countAtLeast', 'channel'];
  function condValue(st, holder) {
    holder.textContent = '';
    var k = st.c.k; var set = function (v) { st.c.v = v; sync(); };
    if (k === 'hasRole' || k === 'notRole') holder.appendChild(field('Роль', select(roleItems(), st.c.v, set, '— выберите роль —')));
    else if (k === 'channel') holder.appendChild(field('Канал', select(chItems(), st.c.v, set, '— выберите канал —')));
    else if (k === 'chance' || k === 'countAtLeast') holder.appendChild(field(k === 'chance' ? 'Шанс, %' : 'Число', input('number', st.c.v, set, { min: '0', max: k === 'chance' ? '100' : '1000000000' })));
    else holder.appendChild(field(k === 'button' ? 'ID кнопки' : 'Слово', input('text', st.c.v, set, { maxlength: '100' })));
  }

  function stepBox(list, i, depth) {
    var st = list[i];
    var body = el('div', { class: 'sc-step-body' });
    var head = el('div', { class: 'sc-step-head' }, [
      el('span', { class: 'sc-step-name', text: SB.STEPS[st.t] || st.t }),
      el('span', { class: 'sc-step-tools' }, [
        el('button', { type: 'button', class: 'btn btn-sm btn-secondary', 'aria-label': 'Выше', text: '↑', disabled: i === 0 ? 'disabled' : null, onclick: function () { list.splice(i - 1, 0, list.splice(i, 1)[0]); draw(); } }),
        el('button', { type: 'button', class: 'btn btn-sm btn-secondary', 'aria-label': 'Ниже', text: '↓', onclick: function () { if (i < list.length - 1) { list.splice(i + 1, 0, list.splice(i, 1)[0]); draw(); } } }),
        el('button', { type: 'button', class: 'btn btn-sm btn-danger', 'aria-label': 'Удалить шаг', text: '✕', onclick: function () { list.splice(i, 1); draw(); } })
      ])
    ]);
    switch (st.t) {
      case 'reply': messageFields(st, body); break;
      case 'send': body.appendChild(field('Канал', select(chItems(), st.channel, function (v) { st.channel = v; sync(); }, '— выберите канал —'))); messageFields(st, body); break;
      case 'dm': body.appendChild(field('Текст', (function () { var t = el('textarea', { rows: '2', maxlength: '2000' }); t.value = st.text || ''; t.addEventListener('input', function () { st.text = t.value; sync(); }); return t; })())); break;
      case 'random': body.appendChild(field('Варианты — по одному в строке', (function () { var t = el('textarea', { rows: '3' }); t.value = (st.options || []).join('\n'); t.addEventListener('input', function () { st.options = t.value.split('\n'); sync(); }); return t; })())); break;
      case 'addRole': case 'removeRole': case 'toggleRole': body.appendChild(field('Роль', select(roleItems(), st.role, function (v) { st.role = v; sync(); }, '— выберите роль —'))); break;
      case 'react': body.appendChild(field('Эмодзи', input('text', st.emoji, function (v) { st.emoji = v; sync(); }, { maxlength: '60', placeholder: '👍' }))); break;
      case 'count':
        body.appendChild(el('div', { class: 'fld-pair' }, [
          field('Название счётчика', input('text', st.key, function (v) { st.key = v; sync(); }, { maxlength: '40', placeholder: 'счётчик' })),
          field('Прибавить', input('number', st.by == null ? 1 : st.by, function (v) { st.by = v; sync(); }, { min: '-1000000', max: '1000000' }))
        ]));
        body.appendChild(check('Свой у каждого участника', st.perUser, function (v) { st.perUser = v; sync(); }));
        body.appendChild(el('small', { class: 'hint', text: 'Новое значение доступно в тексте как {count}.' }));
        break;
      case 'if': {
        st.c = st.c || { k: 'hasRole', v: '' }; st.then = st.then || []; st['else'] = st['else'] || [];
        var holder = el('div');
        body.appendChild(el('div', { class: 'fld-pair' }, [
          field('Условие', select(COND_ORDER.map(function (k) { return [k, SB.CONDS[k]]; }), st.c.k, function (v) { st.c = { k: v, v: '' }; condValue(st, holder); sync(); })),
          holder
        ]));
        condValue(st, holder);
        body.appendChild(el('div', { class: 'sc-branch' }, [el('div', { class: 'sc-branch-name', text: 'то' }), listBox(st.then, depth + 1)]));
        body.appendChild(el('div', { class: 'sc-branch' }, [el('div', { class: 'sc-branch-name', text: 'иначе' }), listBox(st['else'], depth + 1)]));
        break;
      }
      default: break;
    }
    return el('div', { class: 'sc-step sc-step-' + st.t }, [head, body.childNodes.length ? body : null]);
  }
  function count(steps) { return (steps || []).reduce(function (n, s) { return n + 1 + (s.t === 'if' ? count(s.then) + count(s['else']) : 0); }, 0); }
  function listBox(list, depth) {
    var box = el('div', { class: 'sc-list' });
    list.forEach(function (_, i) { box.appendChild(stepBox(list, i, depth)); });
    var kinds = Object.keys(SB.STEPS).filter(function (k) { return k !== 'if' || depth < SB.MAX_DEPTH - 1; });
    var add = select(kinds.map(function (k) { return [k, SB.STEPS[k]]; }), '', function (v) {
      if (!v) return;
      if (count(state.steps) >= SB.MAX_STEPS) { add.value = ''; return; }
      var st = { t: v };
      if (v === 'reply' || v === 'send' || v === 'dm') st.text = '';
      if (v === 'if') { st.c = { k: 'hasRole', v: '' }; st.then = []; st['else'] = []; }
      if (v === 'count') { st.key = 'счётчик'; st.by = 1; }
      list.push(st); draw();
    }, '+ Добавить шаг');
    add.setAttribute('aria-label', 'Добавить шаг');
    box.appendChild(el('div', { class: 'sc-add' }, [add]));
    return box;
  }
  function draw() {
    var y = window.scrollY;
    tree.textContent = '';
    tree.appendChild(listBox(state.steps, 0));
    sync();
    window.scrollTo(0, y);
  }
  draw();

  // ---- blocks ⇄ code ----
  function setMode(m) {
    modeInput.value = m;
    form.querySelectorAll('[data-sc-pane]').forEach(function (p) { p.hidden = p.getAttribute('data-sc-pane') !== m; });
    form.querySelectorAll('[data-sc-tab]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-sc-tab') === m)); });
    if (m === 'code' && !code.value.trim()) { code.value = sync(); counter(); }
  }
  form.querySelectorAll('[data-sc-tab]').forEach(function (b) { b.addEventListener('click', function () { setMode(b.getAttribute('data-sc-tab')); }); });
  var toCode = form.querySelector('[data-sc-tocode]');
  if (toCode) toCode.addEventListener('click', function () {
    var go = function () { code.value = sync(); counter(); setMode('code'); code.focus(); };
    if (code.value.trim() && window.darkConfirm) window.darkConfirm('Заменить код в поле «Код» кодом из блоков?').then(function (ok) { if (ok) go(); });
    else go();
  });

  // ---- the code box ----
  function counter() { if (len) len.textContent = code.value.length + ' / ' + code.getAttribute('maxlength'); }
  var tabMoves = false;
  code.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { tabMoves = true; return; } // Esc, then Tab — leave the box with the keyboard
    if (e.key !== 'Tab' || e.shiftKey || tabMoves) { tabMoves = false; return; }
    e.preventDefault();
    var s = code.selectionStart; var en = code.selectionEnd;
    code.value = code.value.slice(0, s) + '  ' + code.value.slice(en);
    code.selectionStart = code.selectionEnd = s + 2;
    counter();
  });
  code.addEventListener('input', counter);
  counter();

  // ---- what starts it ----
  var trig = form.querySelector('[data-sc-trigger]');
  function showTrigger() { form.querySelectorAll('[data-sc-for]').forEach(function (f) { f.hidden = f.getAttribute('data-sc-for') !== trig.value; }); }
  trig.addEventListener('change', showTrigger);
  showTrigger();

  // ---- examples ----
  var templates = [];
  try { templates = JSON.parse((form.querySelector('[data-sc-templates]') || {}).textContent || '[]'); } catch (e) { /* none */ }
  var tplSel = form.querySelector('[data-sc-tpl]');
  if (tplSel) tplSel.addEventListener('change', function () {
    var t = templates.filter(function (x) { return x.key === tplSel.value; })[0];
    if (!t) return;
    var apply = function () {
      code.value = t.code; counter();
      var name = form.querySelector('[name="name"]'); if (!name.value.trim()) name.value = t.title;
      trig.value = t.trigger; showTrigger();
      if (t.trigger === 'command') form.querySelector('[name="key"]').value = t.word;
      if (t.trigger === 'timer') form.querySelector('[name="every"]').value = t.word;
      tplSel.value = '';
    };
    if (code.value.trim() && window.darkConfirm) window.darkConfirm('Заменить текущий код примером?').then(function (ok) { if (ok) apply(); else tplSel.value = ''; });
    else apply();
  });

  // ---- «Проверить» ----
  var out = form.querySelector('[data-sc-out]');
  var runBtn = form.querySelector('[data-sc-run]');
  function describe(fx) {
    var m = fx.message || {};
    var text = typeof m === 'string' ? m : (m.content || (m.embed && (m.embed.title || m.embed.description)) || (m.embeds && m.embeds[0] && (m.embeds[0].title || m.embeds[0].description)) || '');
    var extra = m.buttons && m.buttons.length ? ' · кнопки: ' + m.buttons.map(function (b) { return b.label; }).join(', ') : '';
    switch (fx.type) {
      case 'reply': return 'Ответить: ' + text + extra + (m.ephemeral ? ' (видно только нажавшему)' : '');
      case 'send': return 'Написать в ' + chName(fx.channelId) + ': ' + text + extra;
      case 'dm': return 'В личные сообщения: ' + text;
      case 'addRole': return 'Выдать роль ' + roleName(fx.roleId) + (fx.userId ? ' участнику ' + fx.userId : '');
      case 'removeRole': return 'Снять роль ' + roleName(fx.roleId) + (fx.userId ? ' у участника ' + fx.userId : '');
      case 'react': return 'Реакция ' + fx.emoji;
      case 'deleteMessage': return 'Удалить сообщение';
      default: return fx.type;
    }
  }
  if (runBtn) runBtn.addEventListener('click', function () {
    var type = form.querySelector('[data-sc-ttype]').value;
    var text = form.querySelector('[data-sc-ttext]').value;
    var body = new URLSearchParams();
    body.set('sample', form.querySelector('[data-sc-sample]').value);
    body.set('mode', modeInput.value);
    if (modeInput.value === 'blocks') body.set('blocks', JSON.stringify(state)); else body.set('code', code.value);
    body.set('type', type); body.set('text', type === 'button' ? '' : text); body.set('button', type === 'button' ? text : '');
    body.set('channelId', form.querySelector('[name="channelId"]').value);
    runBtn.disabled = true; out.textContent = 'Выполняю…';
    fetch(form.getAttribute('action') + '/test', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'fetch' }, body: body.toString() })
      .then(function (r) { return r.json(); })
      .then(function (r) {
        out.textContent = '';
        out.appendChild(el('div', { class: r.ok ? 'sc-ok' : 'cc-run-err', text: r.ok ? 'Готово за ' + (r.ms || 0) + ' мс · RAM ' + (r.bytes || 0) + ' B / ' + r.memoryLimitMb + ' MB' : 'Ошибка: ' + r.error }));
        var ul = el('ul');
        (r.effects || []).forEach(function (fx) { ul.appendChild(el('li', { text: describe(fx) })); });
        Object.keys(r.store || {}).forEach(function (k) { var v = r.store[k]; ul.appendChild(el('li', { text: v.del ? 'Стереть «' + k + '»' : 'Сохранить «' + k + '» = ' + JSON.stringify(v.v) })); });
        if (ul.childNodes.length) out.appendChild(ul); else if (r.ok) out.appendChild(el('div', { class: 'muted', text: 'Код ничего не сделал на этом событии.' }));
        (r.checks || []).forEach(function (c) { out.appendChild(el('div', { class: 'cc-run-err', text: c })); });
        if ((r.logs || []).length) out.appendChild(el('pre', { class: 'sc-logs', text: r.logs.join('\n') }));
      })
      .catch(function () { out.textContent = 'Не получилось проверить — обновите страницу.'; })
      .then(function () { runBtn.disabled = false; });
  });

  form.addEventListener('submit', function () { if (modeInput.value === 'blocks') sync(); });
})();
