// «Музыка»: the live player. What plays is read every 4 seconds (GET …/music/state) while the tab is visible; the progress
// moves every second between the reads. The controls, the volume, the repeat, «add to queue» and the queue's own buttons are
// sent in the background (JSON) and the answer redraws the player at once. A waiting track is dragged to a new place, or
// moved with Alt+↑ / Alt+↓ when it has the focus. Each queue action names the track by its index and key: when the queue
// changed meanwhile the server refuses, and the fresh queue is shown.
(function () {
  var root = document.querySelector('[data-music-live]');
  if (!root || !window.fetch) return;
  var base = root.getAttribute('data-music-live');
  var $ = function (name) { return root.querySelector('[data-ml="' + name + '"]'); };
  var state = null;
  var lastRead = 0;
  var busy = false;
  var LOOP_NONE = 'playlist';

  function fmt(sec) {
    var s = Math.max(0, Math.round(sec || 0)); var h = Math.floor(s / 3600); var m = Math.floor((s % 3600) / 60); var r = String(s % 60).padStart(2, '0');
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + r : m + ':' + r;
  }
  function say(text, bad) {
    var st = $('status'); if (st) st.textContent = text || '';
    if (bad && window.darkToast) window.darkToast(text, true);
  }
  function setText(name, text) { var el = $(name); if (el && el.textContent !== text) el.textContent = text; }

  function drawTime() {
    if (!state) return;
    var pos = state.position + (state.paused ? 0 : (Date.now() - lastRead) / 1000);
    if (state.durationSec) pos = Math.min(pos, state.durationSec);
    setText('time', fmt(pos) + ' / ' + (state.durationSec ? fmt(state.durationSec) : '—'));
    var bar = $('bar'); if (bar) bar.style.width = (state.durationSec ? Math.min(100, (pos / state.durationSec) * 100) : 0).toFixed(1) + '%';
  }

  function queueItem(t) {
    var li = document.createElement('li');
    li.draggable = true; li.tabIndex = 0;
    li.setAttribute('data-i', t.i); li.setAttribute('data-key', t.key);
    var grip = document.createElement('span'); grip.className = 'mq-grip'; grip.setAttribute('aria-hidden', 'true'); grip.textContent = '⋮⋮';
    var title = document.createElement('span'); title.className = 'mq-title'; title.textContent = t.title || '—';
    var dur = document.createElement('span'); dur.className = 'mq-dur'; dur.textContent = t.duration || '';
    li.append(grip, title, dur);
    [['jump', '▶', 'Включить сейчас'], ['remove', '✕', 'Убрать из очереди']].forEach(function (b) {
      var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'mq-btn'; btn.setAttribute('data-ml-act', b[0]); btn.title = b[2]; btn.setAttribute('aria-label', b[2] + ': ' + (t.title || '')); btn.textContent = b[1];
      li.appendChild(btn);
    });
    return li;
  }

  function draw(now) {
    state = now; lastRead = Date.now();
    var player = $('player'); var idle = $('idle');
    if (player) player.hidden = !now;
    if (idle) idle.hidden = Boolean(now);
    if (!now) { setText('where', ''); return; }
    setText('where', '🔊 ' + (now.channel || '') + (now.playlist ? ' · плейлист «' + now.playlist + '»' : ''));
    setText('title', now.title || '');
    var cover = $('cover');
    if (cover) { if (now.thumbnail) { if (cover.getAttribute('src') !== now.thumbnail) cover.src = now.thumbnail; cover.hidden = false; } else cover.hidden = true; }
    setText('state', now.paused ? 'пауза' : 'играет');
    setText('votes', now.votes ? ' · голосов за пропуск: ' + now.votes : '');
    setText('toggle', now.paused ? '▶ Продолжить' : '⏸ Пауза');
    var loop = $('loop');
    if (loop && document.activeElement !== loop) {
      loop.value = now.loop;
      var pl = loop.querySelector('option[value="' + LOOP_NONE + '"]'); if (pl) pl.disabled = !now.playlist;
    }
    var vol = $('volume');
    if (vol && document.activeElement !== vol) { vol.value = now.volume; setText('volout', now.volume + '%'); }
    setText('total', String(now.total));
    var more = $('more'); if (more) { more.hidden = !now.more; var n = more.querySelector('span'); if (n) n.textContent = now.more; }
    var list = $('queue');
    if (list && !dragging) {
      var keys = now.next.map(function (t) { return t.i + '|' + t.key; }).join('\n');
      if (list.getAttribute('data-keys') !== keys) {
        var focusedKey = document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-ml="queue"] li');
        focusedKey = focusedKey ? focusedKey.getAttribute('data-key') : null;
        list.textContent = '';
        now.next.forEach(function (t) { list.appendChild(queueItem(t)); });
        list.setAttribute('data-keys', keys);
        if (focusedKey) { var back = list.querySelector('li[data-key="' + CSS.escape(focusedKey) + '"]'); if (back) back.focus(); }
      }
    }
    drawTime();
  }

  function read() {
    if (document.hidden || busy) return;
    fetch(base + '/music/state', { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.ok) draw(j.now); })
      .catch(function () { /* offline for a moment: the next read tries again */ });
  }

  function send(url, data) {
    busy = true;
    return fetch(url, { method: 'POST', body: new URLSearchParams(data), credentials: 'same-origin', headers: { accept: 'application/json', 'x-requested-with': 'fetch' } })
      .then(function (r) { return r.json().catch(function () { return { ok: r.ok }; }); })
      .then(function (j) {
        busy = false;
        if (j && 'now' in j) draw(j.now);
        if (!j || j.ok === false) {
          var why = j && j.error ? j.error : j && j.flag === 'notplaying' ? 'Сейчас ничего не играет' : 'Очередь изменилась — показана новая';
          say(why, true);
          read();
          return false;
        }
        say('Готово');
        return true;
      })
      .catch(function () { busy = false; say('Нет связи с панелью', true); return false; });
  }

  // the forms of the player: sent in the background (a form with data-confirm is asked first by ui.js, then comes here)
  root.querySelectorAll('[data-ml-form]').forEach(bindForm);
  document.querySelectorAll('#server [data-ml-form]').forEach(bindForm);
  function bindForm(f) {
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var btns = f.querySelectorAll('button'); btns.forEach(function (b) { b.disabled = true; });
      send(f.getAttribute('action'), new FormData(f)).then(function (ok) {
        btns.forEach(function (b) { b.disabled = false; });
        var q = f.querySelector('input[name=query]'); if (ok && q) q.value = '';
      });
    });
    if (f.hasAttribute('data-ml-auto')) f.addEventListener('change', function () { if (f.requestSubmit) f.requestSubmit(); });
  }
  var vol = $('volume');
  if (vol) vol.addEventListener('input', function () { setText('volout', vol.value + '%'); });

  function act(action, li, extra) {
    var data = { action: action, index: li.getAttribute('data-i'), key: li.getAttribute('data-key') };
    Object.keys(extra || {}).forEach(function (k) { data[k] = extra[k]; });
    return send(base + '/music/control', data);
  }
  var list = $('queue');
  if (list) {
    list.addEventListener('click', function (e) {
      var b = e.target.closest('[data-ml-act]'); if (!b) return;
      var li = b.closest('li'); if (li) act(b.getAttribute('data-ml-act'), li);
    });
    list.addEventListener('keydown', function (e) {
      var li = e.target.closest && e.target.closest('li'); if (!li || !e.altKey) return;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      var to = Number(li.getAttribute('data-i')) + (e.key === 'ArrowUp' ? -1 : 1);
      if (to < 0 || to >= (state ? state.total : 0)) return;
      act('move', li, { to: to }).then(function () { var el = list.querySelector('li[data-i="' + to + '"]'); if (el) el.focus(); });
    });
  }
  // drag a waiting track to a new place
  var dragging = null;
  if (list) {
    list.addEventListener('dragstart', function (e) { dragging = e.target.closest('li'); if (dragging) { dragging.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; } });
    list.addEventListener('dragend', function () { if (dragging) dragging.classList.remove('is-drag'); dragging = null; list.querySelectorAll('.is-over').forEach(function (x) { x.classList.remove('is-over'); }); });
    list.addEventListener('dragover', function (e) {
      if (!dragging) return; e.preventDefault();
      var over = e.target.closest('li'); list.querySelectorAll('.is-over').forEach(function (x) { if (x !== over) x.classList.remove('is-over'); });
      if (over && over !== dragging) over.classList.add('is-over');
    });
    list.addEventListener('drop', function (e) {
      if (!dragging) return; e.preventDefault();
      var over = e.target.closest('li'); var from = dragging;
      dragging.classList.remove('is-drag'); dragging = null;
      if (over) over.classList.remove('is-over');
      if (!over || over === from) return;
      act('move', from, { to: over.getAttribute('data-i') });
    });
  }

  // the first state comes with the page; then the reads
  read();
  setInterval(read, 4000);
  setInterval(drawTime, 1000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) read(); });
})();
