// Scripts of the panel pages. They used to sit inside the templates; the page policy (Content-Security-Policy) now
// allows only scripts from files, so a script slipped into a page by some future mistake would not run.
// Each block checks that its page is open.

// --- Toasts after an action: the address carries a code (?saved, ?invalid…), the text is shown here.
(function () {
  var params = new URLSearchParams(location.search);
  // Error texts by code; the link only carries the code, so it cannot be used to show someone else's words.
  var reasons = {}; try { reasons = JSON.parse((document.getElementById('page-errors') || {}).textContent || '{}'); } catch (e) { /* no texts */ }
  function needText(list) {
    var names = { view: 'Просмотр канала', send: 'Отправлять сообщения', embed: 'Встраивать ссылки', history: 'Читать историю сообщений', react: 'Добавлять реакции', connect: 'Подключаться', manage: 'Управлять каналами', move: 'Перемещать участников', files: 'Прикреплять файлы' };
    var parts = String(list || '').split(',');
    if (parts.indexOf('gone') >= 0) return 'Канал не найден — возможно, его удалили. Настройка не изменена';
    var need = parts.map(function (k) { return names[k]; }).filter(Boolean).map(function (n) { return '«' + n + '»'; });
    return window.darkFmt('Бот не сможет работать в этом канале: не хватает прав {0}. Выдайте их боту в настройках канала — канал не сохранён', need.join(', '));
  }
  var kinds = {
    saved: ['Изменения сохранены', false],
    achlimit: ['Своих достижений не больше 100 — удалите ненужные', true],
    ach_granted: ['Достижение выдано', false],
    ach_already: ['У участника уже есть это достижение — второй раз не выдаётся', true],
    taken: ['Достижение забрано', false],
    deleted: ['Удалено', false],
    invalid: ['Не удалось сохранить: проверьте заполнение полей', true],
    role_revoked: ['Роль снята', false],
    refunded: ['Покупка возвращена: деньги у покупателя', false],
    gwended: ['Розыгрыш завершён', false],
    gwstarted: ['Розыгрыш опубликован в Discord', false],
    gwretry: ['Discord не подтвердил участников. Попробуйте позже.', true],
    gwnone: ['Больше нет подходящих участников.', true],
    gwreroll: ['Победители выбраны заново', false],
    nobot: ['Бот сейчас не в сети — попробуйте через минуту', true],
    revokefail: ['Discord не дал снять роль: проверьте, что роль бота выше', true],
    badterm: ['Не понял срок действия: напишите, например, 10д, 12ч или 1мес (от 1 минуты до 366 дней)', true],
    started: ['Выдача ролей запущена', false],
    running: ['Выдача ролей уже идёт', true],
    nomessage: ['Сообщение не найдено в выбранном канале', true],
    notesent: ['Запись об обновлении отправлена в канал', false],
    rolenotallowed: ['Эту роль выдавать нельзя: у бота нет права «Управлять ролями», роль выше роли бота или вашей, управляется интеграцией либо даёт права модерации', true],
    noperm: [needText(params.get('need')), true],
    isbot: ['У ботов нет профиля, уровня и баланса — выберите участника', true],
    toomany: ['Достигнут предел записей для сервера', true],
    badchannel: ['Выберите канал этого сервера', true],
    badlogin: ['Неверный логин Twitch: латиница, цифры и _, от 3 до 25 символов', true],
    bal_granted: ['Баланс участника обновлён', false],
    seasonend: ['Сезон завершён: монеты обнулены, значки выданы', false],
    split: ['Деньги из казны разданы', false],
    trgive: ['Розыгрыш из казны запущен', false],
    trvote: ['Голосование опубликовано в канале событий', false],
    tr_treasury: ['В казне не хватает денег', true],
    tr_nobody: ['За неделю никто не был активен — раздавать некому', true],
    tr_small: ['Сумма слишком мала: на каждого не выйдет и монеты', true],
    tr_channel: ['Нужен канал событий, и модуль «События бота» должен быть включён', true],
    tr_post: ['Бот не смог написать в канал событий: проверьте его права', true],
    tr_two: ['Для голосования отметьте хотя бы два варианта', true],
    tr_closed: ['Эта цель уже закрыта', true],
    goalmade: ['Сбор открыт: карточка цели в канале событий', false],
    goal_max: ['Открыто максимум целей — дождитесь окончания или отмените одну', true],
    goal_channel: ['Нужен канал событий, и модуль «События бота» должен быть включён', true],
    goalfund: ['Деньги из казны вложены в цель', false],
    goalcancel: ['Цель отменена, вложения вернулись', false],
    dealdone: ['Сделка закрыта', false],
    auctioncancel: ['Аукцион отменён, ставка вернулась участнику', false],
    clustermade: ['Кластер создан: этот сервер — основной', false],
    clusteradd: ['Сервер добавлен в кластер', false],
    clusterleft: ['Сервер убран из кластера', false],
    clustergone: ['Кластер распущен', false],
    bountycancel: ['Задача отменена, награда вернулась автору', false],
    codes: ['Коды выпущены', false],
    code_revoked: ['Код отозван', false],
    holdback: ['Перевод вернулся отправителю', false],
    lifted: ['Наказание снято', false],
    musicok: ['Готово', false],
    notplaying: ['Сейчас ничего не играет', true],
    imported: ['Плейлист импортирован', false],
    unwarned: ['Предупреждение снято и осталось в истории', false],
    warn_already: ['Предупреждение уже снято раньше', true],
    reportclosed: ['Жалоба отклонена', false],
    offline: ['Бот сейчас не в сети — действие не выполнено', true],
    panelposted: ['Панель тикетов опубликована в канале', false],
    panelupdated: ['Панель тикетов в канале обновлена', false],
    ticketclosed: ['Обращение закрыто', false],
    pollended: ['Опрос завершён, итоги отправлены', false],
    reminderdeleted: ['Напоминание удалено', false],
    forgotten: ['Бот забыл разговоры своих каналов', false],
    importdone: ['Настройки загружены из файла', false],
    moduleReset: ['Настройки модуля сброшены к стандартным', false],
    notmember: ['Участника нет на сервере', true],
    example: ['Пример отправлен в канал события', false],
    adjusted: ['Уровень участника изменён', false],
    baduser: ['Укажите корректный ID участника', true],
    logready: ['Форум логов готов: темы созданы', false],
    logtested: ['Тестовая запись доставлена в форум', false],
    aitested: ['ИИ-подключение прошло проверку', false],
    logoff: ['Логи отключены', false],
    lognoforum: ['Выберите именно форум — обычные каналы не подходят', true],
    logperm: ['Не хватает прав у бота: нужны «Управлять каналами» и «Управлять вебхуками»', true],
    logkey: ['Для подключения форума задайте DATA_KEY или SESSION_SECRET от 24 символов', true],
    rules: ['Правила наказаний сохранены', false],
    created: ['Вебхук создан', false],
    rotated: ['Новый адрес выдан — старый больше не работает', false],
    keycreated: ['Ключ API создан — скопируйте его сейчас', false],
    secretnew: ['Новый секрет подписи выдан — старый больше не подходит', false],
    wpanel: ['Панель управления вебхуками размещена', false],
    vpanel: ['Панель управления комнатами размещена', false],
    lookpanel: ['Сохранено — панель комнаты на сервере обновлена', false],
    whsent: ['Сообщение отправлено', false],
    msgsaved: ['Заготовка сохранена', false],
    sscreated: ['Счётчик создан — его название будет обновляться само', false],
    ssremoved: ['Счётчик убран', false],
    ssrefresh: ['Названия счётчиков обновлены', false],
    ssperm: ['У бота нет права «Управлять каналами»', true],
    ssmax: ['Не больше 10 счётчиков на сервер', true],
    ssfail: ['Discord не дал создать канал — попробуйте позже', true],
    msgsched: ['Сообщение запланировано', false],
    msgtest: ['Тестовое сообщение отправлено', false],
    msgfail: ['Не удалось отправить: причина указана в записи', true],
    msgpast: ['Все даты этой записи уже прошли — измените её', true],
    msgnoright: ['Для вебхука нужно право «Управлять вебхуками»', true],
    whfail: [reasons[params.get('reason')] || 'Не удалось выполнить действие', true],
    reset: ['Стандартные значения восстановлены', false],
    fixed: [(function (v) { var m = /^(\d+)-(\d+)$/.exec(v || ''); return m ? (m[2] !== '0' ? window.darkFmt('Права проставлены в каналах: {0}, не удалось: {1}', m[1], m[2]) : window.darkFmt('Права проставлены в каналах: {0}', m[1])) : 'Права проставлены'; })(params.get('fixed')), false],
    logfail: ['Не удалось создать темы. Проверьте права бота в этом форуме', true]
  };
  // one notice at a time, through the panel's own toast (js/ui-modal.js: an icon, a cross, no overlap)
  function show(text, bad) { if (window.flashToast) window.flashToast(text, bad); }
  function textOf(k, p) { return k === 'noperm' ? needText(p.get('need')) : k === 'whfail' ? (reasons[p.get('reason')] || kinds[k][0]) : kinds[k][0]; }
  // the same texts for a form saved in the background: its answer carries the same codes (?saved, ?invalid, ?noperm…).
  // Returns { shown, bad }: whether a code was found and whether it was an error.
  window.darkFlashParams = function (p) {
    for (var k in kinds) {
      if (!p.has(k)) continue;
      show(textOf(k, p), kinds[k][1]);
      return { shown: true, bad: kinds[k][1] };
    }
    return { shown: false, bad: false };
  };
  // after a reload: the code is shown once and taken out of the address
  for (var key in kinds) {
    if (!params.has(key)) continue;
    show(textOf(key, params), kinds[key][1]);
    params.delete(key);
    params.delete('need');
    var q = params.toString();
    history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
    break;
  }
})();

// --- The save bar: appears once a settings form is edited, saves all edited blocks, warns before leaving with unsaved changes.
// Shows a "save" bar once any settings form is edited, and warns before leaving with unsaved changes.
// The forms come after the sidebar in the page, so wait until they exist.
document.addEventListener('DOMContentLoaded', function () {
  var bar = document.getElementById('saveBar');
  var forms = Array.prototype.filter.call(document.querySelectorAll('.content form[method=post]'), function (f) {
    return f.querySelector('input:not([type=hidden]):not([type=file]), select, textarea') && !f.hasAttribute('data-no-guard');
  });
  // Every edited form is remembered: saving one block must not silently drop changes made in another.
  var dirty = [], submitting = false;
  function mark(f) { if (dirty.indexOf(f) < 0) dirty.push(f); bar.classList.add('show'); bar.inert = false; bar.removeAttribute('inert'); document.body.classList.add('has-save-bar'); document.documentElement.style.setProperty('--save-bar-h', bar.offsetHeight + 'px'); } // notices rise above the bar by its height
  function unmark(f) {
    var i = dirty.indexOf(f); if (i >= 0) dirty.splice(i, 1);
    if (!dirty.length) { bar.classList.remove('show'); bar.inert = true; bar.setAttribute('inert', ''); document.body.classList.remove('has-save-bar'); }
  }
  // Every settings form is saved without leaving the page. A form marked data-api goes as JSON to the settings API
  // (web/routes/dashboard/api.js, errors under the fields). Any other one is sent in the background exactly as the
  // browser would send it, to its usual address, with «X-Requested-With: fetch»: the answer is JSON
  // (web/middleware/fetchProtocol.js) — { ok, redirect } or { ok: false, error, code, fieldErrors }.
  //  - refused: nothing reloads. The toast and a banner on the form say why, the fields in fieldErrors are marked, the
  //    first one gets the focus; everything typed stays, the form stays unsaved (the bar keeps «Сохранить»);
  //  - saved, on the same page: that page is read in the background; the fields take the values the server kept (it may
  //    have trimmed or corrected one). If the page now has more or fewer rows or cards (something was added or removed),
  //    it is simply opened — it was already saved, nothing is sent twice;
  //  - saved, another page (a new item opens its own page): that page is opened.
  // A form with a file goes the usual way.
  var syncing = false;
  // the form's address from its attribute: a field named «action» would hide form.action
  function actionOf(f) { return new URL(f.getAttribute('action') || location.href, location.href).href; }
  function shape(root) { return root ? root.querySelectorAll('tr, li, .card, .rule-cfg, .pf-row, .mini-row, .im-item').length : 0; }
  function toast(text, bad) { if (window.darkToast) window.darkToast(text, bad); }
  /** A refusal: the code's own text (panel.js «kinds») when there is one, else the server's words. */
  function refuse(f, j) {
    var shown = false;
    if (j.redirect && window.darkFlashParams) { try { shown = window.darkFlashParams(new URL(j.redirect, location.href).searchParams).shown; } catch (e) { shown = false; } }
    var text = j.error || (j.fieldErrors && Object.keys(j.fieldErrors).length ? 'Не сохранено: проверьте отмеченные поля' : 'Не удалось сохранить');
    if (!shown) toast(text, true);
    if (window.darkFormErrors) window.darkFormErrors(f, text, j.fieldErrors);
    return false;
  }
  function sendForm(f) {
    return fetch(actionOf(f), { method: 'POST', body: new URLSearchParams(new FormData(f)), credentials: 'same-origin', headers: { accept: 'text/html', 'x-requested-with': 'fetch' } })
      .then(function (r) {
        return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (e) { j = null; } return { r: r, j: j, t: t }; });
      });
  }
  function formSave(f) {
    if (f.reportValidity && !f.reportValidity()) return Promise.resolve(false);
    if (window.darkClearFormErrors) window.darkClearFormErrors(f);
    var btns = f.querySelectorAll('button[type=submit], button:not([type])');
    btns.forEach(function (b) { b.disabled = true; }); f.classList.add('is-saving');
    var before = shape(document.querySelector('main.content'));
    var index = Array.prototype.filter.call(document.querySelectorAll('form'), function (x) { return actionOf(x) === actionOf(f); }).indexOf(f);
    return sendForm(f)
      .then(function (x) {
        var j = x.j;
        if (!j) { // not the JSON protocol (an older route that answered with a page): an error page is a refusal, never a reload
          if (!x.r.ok) { var d = new DOMParser().parseFromString(x.t, 'text/html'); var m = d.querySelector('.flash-error, .error-message, main p'); return refuse(f, { error: m ? m.textContent.trim().slice(0, 300) : 'Не удалось сохранить (ошибка ' + x.r.status + ')' }); }
          // a page instead of an answer (a route that draws its result itself): it was done, open that page as before
          submitting = true; location.href = x.r.url; return 'away';
        }
        if (j.ok === false || !x.r.ok) return refuse(f, j);
        if (!j.redirect) { toast(j.message || 'Изменения сохранены', false); return true; }
        var u = new URL(j.redirect, location.href);
        if (u.pathname !== location.pathname) { submitting = true; location.href = u.href; return 'away'; }
        return fetch(u.href, { credentials: 'same-origin', headers: { accept: 'text/html' } })
          .then(function (r) { return r.text(); })
          .then(function (html) { return { u: u, doc: new DOMParser().parseFromString(html, 'text/html'), msg: j.message }; });
      })
      .then(function (x) {
        if (x === 'away' || x === true || x === false) return x === 'away' ? true : x;
        var flag = window.darkFlashParams ? window.darkFlashParams(x.u.searchParams) : { shown: false, bad: false };
        if (shape(x.doc.querySelector('main.content')) !== before) { submitting = true; location.href = x.u.href; return true; }
        var twin = Array.prototype.filter.call(x.doc.querySelectorAll('form'), function (y) { return new URL(y.getAttribute('action') || x.u.pathname, x.u).href.split('?')[0] === actionOf(f).split('?')[0]; })[index];
        if (twin) {
          syncing = true;
          var seen = {};
          Array.prototype.forEach.call(twin.elements, function (src) {
            if (!src.name) return;
            var list = f.querySelectorAll('[name=' + JSON.stringify(src.name) + ']');
            var i = seen[src.name] = (seen[src.name] || 0); seen[src.name]++;
            var dst = src.type === 'checkbox' || src.type === 'radio' ? Array.prototype.filter.call(list, function (d) { return d.value === src.value; })[0] : list[i];
            if (!dst || dst.type === 'file') return;
            if (dst.type === 'checkbox' || dst.type === 'radio') dst.checked = src.hasAttribute('checked');
            else if (dst.tagName === 'SELECT') { var sel = src.querySelector('option[selected]'); if (sel) dst.value = sel.value; }
            else if (dst.tagName === 'TEXTAREA') dst.value = src.textContent;
            else if (dst.type !== 'hidden') dst.value = src.getAttribute('value') || '';
          });
          syncing = false;
        }
        if (!flag.shown) toast(x.msg || 'Изменения сохранены', false);
        return !flag.bad;
      })
      .catch(function () { toast('Не удалось сохранить: нет связи с панелью или ошибка сервера', true); return false; })
      .then(function (ok) { btns.forEach(function (b) { b.disabled = false; }); f.classList.remove('is-saving'); return ok; });
  }
  window.darkSendForm = sendForm; window.darkRefuse = refuse;
  // Action forms (data-no-guard: add, delete, publish, send…) go the same way: a refusal stays on the page with what was
  // typed and the reason; a success opens the page the route leads to, as before. Forms with a file, a target or
  // data-classic go the usual way; so does a form another script of the page already handles.
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (e.defaultPrevented || submitting || !f.matches || !f.matches('.content form[method=post][data-no-guard], .content form[method=POST][data-no-guard]')) return;
    if (f.hasAttribute('data-classic') || f.hasAttribute('target') || f.querySelector('input[type=file]') || f.hasAttribute('data-api')) return;
    e.preventDefault();
    var by = e.submitter || null;
    var data = new FormData(f); if (by && by.name) data.append(by.name, by.value);
    var btns = f.querySelectorAll('button[type=submit], button:not([type])');
    btns.forEach(function (b) { b.disabled = true; }); f.classList.add('is-saving');
    if (window.darkClearFormErrors) window.darkClearFormErrors(f);
    var fields = f.querySelector('input:not([type=hidden]), select, textarea');
    fetch(actionOf(f), { method: 'POST', body: new URLSearchParams(data), credentials: 'same-origin', headers: { accept: 'text/html', 'x-requested-with': 'fetch' } })
      .then(function (r) { return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (err) { j = null; } return { r: r, j: j, t: t }; }); })
      .then(function (x) {
        var j = x.j;
        if (!j && x.r.ok) { submitting = true; location.href = x.r.url; return; }
        if (!j || j.ok === false || !x.r.ok) {
          j = j || { error: 'Не удалось выполнить действие (ошибка ' + x.r.status + ')' };
          // a form of a single button (a row's «Удалить») gets the toast only: a banner would break its row
          if (fields) refuse(f, j);
          else { var shown = false; if (j.redirect && window.darkFlashParams) { try { shown = window.darkFlashParams(new URL(j.redirect, location.href).searchParams).shown; } catch (err) { shown = false; } } if (!shown) toast(j.error || 'Не удалось выполнить действие', true); }
          return;
        }
        submitting = true;
        if (j.redirect) location.href = new URL(j.redirect, location.href).href; else location.reload();
      })
      .catch(function () { toast('Нет связи с панелью — действие не выполнено', true); })
      .then(function () { if (!submitting) { btns.forEach(function (b) { b.disabled = false; }); f.classList.remove('is-saving'); } });
  });
  function post(f) {
    var go = f.hasAttribute('data-api') && window.darkApiSave ? window.darkApiSave(f) : formSave(f);
    return go.then(function (ok) { if (ok) unmark(f); return ok; });
  }
  var classic = function (f) { return f.hasAttribute('data-drawer') || f.querySelector('input[type=file]'); };
  // Saves every edited form, the last one last.
  function submitAll(main) {
    var list = dirty.filter(function (f) { return f !== main; }).concat(main && dirty.indexOf(main) < 0 ? [] : [main]).filter(Boolean);
    if (list.some(classic)) { // a form that must go the usual way: the others first, then it
      var plain = list.filter(function (f) { return !classic(f); });
      Promise.all(plain.map(post)).then(function () { var c = list.filter(classic)[0]; submitting = true; c.requestSubmit ? c.requestSubmit() : c.submit(); });
      return;
    }
    list.reduce(function (p, f) { return p.then(function () { return post(f); }); }, Promise.resolve());
  }
  // The bar appears by itself on any change, wherever the page is scrolled, so a settings form needs no own "Save" button
  // at its very end. Buttons that do something else (add, publish, delete) stay.
  forms.forEach(function (f) {
    // the template marks its plain «Сохранить» button (data-save), not its text: «Save» in English, a button without
    // a type that is not a save button, or a renamed one are never hidden by mistake
    Array.prototype.forEach.call(f.querySelectorAll('button[data-save]:not([type=button]):not(.btn-danger)'), function (b) {
      b.classList.add('sb-replaced');
    });
    // a row of buttons whose only button went to the bar: no empty strip with a line
    Array.prototype.forEach.call(f.querySelectorAll('.set-actions'), function (row) {
      var rest = Array.prototype.filter.call(row.children, function (c) { return !c.classList.contains('sb-replaced'); });
      row.classList.toggle('is-empty', rest.length === 0);
    });
  });
  forms.forEach(function (f) {
    f.addEventListener('input', function () { if (!syncing) mark(f); });
    f.addEventListener('change', function () { if (!syncing) mark(f); });
    f.addEventListener('submit', function (e) {
      if (submitting || classic(f)) { submitting = true; return; }
      e.preventDefault();
      if (dirty.indexOf(f) < 0) dirty.push(f);
      submitAll(f);
    });
  });
  // fields that belong to a form from another card (the form="…" attribute) mark that form as edited too
  ['input', 'change'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { var f = e.target && e.target.form; if (f && forms.indexOf(f) >= 0 && !f.contains(e.target)) mark(f); });
  });
  document.getElementById('sbSave').addEventListener('click', function () { if (dirty.length) submitAll(dirty[dirty.length - 1]); });
  document.getElementById('sbReset').addEventListener('click', function () { submitting = true; location.reload(); });
  window.addEventListener('beforeunload', function (e) { if (dirty.length && !submitting) { e.preventDefault(); e.returnValue = ''; } });
});

// --- Import of levels from another bot (Уровни → Импорт).
(function () {
  var btn = document.getElementById('importBtn');
  if (!btn) return;
  var input = document.getElementById('importFile');
  var status = document.getElementById('importStatus');
  btn.addEventListener('click', function () {
    var file = input.files[0];
    if (!file) { status.textContent = 'Выберите файл.'; return; }
    status.textContent = 'Читаю файл…';
    file.text().then(function (text) {
      var users;
      try { users = JSON.parse(text); } catch (e) { status.textContent = 'Это не JSON-файл.'; return; }
      btn.disabled = true;
      status.textContent = 'Импортирую…';
      return fetch(btn.getAttribute('data-url'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ users: users })
      }).then(function (r) {
        return r.text().then(function (body) {
          var data = null;
          try { data = JSON.parse(body); } catch (e) {}
          if (data && data.ok) {
            status.textContent = window.darkFmt('Готово: импортировано {0}, пропущено {1}.', data.imported, data.skipped);
          } else if (data) {
            status.textContent = window.darkFmt('Ошибка: {0}', data.error);
          } else if (r.status === 413) {
            status.textContent = 'Файл слишком большой: сервер панели не принял его. Выберите файл поменьше.';
          } else if (r.redirected || r.status === 401 || r.status === 403) {
            status.textContent = window.darkFmt('Сессия истекла или нет прав (HTTP {0}). Обновите страницу и войдите заново.', r.status);
          } else {
            status.textContent = window.darkFmt('Не удалось загрузить файл (ошибка {0}). Попробуйте ещё раз позже.', r.status);
          }
        });
      });
    }).catch(function (e) { status.textContent = window.darkFmt('Не удалось связаться с сервером: {0}', e && e.message ? e.message : e); })
      .then(function () { btn.disabled = false; });
  });
})();

// --- Automod: "Сейчас: …" lines in plain words and the list of special punishments.
// "Сейчас: …" under the word and link filters says in plain words what will happen with the current ticks and lists.
(function () {
  var form = document.getElementById('am-words') && document.querySelector('form.plain');
  if (!form) return;
  var box = function (k) { return form.querySelector('[data-am="' + k + '"]'); };
  var lines = function (ta) { return ta.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); };
  var list = function (a) { var shown = a.slice(0, 5).map(function (x) { return '«' + x + '»'; }).join(', '); return a.length > 5 ? window.darkFmt('{0} и ещё {1}', shown, a.length - 5) : shown; };
  function update() {
    var words = lines(document.getElementById('am-words')); var prof = box('profanity').checked;
    var w = !words.length && !prof ? 'Сейчас слова не проверяются.'
      : prof && words.length ? window.darkFmt('Сейчас удаляются сообщения с матом и со словами {0}.', list(words))
        : prof ? 'Сейчас удаляются сообщения с матом.' : window.darkFmt('Сейчас удаляются сообщения со словами {0}.', list(words));
    document.getElementById('am-words-now').textContent = w;
    var allow = lines(document.getElementById('am-allow')); var links = box('links').checked; var inv = box('invites').checked;
    var l;
    if (links) l = allow.length ? window.darkFmt('Сейчас удаляются все ссылки, кроме ссылок на {0}.', list(allow)) : 'Сейчас удаляются все ссылки — исключений нет.';
    else if (inv) l = 'Сейчас удаляются только приглашения на другие серверы. Остальные ссылки разрешены.';
    else l = 'Сейчас ссылки не проверяются.';
    document.getElementById('am-links-now').textContent = l;
    document.getElementById('am-allow-wrap').classList.toggle('am-idle', !links);
  }
  form.addEventListener('input', update); form.addEventListener('change', update); update();

  // Special punishments: only rules that have one are shown; "Добавить" opens a rule, "Убрать" clears and hides it.
  var add = document.getElementById('pr-add'); var none = document.querySelector('.pr-empty');
  var acts = { delete: 'только удалить сообщение', warn: 'удалить и предупредить', mute: 'удалить и замутить' };
  function summary(d) {
    var k = d.getAttribute('data-rule');
    var a = d.querySelector('[name="rule_' + k + '_action"]').value; var m = d.querySelector('[name="rule_' + k + '_mute"]').value;
    var ch = d.querySelectorAll('[name="rule_' + k + '_ch"]:checked').length; var ro = d.querySelectorAll('[name="rule_' + k + '_roles"]:checked').length;
    var parts = [];
    if (a === 'mute' && m) parts.push(window.darkFmt('удалить и замутить на {0} мин', m)); else if (a) parts.push(acts[a]); else if (m) parts.push(window.darkFmt('мут на {0} мин', m));
    if (ch) parts.push(window.darkFmt('не действует в {0} кан.', ch));
    if (ro) parts.push(window.darkFmt('не действует для {0} рол.', ro));
    d.querySelector('.pr-sum').textContent = parts.length ? parts.join(' · ') : 'настройте ниже';
  }
  function syncAdd() {
    var shown = document.querySelectorAll('.rule-cfg:not([hidden])').length;
    none.hidden = shown > 0;
    Array.prototype.forEach.call(add.options, function (o) { if (!o.value) return; var d = document.querySelector('.rule-cfg[data-rule="' + o.value + '"]'); o.hidden = o.disabled = !d.hidden; });
  }
  add.addEventListener('change', function () {
    var d = document.querySelector('.rule-cfg[data-rule="' + add.value + '"]'); if (!d) return;
    d.hidden = false; d.open = true; add.value = ''; syncAdd(); d.querySelector('select').focus();
  });
  Array.prototype.forEach.call(document.querySelectorAll('.rule-cfg'), function (d) {
    d.addEventListener('input', function () { summary(d); }); d.addEventListener('change', function () { summary(d); });
    d.querySelector('.pr-remove').addEventListener('click', function () {
      d.querySelectorAll('select').forEach(function (x) { x.value = ''; });
      d.querySelectorAll('input[type=number]').forEach(function (x) { x.value = ''; });
      d.querySelectorAll('input[type=checkbox]').forEach(function (x) { x.checked = false; });
      d.querySelectorAll('.ms-x').forEach(function (x) { x.click(); });
      summary(d); d.open = false; d.hidden = true; syncAdd();
      form.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
  syncAdd();
})();

// Achievement editor: the amount for counted conditions, the role for "has a role", nothing for "by hand".
(function () {
  var sel = document.querySelector('[data-ach-cond]');
  if (!sel) return;
  var value = document.querySelector('[data-ach-show="value"]');
  var role = document.querySelector('[data-ach-show="role"]');
  function sync() {
    var v = sel.value;
    if (value) value.hidden = v === 'manual' || v === 'role';
    if (role) role.hidden = v !== 'role';
  }
  sel.addEventListener('change', sync);
  sync();
})();

// Keep the selected group and module visible inside their own horizontal scrollers.
(function () {
  document.querySelectorAll('#grpBar, .mh-tabs').forEach(function (tabs) {
    var on = tabs.querySelector('.is-cur, a.on');
    function edges() {
      tabs.classList.toggle('more-left', tabs.scrollLeft > 4);
      tabs.classList.toggle('more-right', tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 4);
    }
    function position() {
      if (on && tabs.scrollWidth > tabs.clientWidth) {
        var box = tabs.getBoundingClientRect(), item = on.getBoundingClientRect();
        tabs.scrollLeft += item.left - box.left - (box.width - item.width) / 2;
      }
      edges();
    }
    tabs.addEventListener('scroll', edges, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      var observer = new ResizeObserver(position);
      observer.observe(tabs);
      if (on) observer.observe(on);
    } else window.addEventListener('resize', position);
    position();
  });
})();
