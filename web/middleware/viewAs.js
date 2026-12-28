// «Смотреть как» for the platform's owners (/platform?tab=lab): their GET pages are shown as a guest, or as if every
// owner of a server had no Support Pack, had it, or were Support Alumni. Only for reading: a POST (saving, paying) always
// works with the real state. A strip at the top of every page says that the view is simulated and turns it off.
const sp = () => require('../../bot/modules/supportPack');
const isOwner = (id) => require('../../bot/modules/darkCoins').isPlatformOwner(id);
const MODES = ['guest', 'none', 'active', 'plus', 'alumni'];
const LABEL = { guest: 'гость (не вошёл)', none: 'без Support Pack', active: 'с Support Pack', plus: 'с Support Pack+', alumni: 'Support Alumni' };
const safeBack = (v) => (typeof v === 'string' && /^\/(?!\/)[\w\-./?=&%#]{0,300}$/.test(v) ? v : '/platform?tab=lab');

function strip(mode, back) {
  const target = safeBack(back).replace(/&/g, '&amp;');
  return `<div class="viewas-bar" role="status"><span><b>Смотреть как:</b> ${LABEL[mode]}. Это симуляция для владельца платформы — данные не меняются.</span><form method="post" action="/platform/view-as"><input type="hidden" name="back" value="${target}"><button class="btn btn-secondary btn-sm" type="submit" name="as" value="off">Выключить</button></form></div>`;
}

function viewAs(req, res, next) {
  const mode = req.session?.viewAs;
  if (!mode || !MODES.includes(mode) || !isOwner(req.user?.id) || req.method !== 'GET' || req.path.startsWith('/platform/view-as')) return next();
  res.locals.viewAs = mode;
  // the strip goes right after <body …> of every rendered page
  const render = res.render.bind(res);
  res.render = (view, opts, cb) => {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    render(view, opts, (err, html) => {
      if (err) return cb ? cb(err) : req.next(err);
      const out = String(html).replace(/<body([^>]*)>/i, (m) => m + strip(mode, req.originalUrl));
      return cb ? cb(null, out) : res.send(out);
    });
  };
  if (mode === 'guest') {
    req.realUser = req.user;
    req.user = undefined;
    req.isAuthenticated = () => false;
    res.locals.user = null;
    return next();
  }
  return sp().viewAs.run({ sp: mode }, next);
}

/** Changes the simulated view from a same-site form, then goes back to the selected page. */
function setViewAs(req, res) {
  const back = safeBack(req.body?.back);
  if (!isOwner(req.user?.id)) return res.status(404).render('error', { message: 'Страница не найдена.' });
  const as = req.body?.as;
  if (req.session) req.session.viewAs = MODES.includes(as) ? as : null;
  res.redirect(back);
}

module.exports = { viewAs, setViewAs, MODES, LABEL, safeBack };
