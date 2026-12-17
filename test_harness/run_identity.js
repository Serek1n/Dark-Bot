// Linked outside accounts (bot/modules/identity.js) and forum replies back to GitHub (bot/modules/inboundHooks.js):
// the state is this session's, of this provider, fresh and used once; GitHub and Twitch trade the code for a token that is
// read once, revoked and never stored; Steam OpenID is checked here (mode, provider, return address, signed fields, the id)
// and then by Steam itself (is_valid:true); one outside account per Discord user; the roles for linked accounts are only
// safe ones, given on linking and on joining, taken on unlinking; a server's API key finds a member only with their consent
// and only on its server; a member's reply in a forum post of an issue goes to GitHub without pings and with a hidden mark,
// and GitHub's echo of that comment is not posted back; /me routes; the data is exported and erased.
process.env.DATABASE_PATH = './data/test_identity.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'i'.repeat(40);
process.env.WEB_BASE_URL = 'https://panel.example';
delete process.env.GITHUB_OAUTH_CLIENT_ID; delete process.env.GITHUB_OAUTH_SECRET; delete process.env.TWITCH_CLIENT_ID; delete process.env.TWITCH_CLIENT_SECRET;
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000090'; const G2 = '777000000000000091'; const OWNER = '300000000000000901';
const U = '400000000000000901'; const U2 = '400000000000000902'; const STRANGER = '400000000000000903';
const ROLE = '880000000000000901'; const BAD = '880000000000000902'; const STEAM_ROLE = '880000000000000903'; const FORUM = '850000000000000091';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const id = require('../bot/modules/identity');
  const ih = require('../bot/modules/inboundHooks');
  const keys = require('../bot/modules/apiKeys');
  const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
  require('../bot/modules/supportPack').ownerHasSp = async () => false;

  // a fake Discord: two servers; U is on G, U2 on both
  const role = (rid, perms = 0n, extra = {}) => ({ id: rid, permissions: { bitfield: perms }, managed: false, editable: true, ...extra });
  const mkMember = (uid) => { const set = new Set(); return { id: uid, user: { id: uid, bot: false }, roles: { cache: { has: (r) => set.has(r) }, add: async (r) => { set.add(r); }, remove: async (r) => { set.delete(r); } }, _set: set }; };
  const people = { [G]: new Map([[U, mkMember(U)], [U2, mkMember(U2)]]), [G2]: new Map([[U2, mkMember(U2)]]) };
  const mkGuild = (gid) => ({ id: gid, name: 'Клан', memberCount: 10, iconURL: () => null, ownerId: OWNER,
    roles: { cache: new Map([[ROLE, role(ROLE, 0n, { position: 3 })], [BAD, role(BAD, P.Administrator, { position: 2 })], [STEAM_ROLE, role(STEAM_ROLE, 0n, { position: 1 })]]) },
    members: { me: { roles: { highest: { position: 50 } }, permissions: { has: () => true } }, fetch: async (uid) => { const m = people[gid].get(String(uid)); if (!m) throw new Error('Unknown Member'); m.guild = guildMap.get(gid); return m; } } });
  const guildMap = new Map([[G, mkGuild(G)], [G2, mkGuild(G2)]]);
  const client = { guilds: { cache: guildMap } };

  // the outside services
  const calls = [];
  let steamValid = true;
  id._setHttp(async (req) => {
    calls.push(req);
    if (req.url === 'https://github.com/login/oauth/access_token') return req.form.code === 'good' ? { status: 200, data: { access_token: 'gho_secret_token_1' } } : { status: 200, data: { error: 'bad_verification_code' } };
    if (req.url === 'https://api.github.com/user') return { status: 200, data: { id: 583231, login: 'octocat' } };
    if (req.url.startsWith('https://api.github.com/applications/')) return { status: 204, data: '' };
    if (req.url === 'https://id.twitch.tv/oauth2/token') return { status: 200, data: { access_token: 'twitch_secret_token' } };
    if (req.url === 'https://api.twitch.tv/helix/users') return { status: 200, data: { data: [{ id: '141981764', login: 'twitchdev' }] } };
    if (req.url === 'https://id.twitch.tv/oauth2/revoke') return { status: 200, data: '' };
    if (req.url === id.STEAM_OP) return { status: 200, data: `ns:http://specs.openid.net/auth/2.0\nis_valid:${steamValid}\n` };
    throw new Error(`unexpected request ${req.url}`);
  });
  const stateOf = (url) => new URL(url).searchParams.get('state');

  await test('providers: Steam needs no keys, GitHub and Twitch only with their keys; the start address carries a fresh state', async () => {
    assert(id.configured('steam'));
    assert(!id.configured('github') && !id.configured('twitch'));
    assert.throws(() => id.startUrl('github', {}), /не подключён/);
    process.env.GITHUB_OAUTH_CLIENT_ID = 'gh-client'; process.env.GITHUB_OAUTH_SECRET = 'gh-secret';
    process.env.TWITCH_CLIENT_ID = 'tw-client'; process.env.TWITCH_CLIENT_SECRET = 'tw-secret';
    assert(id.configured('github') && id.configured('twitch'));
    assert(!id.configured('discord'));
    const s = {};
    const url = new URL(id.startUrl('github', s));
    assert.strictEqual(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
    assert.strictEqual(url.searchParams.get('scope'), '', 'no scopes: only the public profile');
    assert.strictEqual(url.searchParams.get('redirect_uri'), 'https://panel.example/me/links/github/callback');
    assert.strictEqual(url.searchParams.get('state'), s.linkState.s);
    assert(!url.toString().includes('gh-secret'), 'the secret never goes to the browser');
  });

  await test('the state: wrong, of another provider, too old or reused — refused; nothing is linked', async () => {
    const s = {}; const st = stateOf(id.startUrl('github', s));
    await assert.rejects(id.finish('github', s, { code: 'good', state: 'x' + st.slice(1) }, U), /устарела/);
    assert(!s.linkState, 'a failed try uses the state up');
    const s2 = {}; const st2 = stateOf(id.startUrl('twitch', s2));
    await assert.rejects(id.finish('github', s2, { code: 'good', state: st2 }, U), /устарела/);
    const s3 = {}; const st3 = stateOf(id.startUrl('github', s3)); s3.linkState.at -= id.STATE_MS + 1000;
    await assert.rejects(id.finish('github', s3, { code: 'good', state: st3 }, U), /устарела/);
    await assert.rejects(id.finish('github', {}, { code: 'good', state: st3 }, U), /устарела/, 'another browser (no state in the session)');
    assert.strictEqual(await db.LinkedAccount.count(), 0);
    assert(!calls.length, 'no outside request without a good state');
  });

  await test('GitHub: the code is traded, the profile read once, the token revoked and not stored; a bad code is refused', async () => {
    const s = {}; const st = stateOf(id.startUrl('github', s));
    await assert.rejects(id.finish('github', s, { code: 'bad1', state: st }, U), /не подтвердил/);
    const s2 = {}; const st2 = stateOf(id.startUrl('github', s2));
    const row = await id.finish('github', s2, { code: 'good', state: st2 }, U, client);
    assert.strictEqual(row.externalId, '583231'); assert.strictEqual(row.login, 'octocat'); assert.strictEqual(row.shareWithServers, false, 'hidden by default');
    const exch = calls.find((c) => c.url === 'https://github.com/login/oauth/access_token' && c.form.code === 'good');
    assert.strictEqual(exch.form.redirect_uri, 'https://panel.example/me/links/github/callback');
    await new Promise((r) => setImmediate(r));
    assert(calls.some((c) => c.method === 'DELETE' && c.url === 'https://api.github.com/applications/gh-client/grant' && c.json.access_token === 'gho_secret_token_1'), 'the token is revoked');
    const dump = JSON.stringify(await db.LinkedAccount.findAll({ raw: true }));
    assert(!dump.includes('gho_secret_token_1'), 'no token in the database');
    await assert.rejects(id.finish('github', s2, { code: 'good', state: st2 }, U), /устарела/, 'the state is used once');
  });

  await test('one outside account per Discord user; linking another account of the same kind replaces the old one', async () => {
    await assert.rejects(id.link(U2, 'github', { externalId: '583231', login: 'octocat' }), /уже привязан к другому аккаунту Discord/);
    const race = await Promise.allSettled([id.link(STRANGER, 'twitch', { externalId: '5550001' }), id.link(U2, 'twitch', { externalId: '5550001' })]);
    assert.strictEqual(race.filter((r) => r.status === 'fulfilled').length, 1, 'only one of two links at the same moment');
    assert(race.filter((r) => r.status === 'rejected').every((r) => r.reason instanceof id.LinkError), 'the other gets a clear answer');
    await db.LinkedAccount.destroy({ where: { externalId: '5550001' } });
    await id.link(U, 'github', { externalId: '999', login: 'other' });
    assert.strictEqual(await db.LinkedAccount.count({ where: { userId: U, provider: 'github' } }), 1);
    await id.link(U, 'github', { externalId: '583231', login: 'octocat' });
    await id.link(U2, 'github', { externalId: '999', login: 'other' });
    assert.strictEqual((await db.LinkedAccount.findOne({ where: { userId: U2 } })).externalId, '999');
  });

  await test('Twitch: the code is traded with the app id, the user read with Client-Id, the token revoked', async () => {
    const s = {}; const st = stateOf(id.startUrl('twitch', s));
    const row = await id.finish('twitch', s, { code: 'abcd1234', state: st }, U);
    assert.strictEqual(row.externalId, '141981764'); assert.strictEqual(row.login, 'twitchdev');
    const users = calls.find((c) => c.url === 'https://api.twitch.tv/helix/users');
    assert.strictEqual(users.headers['Client-Id'], 'tw-client');
    await new Promise((r) => setImmediate(r));
    assert(calls.some((c) => c.url === 'https://id.twitch.tv/oauth2/revoke' && c.form.token === 'twitch_secret_token'));
    const s2 = {}; const st2 = stateOf(id.startUrl('twitch', s2));
    await assert.rejects(id.finish('twitch', s2, { error: 'access_denied', state: st2 }, U), /отменена/);
  });

  await test('Steam OpenID: checked here and by Steam; a changed return address, id, provider, unsigned fields or is_valid:false refused', async () => {
    const steamAnswer = (st, over = {}) => ({
      state: st, 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'id_res', 'openid.op_endpoint': id.STEAM_OP,
      'openid.claimed_id': 'https://steamcommunity.com/openid/id/76561197960435530', 'openid.identity': 'https://steamcommunity.com/openid/id/76561197960435530',
      'openid.return_to': `https://panel.example/me/links/steam/callback?state=${st}`, 'openid.response_nonce': '2026-12-17T10:00:00Zabc',
      'openid.assoc_handle': '1234567890', 'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle', 'openid.sig': 'c2lnbmF0dXJl', ...over
    });
    const start = (s) => { const u = new URL(id.startUrl('steam', s)); assert.strictEqual(u.origin + u.pathname, id.STEAM_OP); return new URL(u.searchParams.get('openid.return_to')).searchParams.get('state'); };
    const bad = async (over, re) => { const s = {}; const st = start(s); await assert.rejects(id.finish('steam', s, steamAnswer(st, over), U2), re); };
    await bad({ 'openid.return_to': 'https://evil.example/me/links/steam/callback?state=1' }, /не по тому адресу/);
    await bad({ 'openid.op_endpoint': 'https://evil.example/openid/login' }, /не подтвердил/);
    await bad({ 'openid.claimed_id': 'https://evil.example/openid/id/76561197960435530' }, /номер/);
    await bad({ 'openid.identity': 'https://steamcommunity.com/openid/id/76561197960435531' }, /номер/);
    await bad({ 'openid.signed': 'signed,op_endpoint,identity' }, /не подписан/);
    steamValid = false; await bad({}, /подпись/); steamValid = true;
    const s = {}; const st = start(s);
    const row = await id.finish('steam', s, steamAnswer(st, { 'openid.extra': 'x', other: 'y' }), U2);
    assert.strictEqual(row.externalId, '76561197960435530');
    const check = calls.filter((c) => c.url === id.STEAM_OP).pop();
    assert.strictEqual(check.form['openid.mode'], 'check_authentication');
    assert(!('state' in check.form) && !('other' in check.form), 'only the openid fields go back to Steam');
  });

  await test('roles for linked accounts: a dangerous role is refused; linking gives, unlinking takes, joining gives', async () => {
    const check = (rid) => (rid === BAD ? 'даёт управление сервером' : null);
    let errors = await id.setRoles(G, { github: BAD, steam: STEAM_ROLE }, check);
    assert.strictEqual(errors.length, 1); assert(/GitHub/.test(errors[0]));
    errors = await id.setRoles(G, { github: ROLE, steam: STEAM_ROLE }, check);
    assert.deepStrictEqual(errors, []);
    assert.deepStrictEqual((await id.rolesOf(G)).map((r) => r.provider).sort(), ['github', 'steam']);
    // a role that got admin rights later is not given by itself, even when it was saved before
    await db.LinkRole.create({ guildId: G2, provider: 'github', roleId: BAD });
    const n = await id.syncUser(client, U2, 'github', true);
    assert.strictEqual(n, 1, 'only on G (U2 is on G2 too, but there the role is dangerous)');
    assert(people[G].get(U2)._set.has(ROLE) && !people[G2].get(U2)._set.has(BAD));
    await id.unlink(U2, 'github', client);
    assert(!people[G].get(U2)._set.has(ROLE), 'unlinking takes the role');
    assert.strictEqual(await db.LinkedAccount.count({ where: { userId: U2, provider: 'github' } }), 0);
    // joining with a Steam account linked earlier
    people[G].set(STRANGER, mkMember(STRANGER));
    await id.link(STRANGER, 'steam', { externalId: '76561197960435599', login: null });
    const m = await guildMap.get(G).members.fetch(STRANGER); m._set.clear();
    assert.strictEqual(await id.onMemberAdd(m), 1);
    assert(m._set.has(STEAM_ROLE) && !m._set.has(ROLE));
    // the panel keeps a role that was not changed, clears one that was emptied
    await id.setRoles(G, { github: ROLE, steam: '' }, () => 'не должна проверяться');
    assert.deepStrictEqual((await id.rolesOf(G)).map((r) => r.provider), ['github']);
  });

  await test('API: a member by a linked account — only with «show to servers», only a member of the key\'s server', async () => {
    const key = await keys.create(G, OWNER, { name: 'Сайт', scopes: ['members.read'], dailyLimit: 100, days: 0 });
    const express = require('express');
    const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
    stub('botBridge.js', { getClient: () => client, settingsChanged: () => {} });
    const app = express(); app.use('/api/v1/ext', require('../web/routes/extApi'));
    const srv = app.listen(0); const A = `http://127.0.0.1:${srv.address().port}/api/v1/ext`;
    const get = (p) => fetch(A + p, { headers: { authorization: `Bearer ${key.key}` } });
    try {
      let r = await get('/links/github/583231');
      assert.strictEqual(r.status, 404, 'hidden by default');
      await id.setShare(U, 'github', true);
      r = await get('/links/github/583231');
      assert.strictEqual(r.status, 200);
      const body = await r.json();
      assert.strictEqual(body.member.userId, U);
      assert.deepStrictEqual(body.member.links, [{ provider: 'github', id: '583231', login: 'octocat' }], 'only the shared links');
      await id.setShare(U2, 'steam', true);
      people[G].delete(U2);
      assert.strictEqual((await get('/links/steam/76561197960435530')).status, 404, 'not a member of this server');
      assert.strictEqual((await get('/links/discord/1')).status, 400);
      const k2 = await keys.create(G, OWNER, { name: 'Только сервер', scopes: ['server.read'], dailyLimit: 100, days: 0 });
      assert.strictEqual((await fetch(A + '/links/github/583231', { headers: { authorization: `Bearer ${k2.key}` } })).status, 403);
    } finally { srv.close(); people[G].set(U2, mkMember(U2)); }
  });

  await test('/me: start goes to the provider with the state; a callback with a bad state comes back with an error', async () => {
    const express = require('express');
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    const sess = {};
    app.use((req, res, next) => { req.session = sess; req.user = { id: U2 }; req.isAuthenticated = () => true; next(); });
    app.use('/me', require('../web/routes/me'));
    const srv = app.listen(0); const B = `http://127.0.0.1:${srv.address().port}/me`;
    try {
      const page = await fetch(B + '/');
      const html = await page.text();
      assert.strictEqual(page.status, 200, html.slice(0, 300));
      assert(html.includes('Привязанные аккаунты') && html.includes('href="/me/links/github/start"') && html.includes('76561197960435530'), 'the card: the Steam account and the GitHub button');
      let r = await fetch(B + '/links/github/start', { redirect: 'manual' });
      assert.strictEqual(r.status, 302);
      assert.strictEqual(stateOf(r.headers.get('location')), sess.linkState.s);
      r = await fetch(B + '/links/github/callback?code=good&state=nope', { redirect: 'manual' });
      assert(/^\/me\?err=/.test(r.headers.get('location')));
      r = await fetch(B + '/links/discord/start', { redirect: 'manual' });
      assert.strictEqual(r.headers.get('location'), '/me');
      const st = stateOf((await fetch(B + '/links/github/start', { redirect: 'manual' })).headers.get('location'));
      await db.LinkedAccount.destroy({ where: { provider: 'github', externalId: '583231' } });
      r = await fetch(B + `/links/github/callback?code=good&state=${st}`, { redirect: 'manual' });
      assert.strictEqual(r.headers.get('location'), '/me?done=linked#links');
      assert.strictEqual((await db.LinkedAccount.findOne({ where: { userId: U2, provider: 'github' } })).login, 'octocat');
      r = await fetch(B + '/links/github/share', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'share=on' });
      assert((await db.LinkedAccount.findOne({ where: { userId: U2, provider: 'github' } })).shareWithServers);
      r = await fetch(B + '/links/github/unlink', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '' });
      assert.strictEqual(await db.LinkedAccount.count({ where: { userId: U2, provider: 'github' } }), 0);
    } finally { srv.close(); }
  });

  await test('my data: linked accounts are in the file and deleted with the data', async () => {
    const ud = require('../bot/modules/userData');
    const data = await ud.exportData(U);
    assert.strictEqual(data.tables.LinkedAccount[0].provider, 'twitch');
    assert((await ud.summary(U)).LinkedAccount >= 1);
    await id.setRoles(G, { github: ROLE, steam: STEAM_ROLE });
    assert(people[G].get(STRANGER)._set.has(STEAM_ROLE), 'given for Steam before');
    await ud.erase(STRANGER, client);
    assert.strictEqual(await db.LinkedAccount.count({ where: { userId: STRANGER } }), 0);
    assert(!people[G].get(STRANGER)._set.has(STEAM_ROLE), 'deleting the data takes the roles for the links too');
    const access = require('../web/utils/access');
    assert.deepStrictEqual(access.scopeFor('POST', '/welcome-links'), ['settings.core']);
    assert.strictEqual(require('../web/modules').moduleOfPage('welcome-links').key, 'welcome');
  });

  await test('panel «Привязанные аккаунты»: the roles are shown, a role the bot must not give is refused, a safe one saved', async () => {
    const express = require('express');
    const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
    stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = { id: OWNER }; n(); } });
    const roleRows = [{ id: ROLE, name: 'Разработчик', position: 3, permissions: '0' }, { id: BAD, name: 'Админ', position: 2, permissions: String(P.Administrator) }, { id: STEAM_ROLE, name: 'Игрок', position: 1, permissions: '0' }];
    stub('discordApi.js', { getBotGuildIds: async () => [G], getGuildChannels: async () => [], getGuildRoles: async () => roleRows, getGuild: async (gid) => ({ id: gid, name: 'Клан', icon: null, owner_id: OWNER }), getUsers: async () => ({}), botApi: {} });
    require('../web/modules');
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
    app.use('/dashboard', require('../web/routes/dashboard/welcome')); app.use((err, q, s, nx) => s.status(500).send(String(err.stack)));
    const srv = app.listen(0); const B = `http://127.0.0.1:${srv.address().port}/dashboard/${G}/welcome-links`;
    const post = (b) => fetch(B, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(b).toString() });
    try {
      const r = await fetch(B); const html = await r.text();
      assert.strictEqual(r.status, 200, html.slice(0, 400));
      assert(html.includes('name="role_github"') && html.includes('name="role_steam"') && html.includes('name="role_twitch"'));
      let res = await post({ role_github: BAD, role_twitch: '', role_steam: STEAM_ROLE });
      assert(/error=/.test(res.headers.get('location')), res.headers.get('location'));
      res = await post({ role_github: ROLE, role_twitch: STEAM_ROLE, role_steam: '' });
      assert(!/error=/.test(res.headers.get('location')));
      assert.deepStrictEqual((await id.rolesOf(G)).map((x) => `${x.provider}:${x.roleId}`).sort(), [`github:${ROLE}`, `twitch:${STEAM_ROLE}`]);
    } finally { srv.close(); }
  });

  // ---------------------------------------------------------------- forum replies back to GitHub
  const forumThreads = new Map(); let tseq = 0;
  const forum = { id: FORUM, type: ChannelType.GuildForum, availableTags: [],
    threads: { create: async ({ name }) => { const t = { id: `95000000000000090${++tseq}`, name, archived: false, appliedTags: [], send: async () => {}, setArchived: async () => {}, setAppliedTags: async () => {}, isThread: () => true, parent: forum }; forumThreads.set(t.id, t); return t; }, fetch: async (tid) => forumThreads.get(tid) || null } };
  const dclient = { channels: { cache: new Map([[FORUM, forum]]), fetch: async () => forum } };
  const sentToGithub = [];
  let ghStatus = 201;
  ih._setReplyTransport(async (url, token, body) => { sentToGithub.push({ url, token, body }); return { status: ghStatus }; });
  let hook; let url;

  await test('the form: a repository is «owner/name» (a github.com link is cut), anything else is refused', async () => {
    assert.throws(() => ih.fromForm({ name: 'Хук', channelId: FORUM, title: 't', replyRepo: 'no slash' }), /владелец\/название/);
    assert.throws(() => ih.fromForm({ name: 'Хук', channelId: FORUM, title: 't', replyRepo: '../../etc/x' }), /владелец\/название/);
    assert.strictEqual(ih.fromForm({ name: 'Хук', channelId: FORUM, title: 't', replyRepo: 'https://github.com/acme/app/' }).replyRepo, 'acme/app');
    assert.strictEqual(ih.fromForm({ name: 'Хук', channelId: FORUM, title: 't' }).replyRepo, null);
    const p = ih.PRESETS.github_issues;
    const values = ih.fromForm({ name: 'Задачи', channelId: FORUM, ...p.template, filterPath: p.filter.path, filterValues: p.filter.values.join(','), keyPath: 'issue.number', statePath: 'issue.state', replyRepo: 'acme/app' });
    ({ hook, url } = await ih.create(G, OWNER, values, { replyToken: 'github_pat_SECRET' }));
    assert(!JSON.stringify(hook.get({ plain: true })).includes('github_pat_SECRET'), 'the token is kept encrypted');
  });

  const issue = (n, extra = {}) => ({ action: 'opened', issue: { number: n, title: 'Баг', state: 'open', html_url: `https://github.com/acme/app/issues/${n}` }, sender: { login: 'dev' }, repository: { full_name: 'acme/app' }, ...extra });
  const post = (body, ev) => { const [slug, token] = url.split('/hooks/in/')[1].split('/'); return ih.receive({ slug, token, headers: { 'x-github-event': ev }, raw: Buffer.from(JSON.stringify(body)), client: dclient }); };
  const msg = (thread, over = {}) => { const reacts = []; return { id: '96000000000000' + Math.floor(Math.random() * 1e6), guild: { id: G }, channel: thread, author: { id: U, bot: false, username: 'vasya' }, member: { displayName: 'Вася*' }, content: 'Проверил, @everyone падает у @octocat', attachments: new Map(), reacts, react: async (e) => { reacts.push(e); }, ...over }; };

  await test('a reply in the post of an issue goes to that issue: the name, no pings, the mark; bots and other threads are skipped', async () => {
    assert.strictEqual((await post(issue(42), 'issues')).code, 200);
    const t = [...forumThreads.values()][0];
    const m = msg(t);
    assert.strictEqual(await ih.onForumReply(m), 'sent');
    const g = sentToGithub.pop();
    assert.strictEqual(g.url, 'https://api.github.com/repos/acme/app/issues/42/comments');
    assert.strictEqual(g.token, 'github_pat_SECRET');
    assert(g.body.body.startsWith('**Вася** (Discord):'), g.body.body);
    assert(!/@everyone|@octocat/.test(g.body.body) && g.body.body.includes('@\u200beveryone'), 'no pings on GitHub');
    assert(g.body.body.endsWith(ih.markOf(hook)));
    assert.strictEqual(await ih.onForumReply(msg(t, { author: { id: '1', bot: true } })), 'skip');
    assert.strictEqual(await ih.onForumReply(msg(t, { webhookId: '5' })), 'skip');
    assert.strictEqual(await ih.onForumReply(msg(t, { content: '', attachments: new Map() })), 'skip');
    assert.strictEqual(await ih.onForumReply(msg({ id: '1234', isThread: () => true, parent: forum })), 'skip', 'a post the hook does not follow');
    assert.strictEqual(await ih.onForumReply(msg(t, { guild: { id: G2 } })), 'skip', 'another server');
    assert.strictEqual(await ih.onForumReply(msg(t, { content: 'a <!-- dark:0000 --> b' })), 'sent');
    assert(sentToGithub.pop().body.body.includes('&lt;!-- dark:0000'), 'a mark in the text is broken');
  });

  await test('GitHub sends the bot\'s own comment back: skipped; a comment of a person comes to the post', async () => {
    const own = await post(issue(42, { action: 'created', comment: { body: `**Вася** (Discord):\n\nтекст\n\n${ih.markOf(hook)}` } }), 'issue_comment');
    assert.strictEqual(own.code, 202); assert.strictEqual(own.body.delivered, false);
    assert.strictEqual((await db.InboundHook.findByPk(hook.id)).lastStatus, 'echo');
    const human = await post(issue(42, { action: 'created', comment: { body: 'Спасибо, исправил' } }), 'issue_comment');
    assert.strictEqual(human.code, 200);
    const other = await post(issue(42, { action: 'created', comment: { body: '<!-- dark:ffffffffffffffff -->' } }), 'issue_comment');
    assert.strictEqual(other.code, 200, 'the mark of another hook is not this hook\'s echo');
  });

  await test('GitHub refused: the writer sees ⚠️; the limit per minute; without a token or with replies off nothing is sent', async () => {
    const t = [...forumThreads.values()][0];
    ghStatus = 403;
    const m = msg(t);
    assert.strictEqual(await ih.onForumReply(m), 'failed');
    assert.deepStrictEqual(m.reacts, ['⚠️']);
    ghStatus = 201;
    let limited = false;
    for (let i = 0; i < ih.REPLY_PER_MINUTE + 2; i++) if (await ih.onForumReply(msg(t)) === 'limited') limited = true;
    assert(limited);
    ih._resetReplies();
    await hook.update({ replyToken: null });
    assert.strictEqual(await ih.onForumReply(msg(t)), 'skip');
    await hook.update({ replyRepo: null }); ih.forgetReplyThreads();
    assert.strictEqual(await ih.onForumReply(msg(t)), 'skip');
    assert.strictEqual(ih.isEcho(hook, { comment: { body: ih.markOf(hook) } }, { 'x-github-event': 'issue_comment' }), false, 'without replies there is no echo to skip');
  });

  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
