// Incoming webhooks: the field map (paths, headers, no prototype walking, only http(s) links, no pings), the filter, the
// form, the address (only a hash kept, shown once, a new one kills the old), receiving (unknown address, the limit per
// minute, switched off, the HMAC signature over the raw body, not JSON, filtered, the bot offline), posting to a channel,
// the forum bridge (one post per item, updates into it, tags by state, closing and reopening, a deleted post made again),
// the raw-body route before the CSRF guard, the panel page (presets, the address once, «Проверить», edit, delete, rights).
process.env.DATABASE_PATH = './data/test_inbound.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
process.env.WEB_BASE_URL = 'https://panel.example';
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const crypto = require('crypto');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000020'; const OWNER = '300000000000000101'; const TEXT = '850000000000000041'; const FORUM = '850000000000000042';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const ih = require('../bot/modules/inboundHooks');
  const { ChannelType } = require('discord.js');

  // a fake Discord: a text channel and a forum with tags
  const sent = []; const threads = new Map(); let tseq = 0;
  const makeThread = (name, message) => {
    const t = { id: `95000000000000000${++tseq}`, name, archived: false, appliedTags: [], messages: [message],
      send: async (p) => { t.messages.push(p); }, setArchived: async (v) => { t.archived = v; }, setAppliedTags: async (tags) => { t.appliedTags = tags; } };
    threads.set(t.id, t); return t;
  };
  const text = { id: TEXT, type: ChannelType.GuildText, send: async (p) => { sent.push(p); } };
  const forum = { id: FORUM, type: ChannelType.GuildForum, availableTags: [{ id: 't1', name: 'Открыта' }, { id: 't2', name: 'Закрыта' }, { id: 't3', name: 'Баг' }],
    threads: { create: async ({ name, message }) => makeThread(name, message), fetch: async (id) => threads.get(id) || null } };
  const client = { channels: { cache: new Map([[TEXT, text], [FORUM, forum]]), fetch: async (id) => (id === TEXT ? text : id === FORUM ? forum : null) } };
  const urlParts = (url) => url.split('/hooks/in/')[1].split('/');
  const post = (url, body, headers = {}) => { const [slug, token] = urlParts(url); return ih.receive({ slug, token, headers, raw: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), client }); };

  await test('the map: paths into objects and arrays, headers, no prototype, only http(s) links, no pings, empty → nothing', async () => {
    const data = { issue: { number: 7, title: 'Падает <@&1> @everyone', labels: [{ name: 'bug' }] }, url: 'javascript:alert(1)', ok: 'https://x.example/7' };
    assert.strictEqual(ih.pick(data, 'issue.labels.0.name'), 'bug');
    assert.strictEqual(ih.pick(data, '__proto__.polluted'), undefined);
    assert.strictEqual(ih.pick(data, 'issue.constructor'), undefined);
    assert.strictEqual(ih.pick(data, 'header.x-github-event', { 'x-github-event': 'issues' }), 'issues');
    assert.strictEqual(ih.fill('#{{issue.number}} {{issue.title}} {{nope}} {{issue}}', data, {}, 200), '#7 Падает <@&1> @everyone');
    const hook = { template: JSON.stringify({ title: '{{issue.title}}', url: '{{url}}', description: 'x', fields: [{ name: 'Метка', value: '{{issue.labels.0.name}}' }], buttonLabel: 'Открыть', buttonUrl: '{{ok}}' }) };
    const m = ih.build(hook, data);
    assert(!m.embeds[0].url, 'javascript: dropped');
    assert.deepStrictEqual(m.allowedMentions, { parse: [] });
    assert.strictEqual(m.embeds[0].fields[0].value, 'bug');
    assert.strictEqual(m.components[0].components[0].data.url, 'https://x.example/7');
    assert.strictEqual(ih.build({ template: JSON.stringify({ title: '{{nope}}' }) }, data), null);
    assert(ih.passes({ filter: JSON.stringify({ path: 'header.x-github-event', values: ['issues'] }) }, {}, { 'x-github-event': 'issues' }));
    assert(!ih.passes({ filter: JSON.stringify({ path: 'action', values: ['opened'] }) }, { action: 'edited' }));
  });

  await test('the form: name, channel, an empty map refused; fields, tags, filter and the switch read', async () => {
    assert.throws(() => ih.fromForm({ name: 'a', channelId: TEXT, title: 'x' }), /2 символа/);
    assert.throws(() => ih.fromForm({ name: 'Хук', channelId: 'x', title: 'x' }), /канал/);
    assert.throws(() => ih.fromForm({ name: 'Хук', channelId: TEXT }), /хотя бы/);
    const v = ih.fromForm({ name: 'Хук', channelId: TEXT, title: 't', fields: 'Сумма = {{amount}}\nбез равно', filterPath: 'action', filterValues: 'opened, closed', keyPath: 'id', tags: 'open = Открыта\nплохо', close: 'closed', enabled: ['', 'on'], signatureHeader: 'X-Signature' });
    assert.deepStrictEqual(JSON.parse(v.template).fields, [{ name: 'Сумма', value: '{{amount}}' }]);
    assert.deepStrictEqual(JSON.parse(v.filter), { path: 'action', values: ['opened', 'closed'] });
    assert.deepStrictEqual(JSON.parse(v.bridge).tags, { open: 'Открыта' });
    assert(v.enabled === true && v.signatureHeader === 'x-signature');
    assert.throws(() => ih.fromForm({ name: 'Хук', channelId: TEXT, title: 't', buttonUrl: 'plain text' }), /Для кнопки укажите ссылку/);
    assert.doesNotThrow(() => ih.fromForm({ name: 'Хук', channelId: TEXT, title: 't', buttonUrl: '{{issue.html_url}}' }));
    const full = ih.build({ template: JSON.stringify({
      title: 't'.repeat(256), description: 'd'.repeat(3500), footer: 'f'.repeat(200),
      fields: Array.from({ length: 10 }, () => ({ name: 'n'.repeat(100), value: 'v'.repeat(300) }))
    }) }, {}).embeds[0];
    assert(full.title.length + full.description.length + full.footer.text.length +
      full.fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0) <= 6000);
    assert.strictEqual(ih.fromForm({ name: 'Хук', channelId: TEXT, title: 't', enabled: '' }).enabled, false);
  });

  let simple;
  await test('the address: only a hash kept, the limit of hooks, a new address kills the old one', async () => {
    simple = await ih.create(G, OWNER, ih.fromForm({ name: 'Заказы', channelId: TEXT, title: 'Заказ {{id}}', description: '{{status}}' }));
    assert(/^https:\/\/panel\.example\/hooks\/in\/[0-9a-f]{18}\/[\w-]{32}$/.test(simple.url), simple.url);
    const [, token] = urlParts(simple.url);
    assert(simple.hook.tokenHash !== token && simple.hook.tokenHash === ih.sha256(token));
    assert.strictEqual((await post(simple.url, { id: 1, status: 'оплачен' })).code, 200);
    const r = await ih.rotate(G, simple.hook.id);
    assert.strictEqual((await post(simple.url, { id: 1 })).code, 404, 'the old address is dead');
    simple.url = r.url;
    assert.strictEqual((await post(simple.url, { id: 2, status: 'новый' })).code, 200);
    for (let i = 0; i < 3; i++) await ih.create(G, OWNER, ih.fromForm({ name: `Лишний ${i}`, channelId: TEXT, title: 'x' }));
    await ih.create(G, OWNER, ih.fromForm({ name: 'Пятый', channelId: TEXT, title: 'x' }));
    await assert.rejects(ih.create(G, OWNER, ih.fromForm({ name: 'Шестой', channelId: TEXT, title: 'x' })), /предел/);
    for (const h of await db.InboundHook.findAll({ where: { guildId: G } })) if (h.id !== simple.hook.id) await ih.remove(G, h.id);
  });

  await test('receiving: posted without pings; unknown, switched off, not JSON, filtered, the bot offline, the limit', async () => {
    const last = sent[sent.length - 1];
    assert(/Заказ 2/.test(last.embeds[0].title) && last.embeds[0].description === 'новый' && last.allowedMentions.parse.length === 0);
    const [slug, token] = urlParts(simple.url);
    assert.strictEqual((await ih.receive({ slug, token: 'nope', raw: Buffer.from('{}'), client })).code, 404);
    assert.strictEqual((await ih.receive({ slug: 'zz', token, raw: Buffer.from('{}'), client })).code, 404);
    assert.strictEqual((await post(simple.url, 'не json')).code, 400);
    assert.strictEqual((await ih.receive({ slug, token, raw: Buffer.from('{"id":3}'), client: null })).code, 503);
    await db.InboundHook.update({ filter: JSON.stringify({ path: 'status', values: ['оплачен'] }) }, { where: { id: simple.hook.id } });
    const f = await post(simple.url, { id: 4, status: 'новый' });
    assert(f.code === 202 && f.body.delivered === false);
    await db.InboundHook.update({ enabled: false }, { where: { id: simple.hook.id } });
    assert.strictEqual((await post(simple.url, { id: 5 })).code, 410);
    await db.InboundHook.update({ enabled: true, filter: '{}' }, { where: { id: simple.hook.id } });
    const h = await db.InboundHook.findByPk(simple.hook.id);
    assert(h.received >= 6 && h.delivered === 2 && h.lastStatus === 'disabled', `${h.received}/${h.delivered}/${h.lastStatus}`);
    ih._windows.clear();
    let code = 0; for (let i = 0; i <= ih.PER_MINUTE; i++) code = (await post(simple.url, { id: 9, status: 'x' })).code;
    assert.strictEqual(code, 429);
    ih._windows.clear();
  });

  await test('signed deliveries can retry after failure, resist concurrent replays and expire in ten minutes', async () => {
    const signed = await ih.create(G, OWNER, ih.fromForm({ name: 'Проверка', channelId: TEXT, title: 'Тест' }), { secret: 'test-key' });
    const [slug, token] = urlParts(signed.url);
    const raw = Buffer.from('{"id":42}');
    const headers = { 'x-hub-signature-256': crypto.createHmac('sha256', 'test-key').update(raw).digest('hex') };
    const now = Date.now();
    const receive = (ms, bot = client) => ih.receive({ slug, token, raw, headers, client: bot, now: now + ms });
    const before = sent.length;
    try {
      assert.strictEqual((await receive(0, { channels: { cache: new Map() } })).code, 502);
      const pair = await Promise.all([receive(1), receive(1)]);
      assert.deepStrictEqual(pair.map((r) => r.code).sort(), [200, 202]);
      assert.strictEqual(sent.length, before + 1);
      assert((await receive(600000)).body.duplicate);
      assert.strictEqual((await receive(600001)).code, 200);
      assert.strictEqual(sent.length, before + 2);
    } finally { await ih.remove(G, signed.hook.id); }
    assert.strictEqual(await db.InboundReceipt.count({ where: { hookId: signed.hook.id } }), 0);
  });

  await test('unsigned webhooks deliver duplicate requests only once', async () => {
    const { hook, url } = await ih.create(G, OWNER, ih.fromForm({ name: 'Уведомления', channelId: TEXT, title: 'Новость' }));
    const [slug, token] = urlParts(url);
    const before = sent.length;
    try {
      const receive = () => ih.receive({ slug, token, raw: Buffer.from('{"id":11}'), client });
      const pair = await Promise.all([receive(), receive()]);
      assert.deepStrictEqual(pair.map((result) => result.code).sort(), [200, 202]);
      assert.strictEqual(sent.length, before + 1);
    } finally { await ih.remove(G, hook.id); }
  });

  let gh;
  await test('the signature: HMAC-SHA256 over the raw body, «sha256=» or bare; a wrong one refused; the secret encrypted', async () => {
    const v = ih.fromForm({ name: 'GitHub', channelId: FORUM, ...ih.PRESETS.github_issues.template, filterPath: 'header.x-github-event', filterValues: 'issues, issue_comment',
      keyPath: 'issue.number', statePath: 'issue.state', tags: 'open = Открыта\nclosed = Закрыта', close: 'closed' });
    gh = await ih.create(G, OWNER, v, { secret: 'топ-секрет' });
    assert(gh.hook.signingSecret && !gh.hook.signingSecret.includes('топ-секрет'));
    const body = JSON.stringify({ action: 'opened', issue: { number: 12, title: 'Не грузится', state: 'open', html_url: 'https://github.com/o/r/issues/12' }, sender: { login: 'dev' }, repository: { full_name: 'o/r' } });
    const sig = 'sha256=' + crypto.createHmac('sha256', 'топ-секрет').update(body).digest('hex');
    assert.strictEqual((await post(gh.url, body, { 'x-github-event': 'issues', 'x-hub-signature-256': 'sha256=00' })).code, 401);
    assert.strictEqual((await post(gh.url, body, { 'x-github-event': 'issues' })).code, 401);
    const r = await post(gh.url, body, { 'x-github-event': 'issues', 'x-hub-signature-256': sig });
    assert.strictEqual(r.code, 200, JSON.stringify(r));
    const replay = await post(gh.url, body, { 'x-github-event': 'issues', 'x-hub-signature-256': sig.slice(7).toUpperCase() });
    assert.strictEqual(replay.code, 202);
    assert(replay.body.duplicate && !replay.body.delivered);
    assert.strictEqual((await gh.hook.reload()).delivered, 1);
    gh.sign = (b) => 'sha256=' + crypto.createHmac('sha256', 'топ-секрет').update(b).digest('hex');
  });

  await test('the forum bridge: one post per item, updates into it, tags by state, closing and reopening, a lost post made again', async () => {
    const row = await db.InboundThread.findOne({ where: { hookId: gh.hook.id, itemKey: '12' } });
    const t = threads.get(row.threadId);
    assert(t && t.name === '#12 Не грузится' && t.appliedTags.join() === 't1');
    const send = async (payload, event = 'issues') => { const b = JSON.stringify(payload); return post(gh.url, b, { 'x-github-event': event, 'x-hub-signature-256': gh.sign(b) }); };
    t.appliedTags = ['t3', 't1'];
    await send({ action: 'created', issue: { number: 12, title: 'Не грузится', state: 'open' }, comment: { body: 'Повторил' }, sender: { login: 'qa' } }, 'issue_comment');
    assert.strictEqual(t.messages.length, 2);
    assert(/Повторил/.test(t.messages[1].embeds[0].description));
    await send({ action: 'closed', issue: { number: 12, title: 'Не грузится', state: 'closed' }, sender: { login: 'dev' } });
    assert(t.archived && t.appliedTags.join() === 't3,t2', t.appliedTags.join());
    await send({ action: 'reopened', issue: { number: 12, title: 'Не грузится', state: 'open' }, sender: { login: 'dev' } });
    assert(!t.archived && t.appliedTags.join() === 't3,t1');
    assert.strictEqual((await send({ action: 'x' }, 'push')).code, 202, 'other events filtered');
    threads.delete(t.id);
    await send({ action: 'edited', issue: { number: 12, title: 'Не грузится', state: 'open' }, sender: { login: 'dev' } });
    const again = await db.InboundThread.findOne({ where: { hookId: gh.hook.id, itemKey: '12' } });
    assert(again.threadId !== t.id && threads.has(again.threadId));
    await send({ action: 'opened', issue: { number: 13, title: 'Второй', state: 'open' }, sender: { login: 'dev' } });
    assert.strictEqual(await db.InboundThread.count({ where: { hookId: gh.hook.id } }), 2);
  });

  await test('the route: raw body before the CSRF guard, form parsing skipped for it', async () => {
    const src = fs.readFileSync('web/index.js', 'utf8');
    const at = src.indexOf("app.post('/hooks/in/:slug/:token'");
    assert(at > 0 && at < src.indexOf('app.use(csrfGuard)'));
    assert(/req\.path\.startsWith\('\/hooks\/in\/'\)( \|\| [^?]+)? \? next\(\) : formBody\(req, res, next\)/.test(src));
    const express = require('express');
    const app = express();
    app.post('/hooks/in/:slug/:token', express.raw({ type: () => true, limit: '64kb' }), async (req, res) => {
      const r = await ih.receive({ slug: req.params.slug, token: req.params.token, headers: req.headers, raw: req.body, client });
      res.status(r.code).json(r.body);
    });
    const server = app.listen(0);
    const body = JSON.stringify({ action: 'opened', issue: { number: 14, title: 'HTTP', state: 'open' }, sender: { login: 'dev' } });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/hooks/in/${urlParts(gh.url).join('/')}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-hub-signature-256': gh.sign(body) }, body });
    server.close();
    assert.strictEqual(res.status, 200, await res.text());
  });

  // ---- the panel ----
  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  let perms = '536870912'; // Manage Webhooks
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: OWNER }; rq.guildAccess = { permissions: perms }; n(); } });
  stub('discordApi.js', { getGuild: async (id) => ({ id, name: 'T', icon: null, owner_id: OWNER }), getUsers: async () => ({}), getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [{ id: TEXT, name: 'заказы', type: 0 }, { id: FORUM, name: 'задачи', type: 15 }, { id: '850000000000000049', name: 'голос', type: 2 }], getGuildRoles: async () => [] });
  stub('botBridge.js', { getClient: () => client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  const session = {};
  app.use((rq, s, n) => { rq.session = session; s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/inboundHooks')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const form = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
  const page = async () => { const r = await fetch(base + '/webhooks-inbound'); const h = await r.text(); assert.strictEqual(r.status, 200, h.slice(0, 600)); return h; };

  await test('panel: the list, a preset, the address shown once, «Проверить», edit, «Новая ссылка», delete; rights', async () => {
    let html = await page();
    for (const x of ['Заказы', 'GitHub', 'подпись проверяется', 'Новый входящий вебхук', 'GitHub: задачи (issues)', 'data-confirm', 'Форум: задачи']) assert(html.includes(x), x);
    assert(!html.includes('value="850000000000000049"'), 'voice channels are not offered');
    let r = await form('/webhooks-inbound', { preset: 'github_pulls', name: 'PR', channelId: FORUM });
    assert(/created=1/.test(r.headers.get('location')), r.headers.get('location'));
    html = await page();
    const m = /value="(https:\/\/panel\.example\/hooks\/in\/[^"]+)"/.exec(html);
    assert(m, 'the address is shown');
    assert(!(await page()).includes(m[1]), 'only once');
    const pr = await db.InboundHook.findOne({ where: { name: 'PR' } });
    assert.strictEqual(JSON.parse(pr.bridge).keyPath, 'pull_request.number');
    r = await form('/webhooks-inbound', { preset: 'custom', name: 'Голос', channelId: '850000000000000049', title: 'x' });
    assert(/error=/.test(r.headers.get('location')));
    r = await form(`/webhooks-inbound/${simple.hook.id}/preview`, { sample: '{"id": 77, "status": "оплачен"}' });
    html = await page();
    assert(html.includes('Заказ 77') && html.includes('оплачен'), 'the preview shows the message');
    const before = sent.length;
    await form(`/webhooks-inbound/${simple.hook.id}/preview`, { sample: '{"id": 78}', send: 'on' });
    assert.strictEqual(sent.length, before + 1, 'a test message sent');
    await form(`/webhooks-inbound/${simple.hook.id}/preview`, { sample: 'не json' });
    assert((await page()).includes('Пример — не JSON.'));
    r = await form(`/webhooks-inbound/${simple.hook.id}`, { name: 'Заказы магазина', channelId: TEXT, title: '№{{id}}', enabled: '' });
    const edited = await db.InboundHook.findByPk(simple.hook.id);
    assert(edited.name === 'Заказы магазина' && edited.enabled === false && JSON.parse(edited.template).title === '№{{id}}');
    const oldHash = edited.tokenHash;
    await form(`/webhooks-inbound/${simple.hook.id}/rotate`, {});
    assert((await db.InboundHook.findByPk(simple.hook.id)).tokenHash !== oldHash);
    assert((await page()).includes('/hooks/in/'));
    await form(`/webhooks-inbound/${gh.hook.id}/delete`, {});
    assert(!(await db.InboundHook.findByPk(gh.hook.id)) && !(await db.InboundThread.count({ where: { hookId: gh.hook.id } })));
    perms = '0';
    assert.strictEqual((await fetch(base + '/webhooks-inbound')).status, 403);
    assert.deepStrictEqual(require('../web/utils/access').scopeFor('POST', '/webhooks-inbound/3/delete'), ['webhooks.manage']);
    assert.strictEqual(require('../web/modules').moduleOfPage('webhooks-inbound').key, 'webhooks');
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
