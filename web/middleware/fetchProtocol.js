// One answer for a form sent in the background (panel.js sends it with «X-Requested-With: fetch»): JSON instead of a
// page to follow, so a refused save never reloads the page and never loses what was typed.
//   success          200 { ok: true, message?, redirect }   redirect: the address the route would have led to
//   refused          400 / 403 / 422 { ok: false, error, code?, fieldErrors?, redirect? }
// Routes keep answering as they always did (a redirect with ?saved / ?invalid&err=a,b / ?noperm…, an error page with a
// status): the answer is turned into JSON here. An ordinary browser post (no header) is not touched.

// The codes in a redirect's address that mean «refused»: the same as the error toasts of web/public/js/panel.js (a test
// keeps both lists the same). Their texts live there; the client shows the text for `code`.
const ERROR_CODES = [
  'achlimit', 'ach_already', 'warn_already', 'invalid', 'nobot', 'revokefail', 'badterm', 'running', 'nomessage', 'rolenotallowed', 'noperm', 'isbot',
  'notmember', 'toomany', 'badchannel', 'badlogin', 'tr_treasury', 'tr_nobody', 'tr_small', 'tr_channel', 'tr_post', 'tr_two',
  'tr_closed', 'goal_max', 'goal_channel', 'notplaying', 'offline', 'baduser', 'lognoforum', 'logperm', 'logkey', 'ssperm', 'ssmax', 'ssfail',
  'msgfail', 'msgpast', 'msgnoright', 'whfail', 'logfail', 'gwnone', 'gwretry', 'error'
];
const FIELD_TEXT = 'Проверьте это поле';
const isFetch = (req) => String(req.get('x-requested-with') || '').toLowerCase() === 'fetch' && req.method !== 'GET' && req.method !== 'HEAD';
const textOf = (v) => String(v || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

/** What a redirect's address says: { ok, code, fieldErrors }. */
function readRedirect(url, base = 'http://x') {
  let u; try { u = new URL(url, base); } catch { return { ok: true, code: null, fieldErrors: null }; }
  const code = ERROR_CODES.find((k) => u.searchParams.has(k)) || null;
  const fields = String(u.searchParams.get('err') || '').split(',').map((s) => s.trim()).filter((s) => /^[\w.[\]-]{1,60}$/.test(s));
  const fieldErrors = fields.length ? Object.fromEntries(fields.map((f) => [f, FIELD_TEXT])) : null;
  return { ok: !code && !fieldErrors, code: code || (fieldErrors ? 'invalid' : null), fieldErrors };
}

function fetchProtocol(req, res, next) {
  if (!isFetch(req)) return next();
  res.setHeader('Vary', 'X-Requested-With');
  const redirect = res.redirect.bind(res);
  const render = res.render.bind(res);
  const send = res.send.bind(res);
  res.redirect = function (a, b) {
    const url = typeof a === 'number' ? b : a;
    if (res.headersSent || typeof url !== 'string') return redirect(a, b);
    const r = readRedirect(url, `${req.protocol}://${req.get('host') || 'x'}`);
    if (r.ok) return res.status(200).json({ ok: true, redirect: url });
    return res.status(r.fieldErrors ? 422 : 400).json({ ok: false, error: r.fieldErrors ? 'Не сохранено: проверьте отмеченные поля' : 'Действие не выполнено', code: r.code, ...(r.fieldErrors ? { fieldErrors: r.fieldErrors } : {}), redirect: url });
  };
  res.render = function (view, locals, cb) {
    if (res.statusCode >= 400 && !cb) return res.json({ ok: false, error: textOf(locals?.message) || 'Не удалось выполнить действие' });
    return render(view, locals, cb);
  };
  res.send = function (body) {
    const type = String(res.get('content-type') || '');
    if (res.statusCode >= 400 && typeof body === 'string' && !/json/.test(type)) {
      res.set('content-type', 'application/json; charset=utf-8');
      return send(JSON.stringify({ ok: false, error: textOf(body) || 'Не удалось выполнить действие' }));
    }
    return send(body);
  };
  return next();
}

/** A route that can answer with JSON itself (its own field texts) does so for the API and for a form sent in the background. */
const wantsJson = (req) => String(req.get('accept') || '').includes('application/json') || isFetch(req);

module.exports = { fetchProtocol, readRedirect, ERROR_CODES, isFetch, wantsJson };
