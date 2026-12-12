// «Код» → «Блоки»: steps put together in the panel become ordinary JavaScript for the sandbox (bot/modules/scripts.js).
// One file for both sides: the browser shows the code as it is built, the server builds it again from the blocks when
// they are saved (so what runs never depends on what the browser sent as code). Every text and ID goes into the code
// only through JSON.stringify or a strict check — a block cannot break out of its string.
(function (root) {
  'use strict';
  var SNOW = /^\d{15,25}$/;
  var MAX_STEPS = 60;
  var MAX_DEPTH = 4;
  var STEPS = {
    reply: 'Ответить', send: 'Написать в канал', dm: 'Написать в личные сообщения', random: 'Случайный ответ',
    addRole: 'Выдать роль', removeRole: 'Снять роль', toggleRole: 'Выдать или снять роль', react: 'Поставить реакцию',
    deleteMsg: 'Удалить сообщение', count: 'Счётчик +1', 'if': 'Если…', stop: 'Остановиться'
  };
  var CONDS = {
    hasRole: 'у участника есть роль', notRole: 'у участника нет роли', textHas: 'в сообщении есть слово', argIs: 'первое слово после команды —',
    button: 'нажата кнопка', chance: 'шанс, %', countAtLeast: 'счётчик не меньше', channel: 'это канал'
  };
  var VARS = {
    user: '(event.user ? "<@" + event.user.id + ">" : "")', name: '(event.user ? event.user.displayName : "")',
    server: '(event.guild ? event.guild.name : "")', members: '(event.guild ? event.guild.memberCount : 0)',
    channel: '(event.channel ? "<#" + event.channel.id + ">" : "")', args: 'event.args.join(" ")',
    arg1: '(event.args[0] || "")', arg2: '(event.args[1] || "")', count: 'count'
  };

  function lit(v, max) { return JSON.stringify(String(v == null ? '' : v).slice(0, max || 2000)); }
  /** A text with {name}, {user}, {count}… → a JS expression. */
  function text(t, max) {
    var s = String(t == null ? '' : t).slice(0, max || 2000);
    var out = []; var re = /\{([a-z0-9]+)\}/g; var last = 0; var m;
    while ((m = re.exec(s))) {
      if (!VARS[m[1]]) continue;
      if (m.index > last) out.push(lit(s.slice(last, m.index)));
      out.push(VARS[m[1]]);
      last = m.index + m[0].length;
    }
    if (last < s.length || !out.length) out.push(lit(s.slice(last)));
    return out.length === 1 ? out[0] : out.join(' + ');
  }
  function id(v) { return SNOW.test(String(v || '')) ? lit(v) : null; }
  function key(v) { return String(v || '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 40) || 'счётчик'; }
  function color(v) { return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? lit(v) : null; }

  function message(st) {
    var body = text(st.text);
    var buttons = (Array.isArray(st.buttons) ? st.buttons : []).slice(0, 5).filter(function (b) { return b && String(b.label || '').trim(); }).map(function (b, i) {
      var bid = String(b.id || '').replace(/[^\w-]/g, '').slice(0, 40) || 'b' + (i + 1);
      var style = ['primary', 'secondary', 'success', 'danger'].indexOf(b.style) >= 0 ? b.style : 'secondary';
      return '{ label: ' + lit(b.label, 80) + ', id: ' + lit(bid) + ', style: ' + lit(style) + ' }';
    });
    var parts = [];
    if (st.card) {
      var e = ['description: ' + body];
      if (String(st.title || '').trim()) e.unshift('title: ' + text(st.title, 256));
      var c = color(st.color); if (c) e.push('color: ' + c);
      parts.push('embeds: [{ ' + e.join(', ') + ' }]');
    } else parts.push('content: ' + body);
    if (buttons.length) parts.push('buttons: [' + buttons.join(', ') + ']');
    if (st.hidden) parts.push('ephemeral: true');
    return '{ ' + parts.join(', ') + ' }';
  }

  function cond(c) {
    c = c || {};
    var v = c.v;
    switch (c.k) {
      case 'hasRole': return id(v) && '(event.user && event.user.roles.indexOf(' + id(v) + ') >= 0)';
      case 'notRole': return id(v) && '!(event.user && event.user.roles.indexOf(' + id(v) + ') >= 0)';
      case 'textHas': return String(v || '').trim() && '(event.message && event.message.content.toLowerCase().indexOf(' + lit(String(v).trim().toLowerCase(), 200) + ') >= 0)';
      case 'argIs': return '((event.args[0] || "").toLowerCase() === ' + lit(String(v || '').trim().toLowerCase(), 100) + ')';
      case 'button': return '(event.type === "button" && event.button.id === ' + lit(String(v || '').replace(/[^\w-]/g, '').slice(0, 40)) + ')';
      case 'chance': return '(Math.random() * 100 < ' + Math.max(0, Math.min(100, Number(v) || 0)) + ')';
      case 'countAtLeast': return '(count >= ' + (Math.trunc(Number(v)) || 0) + ')';
      case 'channel': return id(v) && '(event.channel && event.channel.id === ' + id(v) + ')';
      default: return null;
    }
  }

  /** The steps → lines of code. budget: { left } counts the steps so a huge tree is cut. */
  function lines(steps, depth, budget, pad) {
    var out = [];
    (Array.isArray(steps) ? steps : []).forEach(function (st) {
      if (!st || typeof st !== 'object' || budget.left <= 0) return;
      budget.left -= 1;
      var r = id(st.role);
      switch (st.t) {
        case 'reply': out.push(pad + 'reply(' + message(st) + ');'); break;
        case 'send': if (id(st.channel)) out.push(pad + 'send(' + id(st.channel) + ', ' + message(st) + ');'); break;
        case 'dm': out.push(pad + 'dm(' + text(st.text) + ');'); break;
        case 'random': {
          var opts = (Array.isArray(st.options) ? st.options : []).filter(function (o) { return String(o || '').trim(); }).slice(0, 20).map(function (o) { return text(o); });
          if (opts.length) out.push(pad + 'reply(pick([' + opts.join(', ') + ']));');
          break;
        }
        case 'addRole': if (r) out.push(pad + 'addRole(' + r + ');'); break;
        case 'removeRole': if (r) out.push(pad + 'removeRole(' + r + ');'); break;
        case 'toggleRole': if (r) out.push(pad + 'if (event.user && event.user.roles.indexOf(' + r + ') >= 0) removeRole(' + r + '); else addRole(' + r + ');'); break;
        case 'react': if (String(st.emoji || '').trim()) out.push(pad + 'react(' + lit(String(st.emoji).trim(), 60) + ');'); break;
        case 'deleteMsg': out.push(pad + 'deleteMessage();'); break;
        case 'count': out.push(pad + 'count = store.add(' + lit(key(st.key)) + (st.perUser ? ' + ":" + (event.user ? event.user.id : "")' : '') + ', ' + (Math.trunc(Number(st.by)) || 1) + ');'); break;
        case 'stop': out.push(pad + 'return;'); break;
        case 'if': {
          var c = cond(st.c);
          if (!c || depth >= MAX_DEPTH) break;
          out.push(pad + 'if (' + c + ') {');
          out = out.concat(lines(st.then, depth + 1, budget, pad + '  '));
          var other = lines(st['else'], depth + 1, budget, pad + '  ');
          if (other.length) { out.push(pad + '} else {'); out = out.concat(other); }
          out.push(pad + '}');
          break;
        }
        default: break;
      }
    });
    return out;
  }

  /** Blocks ({ steps: [...] }) → the code of the script. */
  function generate(blocks) {
    var steps = blocks && Array.isArray(blocks.steps) ? blocks.steps : [];
    var body = lines(steps, 0, { left: MAX_STEPS }, '');
    return ['// Собрано из блоков в панели. Чтобы править код руками, нажмите «Перевести в код».', 'let count = 0;'].concat(body).join('\n');
  }

  var api = { STEPS: STEPS, CONDS: CONDS, VARS: Object.keys(VARS), MAX_STEPS: MAX_STEPS, MAX_DEPTH: MAX_DEPTH, generate: generate, text: text };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ScriptBlocks = api;
})(this);
