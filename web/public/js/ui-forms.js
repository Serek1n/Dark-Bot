// Forms of the panel: template help, fields by type, embed editors, saving without a reload (data-api), dependent
// fields, presets, limits and terms, message previews, imports, template variables and the access pages.

document.querySelectorAll('[data-ai-model-picker]').forEach((picker) => {
  const provider = picker.querySelector('[data-ai-model-provider]');
  const presets = picker.querySelector('[data-ai-model-presets]');
  const choice = picker.querySelector('[data-ai-model-choice]');
  const custom = picker.querySelector('[data-ai-model-custom]');
  const model = custom.querySelector('input');
  const options = Array.from(choice.querySelectorAll('[data-provider]'));
  const initialProvider = provider.value;
  const initialModel = model.value;
  const drafts = new Map([[initialProvider, initialModel]]);
  let activeProvider = initialProvider;

  function syncFields() {
    const manual = choice.value === '@custom';
    custom.hidden = !manual;
    model.disabled = !manual;
    if (manual) choice.removeAttribute('name');
    else choice.name = 'model';
  }

  function showModels() {
    activeProvider = provider.value;
    const draft = drafts.get(activeProvider) || '';
    for (const option of options) {
      option.hidden = option.dataset.provider !== activeProvider;
      option.disabled = option.hidden;
    }
    const isPreset = options.some((option) => !option.disabled && option.value === draft);
    model.value = isPreset ? '' : draft;
    choice.value = !draft || isPreset ? draft : '@custom';
    syncFields();
  }

  provider.addEventListener('change', () => {
    drafts.set(activeProvider, model.disabled ? choice.value : model.value);
    showModels();
  });
  choice.addEventListener('change', syncFields);
  provider.form.addEventListener('reset', () => setTimeout(() => {
    drafts.clear();
    drafts.set(initialProvider, initialModel);
    showModels();
  }, 0));
  showModels();
  choice.disabled = false;
  presets.hidden = false;
});

// Templates, fields by type and embed editors, once the page is parsed.
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    templateHelp();
    typeFields();
    embedEditors();
  });

  // 5) Templates: click a name to insert it at the cursor; "Предпросмотр" asks the server how the text will look.
  function templateHelp() {
    Array.prototype.forEach.call(document.querySelectorAll('.tpl-help[data-tpl-for]'), function (box) {
      var field = document.getElementById(box.getAttribute('data-tpl-for'));
      if (!field) return;
      box.addEventListener('click', function (e) {
        var chip = e.target.closest('[data-insert]');
        if (chip) {
          var t = chip.getAttribute('data-insert'), a = field.selectionStart || field.value.length, b = field.selectionEnd || a;
          field.value = field.value.slice(0, a) + t + field.value.slice(b);
          field.focus(); field.selectionStart = field.selectionEnd = a + t.length;
          field.dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }
        var btn = e.target.closest('[data-preview-url]');
        if (!btn) return;
        var out = box.querySelector('.tpl-preview');
        out.hidden = false; out.textContent = '…';
        fetch(btn.getAttribute('data-preview-url'), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: field.value }) })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (!window.DCP || !j.text) { out.textContent = j.text || '(пусто)'; return; }
            var th = 'dark'; try { th = localStorage.getItem('dcp-theme') || th; } catch (e2) { /* storage off */ }
            out.innerHTML = '<div class="dcp" data-dcp-theme="' + th.replace(/[^a-z]/g, '') + '"><div class="dcp-screen">' + window.DCP.render({ content: j.text }, {}) + '</div></div>';
          })
          .catch(function () { out.textContent = 'Не удалось получить предпросмотр'; });
      });
    });
  }

  // 6) Forms with a "Тип" select: fields that only make sense for one type (data-role-only) are hidden for the others.
  function typeFields() {
    Array.prototype.forEach.call(document.querySelectorAll('form'), function (form) {
      var type = form.querySelector('select[name="type"]');
      var only = form.querySelectorAll('[data-role-only]');
      if (!type || !only.length) return;
      var sync = function () { Array.prototype.forEach.call(only, function (el) { el.hidden = type.value !== 'role'; }); };
      type.addEventListener('change', sync); sync();
    });
  }

  // 7) Message editor: the embed fields show up with the switch; the preview (web/public/js/dcp.js) shows the whole message —
  //    the text of the field named by data-text-for and the embed — with the {templates} filled in with examples.
  function embedEditors() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-embed-editor]'), function (box) {
      var toggle = box.querySelector('[data-embed-toggle]'), fields = box.querySelector('.embed-fields');
      var get = function (k) { return box.querySelector('[data-ef="' + k + '"]'); };
      var host = box.querySelector('[data-ee-preview]');
      var textField = host && host.getAttribute('data-text-for') ? document.getElementById(host.getAttribute('data-text-for')) : null;
      var pv = null;
      // a picture the bot attaches (the welcome card): the embed's image when there is an embed, a file under the text otherwise
      var attachBox = host && host.getAttribute('data-attach-field') ? (box.closest('form') || document).querySelector('[name="' + host.getAttribute('data-attach-field') + '"]') : null;
      var attachName = host ? host.getAttribute('data-attach-name') : '';
      var attached = function () { return Boolean(attachBox && attachBox.checked); };
      var payload = function () {
        var S = window.DCP.sample; var C = window.DCP.ctx;
        var msg = { content: textField ? S(textField.value) : '', embeds: [] };
        if (attached() && !toggle.checked) msg.attachments = [{ url: host.getAttribute('data-attach-url'), filename: attachName }];
        if (toggle.checked) {
          var th = get('thumbnail').value; var img = get('image').value.trim();
          msg.embeds.push({
            title: S(get('title').value), description: S(get('description').value), color: get('color').value || '#8b7cf6',
            image: attached() ? { url: 'attachment://' + attachName } : img ? { url: img } : undefined,
            thumbnail: th === 'avatar' ? { url: C.user.avatar || 'https://cdn.discordapp.com/embed/avatars/0.png' } : th === 'icon' ? { url: C.bot.avatar || 'https://cdn.discordapp.com/embed/avatars/1.png' } : undefined,
            footer: get('footer').value ? { text: S(get('footer').value) } : undefined,
            timestamp: get('timestamp').checked ? new Date().toISOString() : undefined
          });
        }
        return msg;
      };
      // the two-way link: a field lights its part of the preview, a click on a part opens its field
      var EF = { title: 'title', description: 'description', image: 'image', thumbnail: 'thumbnail', footer: 'footer', timestamp: 'footer', color: '' };
      var link = {
        scope: box.closest('form') || box,
        elOf: function (f) {
          if (textField && f === textField) return 'content';
          if (!box.contains(f)) return null;
          if (f.hasAttribute('data-embed-toggle')) return 'embed:0';
          var k = f.getAttribute('data-ef'); return k !== null && k in EF ? 'embed:0' + (EF[k] ? ':' + EF[k] : '') : null;
        },
        open: function (name) {
          var t = null;
          if (name === 'content' || name === 'sender') t = textField;
          else if (/^embed:0/.test(name)) {
            var part = name.split(':')[2] || 'title';
            var key = Object.keys(EF).filter(function (k) { return EF[k] === part; })[0] || 'title';
            t = toggle.checked ? get(key) : toggle;
          }
          if (t) { t.focus({ preventScroll: true }); t.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
        }
      };
      var draw = function () {
        fields.hidden = !toggle.checked;
        if (!host || !window.DCP) return;
        if (!pv) pv = window.DCP.mount(host, function () { var f = {}; if (attached()) f[attachName] = host.getAttribute('data-attach-url'); return { payload: payload(), opts: { tokens: true, files: f, empty: 'Пустое сообщение не отправится — напишите текст или включите эмбед.' } }; }, { link: link });
        else pv.update();
      };
      box.addEventListener('input', draw); box.addEventListener('change', draw);
      if (textField) textField.addEventListener('input', draw);
      if (attachBox) attachBox.addEventListener('change', draw);
      draw();
    });
  }
})();

// --- «Платформа DARK» → Настройки: the save bar sits at the end of the form and only follows the screen once something
// in the form was changed; leaving the page with unsaved changes asks first.
(function () {
  var f = document.querySelector('form.pf-config');
  if (!f) return;
  var saving = false;
  function mark() { f.classList.add('is-dirty'); }
  f.addEventListener('input', mark);
  f.addEventListener('change', mark);
  f.addEventListener('submit', function () { saving = true; });
  window.addEventListener('beforeunload', function (e) { if (f.classList.contains('is-dirty') && !saving) { e.preventDefault(); e.returnValue = ''; } });
})();

// --- Settings saved without reloading the page (forms marked data-api, see web/routes/dashboard/api.js) ---
// The form's own fields go as JSON; a mistake comes back as a text under that very field, the rest of what was typed stays.
(function () {
  var NEED = { view: 'Просмотр канала', send: 'Отправлять сообщения', embed: 'Встраивать ссылки', history: 'Читать историю сообщений', react: 'Добавлять реакции', connect: 'Подключаться', manage: 'Управлять каналами', move: 'Перемещать участников', webhooks: 'Управлять вебхуками', files: 'Прикреплять файлы' };
  function toast(text, bad) { window.flashToast(text, bad); }
  function guildId() { var tb = document.getElementById('topbar'); return tb ? tb.getAttribute('data-guild') : ''; }
  function values(f) {
    var out = {};
    Array.prototype.forEach.call(f.elements, function (el) {
      if (!el.name || el.disabled || el.name.charAt(0) === '_' || /^(submit|button|file|reset)$/.test(el.type)) return;
      if (el.type === 'checkbox') out[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
      else if (el.tagName === 'SELECT' && el.multiple) out[el.name] = Array.prototype.filter.call(el.options, function (o) { return o.selected; }).map(function (o) { return o.value; });
      else out[el.name] = el.value;
    });
    return out;
  }
  function holder(el) { return el.closest('.set-ctl, .set-row, .checkbox-row, .rule, div') || el.parentNode; }
  function clearErrors(f) {
    f.querySelectorAll('.field-error, .form-error').forEach(function (n) { n.remove(); });
    f.querySelectorAll('[aria-invalid="true"]').forEach(function (n) { n.removeAttribute('aria-invalid'); n.classList.remove('is-invalid'); });
  }
  function showError(f, name, text) {
    var el = f.elements[name];
    if (!el) return null;
    if (el.length && !el.tagName) el = el[0];
    var id = 'err-' + name;
    var box = holder(el);
    var e = document.createElement('div');
    e.className = 'field-error'; e.id = id; e.textContent = text;
    box.appendChild(e);
    el.setAttribute('aria-invalid', 'true'); el.classList.add('is-invalid');
    // the mark goes away once the field is changed
    el.addEventListener('input', function off() { el.removeAttribute('aria-invalid'); el.classList.remove('is-invalid'); e.remove(); el.removeEventListener('input', off); });
    el.setAttribute('aria-describedby', ((el.getAttribute('aria-describedby') || '').replace(id, '') + ' ' + id).trim());
    return el;
  }
  /**
   * A refused save, shown on the form itself: a banner at its top, the fields of `fieldErrors` marked with their text,
   * the first one in view and focused. What was typed stays as it is.
   */
  window.darkFormErrors = function (f, error, fieldErrors) {
    clearErrors(f);
    var first = null;
    Object.keys(fieldErrors || {}).forEach(function (k) { var el = showError(f, k, fieldErrors[k]); first = first || el; });
    if (error) {
      var ban = document.createElement('div'); ban.className = 'form-error'; ban.setAttribute('role', 'alert'); ban.textContent = error;
      var head = f.querySelector(':scope > h2, :scope > h3, :scope > .card-head');
      if (head) head.insertAdjacentElement('afterend', ban); else f.insertBefore(ban, f.firstChild);
    }
    if (first && window.darkCvReveal) window.darkCvReveal(first); // a list in its compact preview opens for editing
    var target = first || f.querySelector('.form-error');
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      if (first) first.focus({ preventScroll: true });
    }
    return first;
  };
  window.darkClearFormErrors = clearErrors;
  window.darkApiSave = function (f) {
    if (f.reportValidity && !f.reportValidity()) return Promise.resolve(false);
    clearErrors(f);
    var url = f.getAttribute('data-api-url') || '/dashboard/' + guildId() + '/api/settings/' + f.getAttribute('data-api');
    var btns = f.querySelectorAll('button[type=submit], button:not([type])');
    btns.forEach(function (b) { b.disabled = true; });
    f.classList.add('is-saving');
    return fetch(url, { method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ values: values(f) }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }).then(function (j) { return { status: r.status, body: j }; }); })
      .then(function (res) {
        var j = res.body || {};
        if (res.status === 400 && j.fieldErrors) {
          var first = null;
          Object.keys(j.fieldErrors).forEach(function (k) { var el = showError(f, k, j.fieldErrors[k]); first = first || el; });
          if (first) first.focus();
          toast('Не сохранено: проверьте отмеченные поля', true);
          return false;
        }
        if (!j.ok) { toast(j.error || 'Не удалось сохранить. Обновите страницу и попробуйте снова', true); return false; }
        var warn = j.warnings || {};
        Object.keys(warn).forEach(function (k) {
          var miss = warn[k].indexOf('gone') >= 0 ? 'канал не найден' : 'не хватает прав ' + warn[k].map(function (x) { return '«' + (NEED[x] || x) + '»'; }).join(', ');
          showError(f, k, 'Бот не сможет работать в этом канале: ' + miss + '. Осталось прежнее значение');
        });
        toast(Object.keys(warn).length ? 'Сохранено, но канал не изменён — см. подсказку у поля' : 'Изменения сохранены', Object.keys(warn).length > 0);
        f.dispatchEvent(new CustomEvent('dark:saved', { detail: j }));
        return true;
      })
      .catch(function () { toast('Нет связи с панелью — изменения не сохранены', true); return false; })
      .then(function (ok) { btns.forEach(function (b) { b.disabled = false; }); f.classList.remove('is-saving'); return ok; });
  };
  // A form with data-api on a page without the save bar (or before panel.js has run) is saved the same way.
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f.hasAttribute || !f.hasAttribute('data-api') || document.getElementById('saveBar')) return;
    e.preventDefault();
    window.darkApiSave(f);
  });
  // «Сбросить к стандартным»: asks first, then the page is read again with the defaults
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-reset-section]');
    if (!b) return;
    e.preventDefault();
    var go = function () {
      fetch('/dashboard/' + guildId() + '/api/settings/' + b.getAttribute('data-reset-section') + '/reset', { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j.ok) { window.onbeforeunload = null; location.search = (location.search ? location.search + '&' : '?') + 'reset=1'; } else toast('Не удалось сбросить', true); })
        .catch(function () { toast('Нет связи с панелью', true); });
    };
    var ask = b.getAttribute('data-confirm-text') || 'Вернуть стандартные значения этого раздела? Ваши значения будут заменены.';
    window.darkConfirm(ask, { ok: 'Сбросить', danger: true }).then(function (yes) { if (yes) go(); });
  });
})();

// --- Fields that only matter when something above is on: data-depends="name" (a switch is on), "name=value" or
// "name!=value" (a list has / has not that value). They are dimmed and taken out of the Tab order, not hidden: the
// layout does not jump, and what they are is still readable.
(function () {
  var deps = document.querySelectorAll('[data-depends]');
  if (!deps.length) return;
  function test(rule, scope) {
    var m = /^([\w-]+)\s*(!?=)?\s*(.*)$/.exec(rule); if (!m) return true;
    var form = scope.closest('form') || document;
    var el = form.querySelector('[name="' + m[1] + '"]:not([type=hidden])') || document.querySelector('[name="' + m[1] + '"]:not([type=hidden])');
    if (!el) return true;
    var val = el.type === 'checkbox' ? (el.checked ? 'on' : '') : el.value;
    // a number counts as «on» when it is not 0 («0 — выключено» in the help of such fields), not merely when it is typed
    if (!m[2]) return el.type === 'number' ? Boolean(Number(val)) : Boolean(val);
    return m[2] === '=' ? val === m[3] : val !== m[3];
  }
  function apply() {
    deps.forEach(function (box) {
      var on = box.getAttribute('data-depends').split('&').every(function (r) { return test(r.trim(), box); });
      box.classList.toggle('is-dependent-off', !on);
      box.setAttribute('aria-disabled', on ? 'false' : 'true');
      box.querySelectorAll('input, select, textarea, button').forEach(function (c) { if (on) { if (c.hasAttribute('data-dep-ti')) { c.removeAttribute('tabindex'); c.removeAttribute('data-dep-ti'); } } else if (!c.hasAttribute('tabindex')) { c.setAttribute('tabindex', '-1'); c.setAttribute('data-dep-ti', ''); } });
    });
  }
  document.addEventListener('change', apply);
  document.addEventListener('input', apply);
  apply();
})();

// --- Presets: a button with data-preset='{"field": value, …}' fills its form with recommended values. Nothing is saved:
// the person looks them over and presses «Сохранить». A list for a repeated field (rows of a table) fills it row by row.
(function () {
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-preset]');
    if (!b) return;
    e.preventDefault();
    var form = document.getElementById(b.getAttribute('data-preset-form')) || b.closest('form');
    var data; try { data = JSON.parse(b.getAttribute('data-preset')); } catch (err) { return; }
    if (!form) return;
    var touched = null;
    Object.keys(data).forEach(function (name) {
      // a list of records (a CollectionView): the whole list is put in place of the old one
      if (name === '__lists') { Object.keys(data.__lists || {}).forEach(function (k) { var cv = window.darkCv && window.darkCv(k); if (cv) cv.set(data.__lists[k]); }); return; }
      var els = form.querySelectorAll('[name="' + name + '"]');
      var vals = Array.isArray(data[name]) ? data[name] : [data[name]];
      // a group of boxes with one name, or a multiple list, takes the chosen values (not one value per position)
      var byValue = Array.isArray(data[name]) && vals.some(function (v) { return typeof v === 'string'; }) && els.length && (els.length > 1 || els[0].multiple) && (els[0].type === 'checkbox' || els[0].multiple);
      els.forEach(function (el, i) {
        if (byValue) {
          if (el.multiple) Array.prototype.forEach.call(el.options, function (o) { o.selected = vals.indexOf(o.value) >= 0; }); else el.checked = vals.indexOf(el.value) >= 0;
          el.dispatchEvent(new Event('change', { bubbles: true })); touched = touched || el; return;
        }
        var v = i < vals.length ? vals[i] : (Array.isArray(data[name]) ? '' : vals[0]);
        if (el.type === 'radio') el.checked = el.value === String(v);
        else if (el.type === 'checkbox') el.checked = v === true || v === 'on';
        else el.value = v === null || v === undefined ? '' : String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        touched = touched || el;
      });
    });
    if (window.darkToast) window.darkToast('Пресет «' + (b.getAttribute('data-preset-name') || b.textContent.trim()) + '» подставлен — проверьте и сохраните', false);
  });
})();

// --- A text with a limit (textarea or input with maxlength, of a message): how much is left, next to the field.
(function () {
  document.querySelectorAll('.content textarea[maxlength], .drawer textarea[maxlength]').forEach(function (t) {
    var max = Number(t.getAttribute('maxlength')); if (!max) return;
    var c = document.createElement('div'); c.className = 'char-count'; c.setAttribute('aria-live', 'polite');
    function upd() { var n = t.value.length; c.textContent = n + ' / ' + max; c.classList.toggle('near', n > max * 0.9); }
    t.insertAdjacentElement('afterend', c); t.addEventListener('input', upd); upd();
  });
})();

// --- A term typed as text (30m, 2h, 7d, 1мес, 10д…): under the field, what it means in words.
(function () {
  var UNITS = [[/^(м|m|мин|min)/, 'минута', 'минуты', 'минут', 60], [/^(ч|h|час)/, 'час', 'часа', 'часов', 3600], [/^(д|d|дн|day)/, 'день', 'дня', 'дней', 86400], [/^(н|w|нед|week)/, 'неделя', 'недели', 'недель', 604800], [/^(мес|mo|month)/, 'месяц', 'месяца', 'месяцев', 2592000]];
  function plural(n, a, b, c) { var m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; }
  function words(s) {
    var out = []; var re = /(\d+)\s*([a-zа-яё]+)/gi; var m; var any = false;
    while ((m = re.exec(String(s).toLowerCase()))) {
      var n = Number(m[1]); var u = m[2]; var hit = null;
      UNITS.slice().reverse().forEach(function (x) { if (!hit && x[0].test(u) && !(x[1] === 'минута' && /^мес/.test(u))) hit = x; });
      if (!hit) return null;
      any = true; out.push(n + ' ' + plural(n, hit[1], hit[2], hit[3]));
    }
    return any ? out.join(' ') : null;
  }
  document.querySelectorAll('input[data-duration]').forEach(function (inp) {
    var h = document.createElement('div'); h.className = 'hint duration-hint'; h.setAttribute('aria-live', 'polite');
    inp.insertAdjacentElement('afterend', h);
    function upd() { var w = inp.value.trim() ? words(inp.value) : ''; h.textContent = w === null ? 'Не понял срок: напишите, например, 30м, 2ч, 7д или 1мес' : (w ? '= ' + w : ''); h.classList.toggle('bad', w === null); }
    inp.addEventListener('input', upd); upd();
  });
})();



// --- The preview of a message as a sub-group of its editor (partials/preview-group.ejs). Closed by default; the choice is
// kept in this browser, per editor. Open, the editor and the preview stand side by side (.pv-open on [data-pv-grid]); a
// card with an open preview takes the wide width, and the messages builder turns its page into the custom split grid.
(function () {
  var groups = document.querySelectorAll('[data-pv-group]');
  if (!groups.length) return;
  var main = document.querySelector('.app-layout > .content');
  var wrap = document.querySelector('.grp-wrap');
  var LAYOUTS = ['layout-form', 'layout-wide', 'layout-split-custom'];
  var base = main ? LAYOUTS.filter(function (c) { return main.classList.contains(c); })[0] : '';
  function read(k) { try { return localStorage.getItem('dark-pv-' + k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem('dark-pv-' + k, v); } catch (e) { /* not remembered */ } }
  function layout() {
    if (!main) return;
    var builderOpen = Array.prototype.some.call(document.querySelectorAll('[data-pv-grid="builder"].pv-open'), function (g) { return !g.closest('[hidden]'); });
    var want = builderOpen ? 'layout-split-custom' : base;
    [main, wrap].forEach(function (el) { if (!el) return; LAYOUTS.forEach(function (c) { el.classList.toggle(c, c === want); }); });
    var wide = false;
    document.querySelectorAll('[data-pv-grid="embed"]').forEach(function (g) {
      var on = g.classList.contains('pv-open'); var card = g.closest('.card');
      if (card) card.classList.toggle('wide-card', on);
      if (on) wide = true;
    });
    main.classList.toggle('has-wide-card', wide);
  }
  function set(g, open, save) {
    var btn = g.querySelector('[data-pv-toggle]'); var body = g.querySelector('.pv-body'); var act = g.querySelector('[data-pv-act]');
    var grid = g.closest('[data-pv-grid]');
    body.hidden = !open; btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (act) act.textContent = open ? 'Скрыть' : 'Показать';
    if (grid) grid.classList.toggle('pv-open', open);
    if (save) write(g.getAttribute('data-pv-group'), open ? '1' : '0');
    layout();
  }
  groups.forEach(function (g) {
    var key = g.getAttribute('data-pv-group');
    set(g, read(key) === '1', false);
    g.querySelector('[data-pv-toggle]').addEventListener('click', function () {
      var open = g.querySelector('.pv-body').hidden;
      // each editor on its own (welcome and goodbye on one page have different keys)
      set(g, open, true);
      if (!open) g.querySelector('[data-pv-toggle]').focus();
    });
  });
  // the builder's tabs: the split grid only while the editor is shown
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-tab]')) setTimeout(layout, 0); });
  window.addEventListener('hashchange', function () { setTimeout(layout, 0); });
  setTimeout(layout, 0);
})();

// --- «Перенос настроек»: the chosen file is read here and sent as text (the form stays an ordinary one).
(function () {
  var input = document.querySelector('[data-import-file]');
  if (!input || !window.FileReader) return;
  var box = input.closest('form'); var ta = box.querySelector('[data-import-json]'); var go = box.querySelector('[data-import-go]');
  input.addEventListener('change', function () {
    var f = input.files && input.files[0]; go.disabled = true; ta.value = '';
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { if (window.darkToast) window.darkToast('Файл больше 2 МБ — это не файл настроек', true); return; }
    var r = new FileReader();
    r.onload = function () {
      var text = String(r.result);
      // JSON is checked here; YAML is read by the server (it shows what would change before anything is saved)
      var ok = /\.ya?ml$/i.test(f.name) ? /format:\s*[\x27\x22]?dark-settings\/[12]/.test(text) : (function () { try { return /^dark-settings\/[12]$/.test(JSON.parse(text).format); } catch (e) { return false; } })();
      if (ok) { ta.value = text; go.disabled = false; } else if (window.darkToast) window.darkToast('Это не файл настроек Dark', true);
    };
    r.readAsText(f);
  });
})();

// --- Templates in a text: a {name} the field does not know is pointed out under it (with the closest known name), and
// once more when the form is saved. Fields list their names in data-vars="user,name,server".
(function () {
  function dist(a, b) {
    var m = []; for (var i = 0; i <= a.length; i++) { m[i] = [i]; for (var j = 1; j <= b.length; j++) m[i][j] = i ? Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : j; }
    return m[a.length][b.length];
  }
  function unknown(el) {
    var known = el.getAttribute('data-vars').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var out = []; var re = /\{([a-zA-Zа-яё_]+)\}/g; var m;
    while ((m = re.exec(el.value))) if (known.indexOf(m[1]) < 0 && out.indexOf(m[1]) < 0) out.push(m[1]);
    return out.map(function (u) { var best = known.slice().sort(function (x, y) { return dist(u, x) - dist(u, y); })[0]; return { name: u, hint: best && dist(u, best) <= 2 ? best : null }; });
  }
  document.querySelectorAll('[data-vars]').forEach(function (el) {
    var note = document.createElement('div'); note.className = 'hint var-warn'; note.setAttribute('aria-live', 'polite'); note.hidden = true;
    el.insertAdjacentElement('afterend', note);
    function check() {
      var bad = unknown(el);
      note.hidden = !bad.length;
      note.textContent = bad.length ? 'Бот не знает ' + bad.map(function (b) { return '{' + b.name + '}' + (b.hint ? ' — может, {' + b.hint + '}?' : ''); }).join(', ') + '. Такой тег останется в тексте как есть.' : '';
      return bad.length;
    }
    el.addEventListener('input', check); check();
    var form = el.closest('form');
    if (form) form.addEventListener('submit', function () { if (check() && window.darkToast) window.darkToast('В тексте есть неизвестные теги — проверьте подсказку под полем', true); });
  });
})();

// --- «Права доступа» → «Права под роль»: a role from the list or a member's ID; a preset ticks its rights (they can still
// be changed: the status then says «изменено»). A server's own preset can be followed (syncWithPreset); updating it asks
// whether the roles that follow it get the new rights too.
(function () {
  var form = document.getElementById('accessAdd');
  if (!form) return;
  var type = form.querySelector('[name="targetType"]'), role = form.querySelector('[data-acc-role]'), user = form.querySelector('[data-acc-user]');
  var pid = form.querySelector('[data-acc-preset]'), status = form.querySelector('[data-acc-status]'), sync = form.querySelector('[data-acc-sync]');
  function sw() { var u = type.value === 'user'; user.hidden = !u; user.disabled = !u; role.disabled = u; var w = role.closest('.fs'); if (w) w.hidden = u; else role.hidden = u; }
  type.addEventListener('change', sw); sw();
  var base = null, name = '';
  function ticked() { return Array.prototype.filter.call(form.querySelectorAll('[data-acc-boxes] input[name="scopes"]'), function (b) { return b.checked; }).map(function (b) { return b.value; }).sort().join(','); }
  function draw() {
    if (!status) return;
    status.hidden = !pid.value;
    var changed = base !== null && ticked() !== base;
    status.textContent = pid.value ? 'На основе пресета «' + name + '»' + (changed ? ' (изменено)' : '') : '';
    status.classList.toggle('is-changed', changed);
    if (sync) sync.hidden = !/^custom:/.test(pid.value);
  }
  var bar = form.querySelector('[data-preset-scope]');
  if (bar) {
    bar.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-preset]'); if (!b) return;
      var chip = b.closest('[data-gp-id]');
      var key = chip ? 'custom:' + chip.getAttribute('data-gp-id') : b.getAttribute('data-acc-preset-id');
      name = b.getAttribute('data-preset-name') || b.textContent.trim();
      setTimeout(function () { pid.value = key || ''; base = ticked(); draw(); }, 0);
    });
    var bound = {}; try { bound = JSON.parse((document.getElementById('accPresetBound') || {}).textContent || '{}'); } catch (e) { bound = {}; }
    bar.__gpBeforeUpdate = function (p) {
      var n = bound['custom:' + p.id] || 0;
      if (!n || !window.darkConfirm) return {};
      return window.darkConfirm('Пресет «' + p.name + '» выдан ролям, которые следуют за ним: ' + n + '. Обновить их права тоже?', { ok: 'Обновить и роли', cancel: 'Только пресет' }).then(function (yes) { return yes ? { sync: '1' } : {}; });
    };
    bar.__gpAfterUpdate = function (r) { if (r.synced) setTimeout(function () { location.reload(); }, 900); };
  }
  form.addEventListener('change', function (e) { if (e.target.name === 'scopes') draw(); });
})();

// --- «Права доступа»: a member with delegated rights sees forms he may not send as locked, with the right they need
// (the server refuses them anyway: web/utils/access.js). The table of addresses and scopes comes from the page.
(function () {
  var el = document.getElementById('panel-access');
  if (!el) return;
  var A; try { A = JSON.parse(el.textContent); } catch (e) { return; }
  var mine = A.scopes || [];
  var rules = (A.rules || []).map(function (r) { return [r[0].split('|'), new RegExp(r[1]), r[2]]; });
  var m = /^\/dashboard\/(\d{15,25})/.exec(location.pathname); if (!m) return;
  var base = '/dashboard/' + m[1];
  function need(method, path) {
    var sub = path.indexOf(base) === 0 ? path.slice(base.length) : null; if (sub === null) return [];
    sub = sub.split('?')[0].replace(/\/+$/, '');
    for (var i = 0; i < rules.length; i++) if (rules[i][0].indexOf(method) >= 0 && rules[i][1].test(sub)) return rules[i][2];
    return null;
  }
  function allowed(list) { return Boolean(list) && (!list.length || list.some(function (s) { return mine.indexOf(s) >= 0; })); }
  document.querySelectorAll('form').forEach(function (f) {
    var method = (f.getAttribute('method') || 'GET').toUpperCase(); if (method === 'GET') return;
    var action = f.getAttribute('action') || location.pathname;
    var a = document.createElement('a'); a.href = action; var list = need(method, a.pathname);
    if (allowed(list)) return;
    f.classList.add('is-locked-form');
    f.querySelectorAll('input, select, textarea, button').forEach(function (x) { x.disabled = true; });
    var note = document.createElement('p'); note.className = 'lock-note';
    note.textContent = 'Только просмотр: для изменений нужно право ' + (list && list.length ? list.map(function (s) { return '«' + (A.titles[s] || s) + '»'; }).join(' или ') : 'администратора') + '.';
    f.appendChild(note);
  });
  // the module switches: only with «Настройки сервера»
  if (mine.indexOf('settings.core') < 0) document.querySelectorAll('[data-mod-switch], [data-mod-enable]').forEach(function (x) { x.disabled = true; x.title = 'Включать и выключать модули может участник с правом «Настройки сервера»'; });
})();
