// API keys and outgoing webhooks (docs/plan/06-SECURITY-REVIEW-API.md): the key is shown once and only its hash is kept;
// a wrong, expired or foreign key; the rights of a key; the limit per minute; guessing keys from one address is stopped; no
// cookie session and no CORS; coins in and out with an idempotency key, the daily limit, the economy journal. Outgoing:
// only https on 443 to a public address (an address of a private network, localhost, a login in the address, another port
// are refused; a name that resolves inside is refused at connect time); the signature; retries; switching off after
// failures in a row; only the event's fields; the panel pages for full access only.
process.env.DATABASE_PATH = './data/test_ext_api.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'e'.repeat(40);
process.env.WEB_BASE_URL = 'https://panel.example';
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const crypto = require('crypto');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000070'; const G2 = '777000000000000071'; const OWNER = '300000000000000701'; const U = '400000000000000701'; const U2 = '400000000000000702';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(20); } return false; }

(async () => {
  const db = require('../db'); await db.init();
  const keys = require('../bot/modules/apiKeys');
  const out = require('../bot/modules/outboundHooks');
  const bus = require('../bot/utils/domainEvents');
  let hasSp = false; require('../bot/modules/supportPack').ownerHasSp = async () => hasSp;

  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  const guild = { id: G, name: 'Клан', memberCount: 321, iconURL: () => 'https://cdn.discordapp.com/icons/x.png' };
  const client = { guilds: { cache: new Map([[G, guild]]) } };
  let perms = '8'; // Administrator
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => { rq.user = { id: OWNER }; rq.guildAccess = { permissions: perms }; n(); } });
  stub('discordApi.js', { getGuild: async (id) => ({ id, name: 'Клан', icon: null, owner_id: OWNER }), getUsers: async () => ({}), getBotGuildIds: async () => new Set([G]), getGuildChannels: async () => [], getGuildRoles: async () => [] });
  stub('botBridge.js', { getClient: () => client, settingsChanged: () => {} });
  require('../web/modules');
  const express = require('express');

  // the API as the panel mounts it
  const api = express(); api.use('/api/v1/ext', require('../web/routes/extApi'));
  const apiServer = api.listen(0); const A = `http://127.0.0.1:${apiServer.address().port}/api/v1/ext`;
  const call = (p, key, opts = {}) => fetch(A + p, { ...opts, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) } });

  const { grantBonusXp, grantVoiceXpBatch } = require('../bot/modules/leveling');
  await grantBonusXp(G, U, 4000);
  await grantBonusXp(G, U2, 1000);
  await grantVoiceXpBatch(G, [U], 1000);
  await grantVoiceXpBatch(G, [U2], 8000);
  await db.MemberProfile.update({ balance: 300, crystals: 2 }, { where: { guildId: G, userId: U } });
  await db.MemberProfile.update({ balance: 0 }, { where: { guildId: G, userId: U2 } });
  await db.MemberProfile.create({ guildId: G2, userId: U, xp: 99999, level: 50, balance: 99999 });

  let full; let read;
  await test('a key: shown once, only its hash kept; the form refuses bad rights, limits and terms; the number of keys', async () => {
    await assert.rejects(keys.create(G, OWNER, { name: 'x', scopes: ['server.read'], dailyLimit: 10, days: 0 }), /от 2 символов/);
    await assert.rejects(keys.create(G, OWNER, { name: 'Сайт', scopes: ['admin'], dailyLimit: 10, days: 0 }), /хотя бы одно/);
    await assert.rejects(keys.create(G, OWNER, { name: 'Сайт', scopes: ['server.read'], dailyLimit: 0, days: 0 }), /Дневной лимит/);
    await assert.rejects(keys.create(G, OWNER, { name: 'Сайт', scopes: ['server.read'], dailyLimit: 10, days: 7 }), /срок/);
    full = await keys.create(G, OWNER, { name: 'Игровой сервер', scopes: ['server.read', 'members.read', 'economy.write'], dailyLimit: 1000, days: 0 }, { createdBy: OWNER });
    read = await keys.create(G, OWNER, { name: 'Сайт', scopes: ['members.read'], dailyLimit: 10, days: 30 });
    assert(/^dk_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/.test(full.key), full.key);
    const row = await db.ApiKey.findByPk(full.row.id, { raw: true });
    // the secret is everything after dk_<12 hex>_ (it may contain '_' itself)
    assert(!JSON.stringify(row).includes(full.key.slice(16)), 'the secret part is not stored');
    assert.strictEqual(row.keyHash, crypto.createHash('sha256').update(full.key).digest('hex'));
    assert(read.row.expiresAt && new Date(read.row.expiresAt) > new Date());
    for (let i = 0; i < 2; i++) await keys.create(G, OWNER, { name: `Ключ ${i}`, scopes: ['server.read'], dailyLimit: 10, days: 0 });
    const form = { name: 'Ещё ключ', scopes: ['server.read'], dailyLimit: 10, days: 0 };
    const parallel = await Promise.allSettled([keys.create(G, OWNER, form), keys.create(G, OWNER, form)]);
    assert.strictEqual(parallel.filter((entry) => entry.status === 'fulfilled').length, 1);
    assert.strictEqual(await db.ApiKey.count({ where: { guildId: G } }), 5);
    await assert.rejects(keys.create(G, OWNER, { name: 'Шестой', scopes: ['server.read'], dailyLimit: 10, days: 0 }), /до 5.*до 20/);
    hasSp = true;
    const sixth = await keys.create(G, OWNER, { name: 'Шестой', scopes: ['server.read'], dailyLimit: 10, days: 0 });
    hasSp = false;
    assert(await keys.revoke(G, sixth.row.id));
    assert(!(await keys.revoke(G2, full.row.id)), 'another server cannot revoke it');
  });

  await test('reading: the server, a member, the leaderboard; only this server; a member without a profile is not created', async () => {
    let r = await call('/server', full.key); let j = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(j));
    assert.deepStrictEqual(j.server, { id: G, name: 'Клан', memberCount: 321, icon: 'https://cdn.discordapp.com/icons/x.png' });
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    assert.strictEqual(r.headers.get('access-control-allow-origin'), null, 'no CORS');
    r = await call(`/members/${U}`, read.key); j = await r.json();
    assert.deepStrictEqual(j.member, { userId: U, found: true, level: 10, xp: 5000, chatLevel: 9, voiceLevel: 4, coins: 300, crystals: 2, rank: 2 });
    r = await call('/members/400000000000000799', read.key); j = await r.json();
    assert(j.member.found === false && !(await db.MemberProfile.findOne({ where: { userId: '400000000000000799' } })));
    r = await call('/members/abc', read.key); assert.strictEqual(r.status, 400);
    r = await call('/leaderboard?track=voice&limit=500', read.key); j = await r.json();
    assert.deepStrictEqual(j.leaderboard, [{ rank: 1, userId: U2, level: 12, xp: 8000 }, { rank: 2, userId: U, level: 4, xp: 1000 }]);
    r = await call('/server', read.key); assert.strictEqual(r.status, 403, 'no server.read');
    assert.strictEqual((await r.json()).error.code, 'scope');
    r = await call('/nope', read.key); assert.strictEqual(r.status, 404);
  });

  await test('successful requests update key usage in one batch per key', async () => {
    await keys.flushUsage();
    const before = (await db.ApiKey.findByPk(full.row.id)).uses;
    const now = new Date();
    await Promise.all([0, 1, 2].map(() => keys.authenticate(`Bearer ${full.key}`, 'test-batch', now)));
    assert.strictEqual((await db.ApiKey.findByPk(full.row.id)).uses, before, 'request path does not write usage');
    await keys.flushUsage();
    const row = await db.ApiKey.findByPk(full.row.id);
    assert.strictEqual(row.uses, before + 3);
    assert.strictEqual(+row.lastUsedAt, +now);
  });

  await test('keys: none, wrong, forged prefix, cookie only, expired → 401; guessing from one address is stopped', async () => {
    keys._reset();
    await db.ApiKey.destroy({ where: { name: ['Ключ 0', 'Ключ 1', 'Ключ 2'] } });
    assert.strictEqual((await call('/server', null)).status, 401);
    assert.strictEqual((await call('/server', null, { headers: { cookie: 'connect.sid=s%3Aanything' } })).status, 401, 'a session cookie means nothing');
    const forged = full.key.slice(0, -4) + 'AAAA';
    assert.strictEqual((await call('/server', forged)).status, 401);
    const exp = await keys.create(G, OWNER, { name: 'Старый', scopes: ['server.read'], dailyLimit: 10, days: 30 });
    await db.ApiKey.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: exp.row.id } });
    const r = await call('/server', exp.key);
    assert(r.status === 401 && (await r.json()).error.code === 'expired');
    await keys.revoke(G, exp.row.id);
    for (let i = 0; i < 20; i++) await call('/server', `dk_${'0'.repeat(12)}_${'A'.repeat(43)}`);
    const blocked = await call('/server', full.key);
    assert.strictEqual(blocked.status, 429, 'the address is closed even for a right key');
    assert.strictEqual((await blocked.json()).error.code, 'blocked');
    keys._reset();
    assert.strictEqual((await call('/server', full.key)).status, 200);
  });

  await test('the limit of requests per key per minute, with Retry-After', async () => {
    keys._reset();
    let last;
    for (let i = 0; i <= keys.PER_MINUTE; i++) last = await call('/server', full.key);
    assert.strictEqual(last.status, 429);
    assert(Number(last.headers.get('retry-after')) > 0);
    keys._reset();
  });

  await test('coins: in and out, too little, a repeat by the idempotency key, the daily limit, the journal, the right', async () => {
    const coins = (key, user, body) => call(`/members/${user}/coins`, key, { method: 'POST', body: JSON.stringify(body) });
    let r = await coins(full.key, U, { amount: 200, reason: 'Победа в матче', idempotencyKey: 'match-0001' }); let j = await r.json();
    assert.strictEqual(r.status, 200, JSON.stringify(j));
    assert.deepStrictEqual(j.result, { userId: U, amount: 200, balance: 500 });
    r = await coins(full.key, U, { amount: 200, reason: 'Победа в матче', idempotencyKey: 'match-0001' }); j = await r.json();
    assert(j.result.repeated && j.result.balance === 500, 'a repeat changes nothing');
    for (const [user, amount] of [[U2, 200], [U, -200]]) {
      assert.strictEqual((await coins(full.key, user, { amount, idempotencyKey: 'match-0001' })).status, 409);
    }
    const create = db.ApiKeyOp.create;
    try {
      db.ApiKeyOp.create = async () => { throw new Error('test failure after ledger write'); };
      for (const amount of [50, -50]) {
        assert.strictEqual((await coins(full.key, U, { amount, idempotencyKey: 'rollback-01' })).status, 500);
        assert.strictEqual(Number((await db.MemberProfile.findOne({ where: { guildId: G, userId: U } })).balance), 500);
      }
    } finally { db.ApiKeyOp.create = create; }
    assert.strictEqual(Number((await db.MemberProfile.findOne({ where: { guildId: G, userId: U } })).balance), 500);
    r = await coins(full.key, U2, { amount: -50, idempotencyKey: 'buy-0000001' });
    assert.strictEqual(r.status, 409, 'too little');
    r = await coins(full.key, U, { amount: -100, reason: 'Покупка', idempotencyKey: 'buy-0000002' }); j = await r.json();
    assert.strictEqual(j.result.balance, 400);
    for (const bad of [{ amount: 0, idempotencyKey: 'x-00000001' }, { amount: 1.5, idempotencyKey: 'x-00000002' }, { amount: 2_000_000, idempotencyKey: 'x-00000003' }, { amount: 5 }, { amount: 5, idempotencyKey: 'короткий' }]) {
      assert.strictEqual((await coins(full.key, U, bad)).status, 400, JSON.stringify(bad));
    }
    r = await coins(full.key, U, { amount: 701, idempotencyKey: 'big-0000001' });
    assert.strictEqual(r.status, 429, 'over the daily limit: 300 used of 1000');
    assert.strictEqual((await r.json()).error.code, 'daily');
    assert.strictEqual(await keys.movedToday(full.row), 300);
    const tx = await db.EconomyTx.findAll({ where: { guildId: G, kind: 'api' }, order: [['id', 'ASC']], raw: true });
    assert.deepStrictEqual(tx.map((x) => [x.userId, Number(x.amount), x.otherId, x.note]), [[U, 200, `api:${full.row.id}`, 'Игровой сервер: Победа в матче'], [U, -100, `api:${full.row.id}`, 'Игровой сервер: Покупка']]);
    assert.strictEqual(require('../bot/modules/econ/ledger').kindLabel('api'), 'Внешний API');
    assert.strictEqual((await coins(read.key, U, { amount: 5, idempotencyKey: 'nope-0000001' })).status, 403, 'members.read cannot move coins');
    assert.strictEqual(Number((await db.MemberProfile.findOne({ where: { guildId: G2, userId: U } })).balance), 99999, 'another server untouched');
    r = await call(`/members/${U}/coins`, full.key, { method: 'POST', body: '{"amount": 1, ' });
    assert.strictEqual(r.status, 400);
    r = await call(`/members/${U}/coins`, full.key, { method: 'POST', body: JSON.stringify({ amount: 1, idempotencyKey: 'big-body-01', reason: 'x'.repeat(9000) }) });
    assert.strictEqual(r.status, 413);
    await db.ApiKeyOp.update({ createdAt: new Date(Date.now() - 8 * 86400000) }, { where: { opKey: 'match-0001' } });
    assert.strictEqual(await keys.sweep(), 1);
  });

  await test('the API stands before the session and the CSRF guard of the panel; the raw form parser skips it', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.js'), 'utf8');
    const at = src.indexOf("app.use('/api/v1/ext'");
    assert(at > 0 && at < src.indexOf('app.use(csrfGuard)') && at < src.indexOf('app.use(passport.session())'));
    assert(/req\.path\.startsWith\('\/api\/v1\/ext\/'\) \? next\(\) : formBody/.test(src));
  });

  // ---------------------------------------------------------------- outgoing
  await test('outgoing: only https on 443 to a public address; the events from the list; the number of hooks', async () => {
    const bad = ['http://example.com/h', 'https://localhost/h', 'https://127.0.0.1/h', 'https://10.1.2.3/h', 'https://169.254.169.254/latest', 'https://[::1]/h', 'https://[::ffff:127.0.0.1]/h',
      'https://user:pass@example.com/h', 'https://example.com:8443/h', 'https://intranet/h', 'https://db.internal/h', 'https://printer.local/h', 'ftp://example.com/', 'не адрес'];
    for (const u of bad) assert.throws(() => out.checkUrl(u), out.HookError, u);
    assert.strictEqual(out.checkUrl('https://example.com:443/hook?t=1').href, 'https://example.com/hook?t=1');
    assert.strictEqual(out.checkUrl('https://93.184.216.34/h').hostname, '93.184.216.34');
    assert.throws(() => out.cleanEvents(['nope']), /хотя бы одно/);
    await assert.rejects(out.create(G, OWNER, { name: 'Сайт', url: 'https://10.0.0.1/h', events: ['ticket.closed'] }), /внутренний/);
  });

  await test('outgoing: a name that resolves to an inside address is refused when connecting (DNS rebinding too)', async () => {
    const { safeLookup } = require('../bot/utils/safeImage');
    const answers = [[{ address: '93.184.216.34', family: 4 }], [{ address: '127.0.0.1', family: 4 }], [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }]];
    let i = 0;
    const lookup = safeLookup((h, o, cb) => cb(null, answers[i++]));
    const ask = () => new Promise((res) => lookup('hook.example', {}, (err, addr) => res(err ? err.code : addr)));
    assert.strictEqual(await ask(), '93.184.216.34');
    assert.strictEqual(await ask(), 'EBLOCKED', 'the second answer points inside');
    assert.strictEqual(await ask(), 'EBLOCKED', 'one of the addresses inside');
    const src = fs.readFileSync(path.join(__dirname, '..', 'bot', 'modules', 'outboundHooks.js'), 'utf8');
    for (const x of ['maxRedirects: 0', 'proxy: false', 'httpsAgent: agent', 'lookup: safeLookup()', 'maxContentLength: MAX_ANSWER']) assert(src.includes(x), x);
  });

  let hook; let secret; const calls = [];
  let answer = 200;
  out._setTransport(async (url, body, headers) => { calls.push({ url, body, headers }); if (answer === 'throw') throw Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }); return { status: answer }; });
  out._tune({ retry: [5, 5] });
  out.start();

  await test('outgoing: an event goes signed, with only its own fields; other events and servers do not; ping', async () => {
    ({ row: hook, secret } = await out.create(G, OWNER, { name: 'Сайт клана', url: 'https://hooks.example/dark?token=abc', events: ['ticket.closed', 'modcase.created'] }, { createdBy: OWNER }));
    const row = await db.OutboundHook.findByPk(hook.id, { raw: true });
    assert(!row.url.includes('token=abc') && !row.secret.includes(secret) && row.host === 'hooks.example', 'the address and the secret are kept encrypted');
    bus.emit('ticket.closed', { guildId: G, ticketId: 5, number: 12, userId: U, closedBy: OWNER, reason: 'решено', secretThing: 'не должно уйти' });
    bus.emit('raid.triggered', { guildId: G, reason: 'x', action: 'y' });
    bus.emit('ticket.closed', { guildId: G2, ticketId: 1, number: 1 });
    await bus.drain();
    assert(await until(() => calls.length >= 1));
    await wait(50);
    assert.strictEqual(calls.length, 1, 'only the subscribed event of this server');
    const c = calls[0];
    assert.strictEqual(c.url, 'https://hooks.example/dark?token=abc');
    const p = JSON.parse(c.body);
    assert.deepStrictEqual(Object.keys(p).sort(), ['at', 'data', 'event', 'guildId', 'id']);
    assert.deepStrictEqual(p.data, { ticketId: 5, number: 12, userId: U, closedBy: OWNER, reason: 'решено' });
    assert(c.headers['x-dark-delivery'] === p.id && c.headers['x-dark-event'] === 'ticket.closed');
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(c.headers['x-dark-signature']);
    assert.strictEqual(v1, crypto.createHmac('sha256', secret).update(`${t}.${c.body}`).digest('hex'), 'the receiver can check the signature');
    assert(await until(async () => (await db.OutboundHook.findByPk(hook.id)).sent === 1));
    const pg = await out.ping(G, hook.id);
    assert(pg.ok && JSON.parse(calls.at(-1).body).event === 'ping');
  });

  await test('outgoing: a failure is retried twice; 10 failed deliveries in a row switch the hook off; switching on resets', async () => {
    calls.length = 0; answer = 500;
    bus.emit('modcase.created', { guildId: G, caseNumber: 1, action: 'warn', userId: U, moderatorId: OWNER });
    await bus.drain();
    assert(await until(() => calls.length === 3), `3 attempts, got ${calls.length}`);
    assert(new Set(calls.map((c) => c.headers['x-dark-delivery'])).size === 1, 'the same delivery id on a retry');
    assert(await until(async () => (await db.OutboundHook.findByPk(hook.id)).failures === 1));
    answer = 'throw';
    for (let i = 0; i < 9; i++) bus.emit('modcase.created', { guildId: G, caseNumber: i + 2, action: 'warn', userId: U });
    await bus.drain();
    assert(await until(async () => !(await db.OutboundHook.findByPk(hook.id)).enabled, 5000), 'switched off');
    const off = await db.OutboundHook.findByPk(hook.id);
    assert(/10 неудачных доставок подряд/.test(off.disabledReason) && /внутреннюю сеть/.test(off.disabledReason), off.disabledReason);
    calls.length = 0;
    bus.emit('modcase.created', { guildId: G, caseNumber: 99, action: 'warn', userId: U });
    await bus.drain(); await wait(60);
    assert.strictEqual(calls.length, 0, 'a switched-off hook gets nothing');
    answer = 200;
    await out.setEnabled(G, hook.id, true);
    const on = await db.OutboundHook.findByPk(hook.id);
    assert(on.enabled && on.failures === 0 && !on.disabledReason);
    assert(out.logOf(on).length <= out.LOG_KEEP && out.logOf(on).some((x) => x.error === 'адрес ведёт во внутреннюю сеть'));
  });

  await test('outgoing: an overflow is counted on the affected webhook', async () => {
    const before = (await db.OutboundHook.findByPk(hook.id)).queueDrops;
    out._tune({ maxQueue: 0 });
    try {
      assert.strictEqual(await out.dispatch('ticket.closed', { guildId: G, ticketId: 99 }), 0);
      assert.strictEqual((await db.OutboundHook.findByPk(hook.id)).queueDrops, before + 1);
    } finally { out._tune({ maxQueue: null }); }
  });

  await test('outgoing: a delivery waiting for its retry survives a restart; finished ones leave the table; older than a day are dropped', async () => {
    await until(async () => (await db.OutboundDelivery.count()) === 0);
    assert.strictEqual(await db.OutboundDelivery.count(), 0, 'delivered and finally failed deliveries are not kept');
    calls.length = 0; answer = 503;
    out._tune({ retry: [600000, 600000] }); // the retry would come in 10 minutes — the bot «restarts» before that
    bus.emit('ticket.closed', { guildId: G, ticketId: 7, number: 13, userId: U, closedBy: OWNER });
    await bus.drain();
    assert(await until(async () => calls.length === 1 && (await db.OutboundDelivery.findOne())?.tries === 1));
    const kept = await db.OutboundDelivery.findOne({ raw: true });
    assert(!kept.body.includes('hooks.example') && JSON.parse(kept.body).data.ticketId === 7, 'only the body, not the address');
    out._reset(); // the memory of the process is gone
    await db.OutboundDelivery.create({ hookId: hook.id, event: 'ticket.closed', delivery: 'old-one', body: '{}', tries: 1, dueAt: new Date(), createdAt: new Date(Date.now() - 2 * out.KEEP_MS) });
    answer = 200;
    assert.strictEqual(await out.resume(Date.now() + 700000), 1, 'the waiting one is queued again, the old one dropped');
    assert(await until(() => calls.length === 2));
    assert.strictEqual(calls[1].headers['x-dark-delivery'], calls[0].headers['x-dark-delivery'], 'the same delivery id after the restart');
    assert(await until(async () => (await db.OutboundDelivery.count()) === 0));
    // switched off while a delivery waits: it is dropped, not sent
    calls.length = 0;
    await db.OutboundDelivery.create({ hookId: hook.id, event: 'ticket.closed', delivery: 'while-off', body: '{}', tries: 1, dueAt: new Date() });
    await out.setEnabled(G, hook.id, false);
    assert.strictEqual(await out.resume(), 1);
    assert(await until(async () => (await db.OutboundDelivery.count()) === 0));
    assert.strictEqual(calls.length, 0, 'a switched-off hook gets nothing, even what waited');
    await out.setEnabled(G, hook.id, true);
    out._tune({ retry: [5, 5] });
    await db.OutboundDelivery.create({ hookId: hook.id, event: 'x', delivery: 'gone', body: '{}', dueAt: new Date() });
    const tmp = await out.create(G, OWNER, { name: 'Временный', url: 'https://t.example/h', events: ['ticket.opened'] });
    await db.OutboundDelivery.create({ hookId: tmp.row.id, event: 'x', delivery: 'tmp', body: '{}', dueAt: new Date() });
    await out.remove(G, tmp.row.id);
    assert.strictEqual(await db.OutboundDelivery.count({ where: { hookId: tmp.row.id } }), 0, 'a deleted hook takes its deliveries');
    await db.OutboundDelivery.destroy({ where: {} });
  });

  await test('outgoing: the number of hooks; a new secret; delete', async () => {
    await out.create(G, OWNER, { name: 'Второй', url: 'https://b.example/h', events: ['ticket.opened'] });
    await out.create(G, OWNER, { name: 'Третий', url: 'https://c.example/h', events: ['ticket.opened'] });
    await assert.rejects(out.create(G, OWNER, { name: 'Четвёртый', url: 'https://d.example/h', events: ['ticket.opened'] }), /до 3.*до 10/);
    const r = await out.rotate(G, hook.id);
    assert(r.secret !== secret);
    assert(!(await out.rotate(G2, hook.id)), 'not from another server');
  });

  // ---------------------------------------------------------------- the panel
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  const session = {};
  app.use((rq, s, n) => { rq.session = session; s.locals.t = (x) => x; s.locals.fmtDate = (d) => new Date(d).toISOString().slice(0, 16); n(); });
  app.use('/dashboard', require('../web/routes/dashboard/extAccess')); app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const form = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
  const page = async (p) => { const r = await fetch(base + p); const h = await r.text(); assert.strictEqual(r.status, 200, h.slice(0, 800)); return h; };

  await test('panel: API keys — the key shown once, edit, revoke; outgoing — the secret once, check, off/on, delete', async () => {
    let html = await page('/api-keys');
    for (const x of ['Игровой сервер', 'dk_' + full.row.prefix, 'монет сегодня: 300 из 1', 'Новый ключ', '/api/v1/ext/leaderboard', 'data-confirm']) assert(html.includes(x), x);
    assert(!html.includes(full.key), 'a key is never shown again');
    const body = new URLSearchParams({ name: 'Бот турниров', dailyLimit: '500', days: '90' }); body.append('scopes', 'members.read'); body.append('scopes', 'economy.write');
    let r = await fetch(base + '/api-keys', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    assert(/keycreated=1/.test(r.headers.get('location')), r.headers.get('location'));
    html = await page('/api-keys');
    const m = /value="(dk_[0-9a-f]{12}_[A-Za-z0-9_-]{43})"/.exec(html);
    assert(m, 'the new key is shown');
    assert(!(await page('/api-keys')).includes(m[1]), 'only once');
    keys._reset();
    assert.strictEqual((await call(`/members/${U}`, m[1])).status, 200, 'the key from the page works');
    const k = await db.ApiKey.findOne({ where: { name: 'Бот турниров' } });
    r = await form(`/api-keys/${k.id}`, { name: 'Бот турниров', scopes: 'server.read', dailyLimit: '20' });
    assert.deepStrictEqual(keys.scopesOf(await k.reload()), ['server.read']);
    await form(`/api-keys/${k.id}/delete`, {});
    assert(!(await db.ApiKey.findByPk(k.id)));
    assert.strictEqual((await call(`/server`, m[1])).status, 401, 'a revoked key stops at once');

    await db.OutboundHook.destroy({ where: { name: ['Второй', 'Третий'] } }); out.forget(G);
    html = await page('/webhooks-outbound');
    for (const x of ['Сайт клана', 'hooks.example', 'Как проверить подпись', 'x-dark-signature', 'Новый исходящий вебхук', 'Обращение закрыто', 'Пропущено при переполнении очереди: 1']) assert(html.includes(x), x);
    assert(!html.includes('token=abc'), 'the full address is not shown');
    const ob = new URLSearchParams({ name: 'Игровой сервер', url: 'https://game.example/in' }); ob.append('events', 'tournament.finished');
    r = await fetch(base + '/webhooks-outbound', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: ob.toString() });
    assert(/created=1/.test(r.headers.get('location')), r.headers.get('location'));
    html = await page('/webhooks-outbound');
    assert(html.includes('Секрет подписи') && /value="[A-Za-z0-9_-]{43}"/.test(html));
    r = await form('/webhooks-outbound', { name: 'Внутри', url: 'https://192.168.1.10/x', events: 'ticket.opened' });
    assert(/error=/.test(r.headers.get('location')));
    const g = await db.OutboundHook.findOne({ where: { name: 'Игровой сервер' } });
    await form(`/webhooks-outbound/${g.id}/ping`, {});
    assert((await page('/webhooks-outbound')).includes('адрес ответил 200'));
    await form(`/webhooks-outbound/${g.id}/off`, {});
    assert.strictEqual((await g.reload()).enabled, false);
    await form(`/webhooks-outbound/${g.id}/delete`, {});
    assert(!(await db.OutboundHook.findByPk(g.id)));
  });

  await test('panel: only full access — «Вебхуки» or a scope of the panel are not enough', async () => {
    perms = String(1 << 29); // Manage Webhooks
    assert.strictEqual((await fetch(base + '/api-keys')).status, 403);
    assert.strictEqual((await fetch(base + '/webhooks-outbound')).status, 403);
    assert.strictEqual((await form('/api-keys', { name: 'Взлом', scopes: 'economy.write', dailyLimit: '10000000', days: '0' })).status, 403);
    perms = '8';
    const access = require('../web/utils/access');
    const delegated = { full: false, scopes: new Set(['access.manage']) };
    for (const [method, page] of [['POST', '/api-keys/3/delete'], ['GET', '/webhooks-outbound']]) {
      const need = access.scopeFor(method, page);
      assert.deepStrictEqual(need, [], 'requires full access');
      assert(!access.allows(delegated, need), 'a delegated access manager is denied');
    }
    assert.strictEqual(require('../web/modules').moduleOfPage('api-keys').key, 'webhooks');
  });

  server.close(); apiServer.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
