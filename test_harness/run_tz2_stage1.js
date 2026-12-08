// Master TZ, stage 1: a form sent in the background gets JSON ({ ok, error, fieldErrors }) and the client never reloads
// on a refusal; the preview of each editor has its own key and the new title; the dock of the top bar shows the module's
// tabs; no orphaned grid classes; tables get a scrolling box.
const fs = require('fs'); const path = require('path'); const http = require('http');
const express = require('express');
const { fetchProtocol, readRedirect, ERROR_CODES, wantsJson } = require('../web/middleware/fetchProtocol');

(async () => {
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

  // a small app with the routes' usual answers
  const app = express();
  app.set('views', path.join(__dirname, '..', 'web', 'views')); app.set('view engine', 'ejs');
  app.use(express.urlencoded({ extended: true }));
  app.use(fetchProtocol);
  app.post('/ok', (q, r) => r.redirect('/page?saved=1'));
  app.post('/away', (q, r) => r.redirect('/other/7'));
  app.post('/bad', (q, r) => r.redirect('/page?invalid=1&err=defaultPoints,decayDays'));
  app.post('/code', (q, r) => r.redirect('/page?noperm=1&need=send'));
  app.post('/denied', (q, r) => r.status(403).render('error', { message: 'Нет доступа к этому разделу.' }));
  app.post('/text', (q, r) => r.status(400).send('<p>Плохой запрос</p>'));
  app.post('/json', (q, r) => (wantsJson(q) ? r.status(400).json({ ok: false, fieldErrors: { a: 'Значение от 1 до 20' } }) : r.redirect('/page?invalid=1')));
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const port = server.address().port;
  const post = (p, fetchy = true) => new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(fetchy ? { 'x-requested-with': 'fetch' } : {}) } }, (res) => {
      let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { j = null; } ok({ status: res.statusCode, j, b, loc: res.headers.location }); });
    });
    req.on('error', no); req.end('x=1');
  });

  await test('success: 200 { ok: true, redirect }', async () => {
    const r = await post('/ok'); assert(r.status === 200 && r.j.ok === true && r.j.redirect === '/page?saved=1', JSON.stringify(r));
    const a = await post('/away'); assert(a.j.ok && a.j.redirect === '/other/7', 'another page');
  });
  await test('invalid fields: 422 { ok: false, error, fieldErrors }', async () => {
    const r = await post('/bad');
    assert(r.status === 422 && r.j.ok === false && r.j.error && r.j.fieldErrors.defaultPoints && r.j.fieldErrors.decayDays, JSON.stringify(r.j));
  });
  await test('a refusal code: 400 with the code for the client\'s text', async () => {
    const r = await post('/code'); assert(r.status === 400 && r.j.ok === false && r.j.code === 'noperm' && r.j.redirect.includes('need=send'), JSON.stringify(r.j));
  });
  await test('an error page or text with a status becomes { ok: false, error }', async () => {
    const d = await post('/denied'); assert(d.status === 403 && d.j.ok === false && d.j.error === 'Нет доступа к этому разделу.', JSON.stringify(d));
    const t = await post('/text'); assert(t.status === 400 && t.j.error === 'Плохой запрос', JSON.stringify(t));
  });
  await test('a route with its own field texts answers JSON to a background form', async () => {
    const r = await post('/json'); assert(r.status === 400 && r.j.fieldErrors.a === 'Значение от 1 до 20', JSON.stringify(r.j));
  });
  await test('an ordinary browser post is not touched', async () => {
    const r = await post('/bad', false); assert(r.status === 302 && r.loc === '/page?invalid=1&err=defaultPoints,decayDays', JSON.stringify(r));
  });
  await test('readRedirect: unknown codes are a success, field names are filtered', async () => {
    assert(readRedirect('/x?saved=1').ok, 'saved');
    const r = readRedirect('/x?err=a,<script>,b'); assert(!r.ok && Object.keys(r.fieldErrors).join() === 'a,b', JSON.stringify(r));
  });
  await test('the refusal codes are the same as the error toasts of panel.js', async () => {
    const js = read('web/public/js/panel.js');
    const bad = [...js.matchAll(/^ {4}(\w+): \[.*, true\],?$/gm)].map((m) => m[1]);
    const missing = bad.filter((c) => !ERROR_CODES.includes(c));
    assert(bad.length > 30 && !missing.length, `not in ERROR_CODES: ${missing}`);
  });
  server.close();

  await test('client: a refusal never reloads, keeps the form unsaved, marks the fields', async () => {
    const js = read('web/public/js/panel.js');
    const save = js.slice(js.indexOf('function formSave'), js.indexOf('window.darkSendForm'));
    const refuse = js.slice(js.indexOf('function refuse'), js.indexOf('function sendForm'));
    assert(!/location\.(reload\(|href\s*=[^=])/.test(refuse), 'refuse navigates');
    assert(/x-requested-with': 'fetch'/.test(js), 'header');
    assert(/if \(j\.ok === false \|\| !x\.r\.ok\) return refuse\(f, j\)/.test(save), 'refusal before any navigation');
    assert(/darkFormErrors\(f, text, j\.fieldErrors\)/.test(refuse), 'fields marked');
    const ui = ['ui-select', 'ui-nav', 'ui-modal', 'ui-forms', 'ui-tables'].map((n) => require('fs').readFileSync(require('path').join(__dirname, '..', 'web', 'public', 'js', n + '.js'), 'utf8')).join('\n');
    assert(/window\.darkFormErrors = function/.test(ui) && /classList\.add\('is-invalid'\)/.test(ui) && /setAttribute\('aria-invalid', 'true'\)/.test(ui), 'darkFormErrors');
  });
  await test('client: action forms (data-no-guard) go through the same answer', async () => {
    const js = read('web/public/js/panel.js');
    assert(/form\[method=post\]\[data-no-guard\]/.test(js) && /data-classic/.test(js), 'no-guard handler');
  });

  await test('preview: own key per editor, new title, the hidden bar 48 px, the shown one on the right / above', async () => {
    const pg = read('web/views/partials/preview-group.ejs');
    assert(pg.includes('Предпросмотр в Discord') && pg.includes('pv-aside'), 'title / class');
    assert(read('web/views/partials/embed-editor.ejs').includes("key: 'embed-' + prefix"), 'per-editor key');
    const css = read('web/styles/99-layout.css');
    assert(/grid-template-columns: minmax\(0, 1\.35fr\) minmax\(340px, 440px\)/.test(css), 'desktop columns');
    assert(/max-height: 46vh/.test(css) && /min-height: 48px/.test(css), 'mobile height / bar');
    assert(!/grid-row: 1 \/ span 4/.test(css), 'fragile span 4');
    assert(!/every embed editor of the page opens and closes together/.test(['ui-select', 'ui-nav', 'ui-modal', 'ui-forms', 'ui-tables'].map((n) => require('fs').readFileSync(require('path').join(__dirname, '..', 'web', 'public', 'js', n + '.js'), 'utf8')).join('\n')), 'editors toggled together');
  });
  await test('dock: the module\'s tabs, not the groups', async () => {
    const sb = read('web/views/partials/sidebar.ejs');
    assert(/<nav class="tb-dock" aria-label="Разделы модуля" aria-hidden="true"><\/nav>/.test(sb), 'empty dock');
    const ui = ['ui-select', 'ui-nav', 'ui-modal', 'ui-forms', 'ui-tables'].map((n) => require('fs').readFileSync(require('path').join(__dirname, '..', 'web', 'public', 'js', n + '.js'), 'utf8')).join('\n');
    assert(/querySelector\('\.content \.mh-tabs'\)/.test(ui) && /io\.observe\(head\)/.test(ui) && /dk-title/.test(ui), 'observer on .mh-tabs');
  });
  await test('no orphaned grid classes; .panel-grid-2 and .table-wrap exist', async () => {
    const dir = path.join(__dirname, '..', 'web', 'views', 'dashboard');
    const left = fs.readdirSync(dir).filter((f) => f.endsWith('.ejs') && f !== 'overview.ejs').filter((f) => /\bg-(c1|c2|r2|span)\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    assert(!left.length, left.join());
    const css = read('web/styles/99-layout.css');
    assert(/\.panel-grid-2 \{ display: grid;/.test(css) && /max-width: 959\.98px\) \{ \.panel-grid-2/.test(css) && /\.table-wrap \{ (position: relative; )?width: 100%;/.test(css), 'classes');
  });

  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.l}${r.ok ? '' : `\n      ${r.e}`}`));
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
