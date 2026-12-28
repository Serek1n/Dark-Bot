// The server picker: fresh list from Discord, current names, token renewal, fallback to the saved list.
process.env.DATABASE_PATH = './data/test_guilds.sqlite';
process.env.SESSION_SECRET = 'test-secret-for-guilds-0123456789';
process.env.DISCORD_CLIENT_ID = 'cid'; process.env.DISCORD_CLIENT_SECRET = 'sec';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const A = '100000000000000001', B = '100000000000000002', C = '100000000000000003', D = '100000000000000004', E = '100000000000000005';
const ME = 0x20, NONE = 0;
const discord = { guilds: [], tokenOk: true, down: false, calls: [] };
const axios = require('axios'); const realCreate = axios.create;
axios.create = () => ({
  get: async (u, c) => { discord.calls.push(['GET', c.headers.Authorization]); if (discord.down) throw new Error('net'); if (!discord.tokenOk || c.headers.Authorization !== 'Bearer new-token' && discord.requireNew) throw Object.assign(new Error('401'), { response: { status: 401 } }); return { data: discord.guilds }; },
  post: async () => { discord.calls.push(['REFRESH']); discord.requireNew = true; discord.tokenOk = true; return { data: { access_token: 'new-token', refresh_token: 'r2' } }; }
});
const user = { id: 'U', accessToken: 'old', refreshToken: 'r1', guilds: [{ id: A, name: 'Старое имя', icon: null, permissions: String(ME) }, { id: B, name: 'Второй', icon: null, permissions: String(ME) }] };
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => { q.user = user; n(); } });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => n() });
stub('discordApi.js', { getBotGuilds: async () => new Map([[A, { id: A, name: 'Новое имя', icon: 'ic' }], [C, { id: C, name: 'Третий', icon: null }], [E, { id: E, name: 'Чужой', icon: null }]]), getBotGuildIds: async () => new Set([A, C, E]), getGuildChannels: async () => [], getGuildRoles: async () => [], getGuild: async (id) => ({ id, name: 'T', icon: null }), getUsers: async () => ({}), botApi: {} });
const express = require('express');
(async () => {
  const db = require('../db'); await db.init();
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use('/dashboard', require('../web/routes/dashboard')); app.use((e, q, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const page = (suffix = '') => fetch(`http://127.0.0.1:${server.address().port}/dashboard${suffix}`).then((r) => r.text());
  const names = (html) => [...html.matchAll(/class="name">([^<]*)</g)].map((m) => m[1]);

  await test('a new server appears without logging in again, the bot\'s current name is shown, the bot servers come first', async () => {
    discord.requireNew = false; discord.tokenOk = true;
    discord.guilds = [{ id: A, name: 'Старое имя', permissions: String(ME) }, { id: B, name: 'Второй', permissions: String(ME) }, { id: C, name: 'Третий (стар.)', permissions: String(ME) }, { id: D, name: 'Без прав', permissions: String(NONE) }, { id: E, name: 'Чужой', permissions: '8' }];
    const n = names(await page());
    assert(n.join() === 'Новое имя,Третий,Чужой,Второй', n.join() + ' (no rights server hidden, bot first, live names)');
    assert(user.guilds.length === 5, 'session list updated');
  });
  await test('more than two servers: all manageable ones are listed', async () => {
    assert(names(await page()).length === 4, 'four');
  });
  await test('an expired token is renewed once and the list still loads', async () => {
    discord.calls.length = 0; discord.tokenOk = false; discord.requireNew = false;
    const n = names(await page());
    const { decrypt, isEncrypted } = require('../db/crypto');
    assert(n.length === 4 && discord.calls.some((c) => c[0] === 'REFRESH'), 'refreshed guilds');
    assert(isEncrypted(user.accessToken) && decrypt(user.accessToken) === 'new-token', 'new access token encrypted');
    assert(isEncrypted(user.refreshToken) && decrypt(user.refreshToken) === 'r2', 'new refresh token encrypted');
  });
  await test('when Discord is unreachable the saved list is used instead of an error', async () => {
    discord.down = true; const html = await page(); discord.down = false;
    assert(names(html).length === 4 && !html.includes('Error'), 'fallback');
  });
  await test('official giveaways appear only in the overview and the join button opens the official Discord', async () => {
    const active = await db.Giveaway.create({ guildId: E, channelId: B, messageId: A, hostId: D, prize: 'Набор & подарок', endsAt: new Date(Date.now() + 60000) });
    const sample = { guildId: E, channelId: B, messageId: A, hostId: D, endsAt: active.endsAt };
    await db.Giveaway.bulkCreate([
      { ...sample, guildId: A, prize: 'Wrong guild' },
      { ...sample, channelId: C, prize: 'Wrong channel' },
      { ...sample, messageId: null, prize: 'Unposted giveaway' },
      { ...sample, ended: true, prize: 'Closed giveaway' },
      { ...sample, endsAt: new Date(Date.now() - 60000), prize: 'Expired giveaway' }
    ]);
    const heading = 'Розыгрыши Dark-Bot';
    const overview = () => page('/' + A);
    assert(!(await overview()).includes(heading), 'off without the source');
    const previousInvite = process.env.SUPPORT_DISCORD;
    process.env.PANEL_GIVEAWAY_GUILD_ID = E;
    process.env.PANEL_GIVEAWAY_CHANNEL_ID = B;
    try {
      process.env.SUPPORT_DISCORD = 'https://discord.gg/example';
      assert(!(await page()).includes(heading), 'the server picker has no announcement');
      const html = await overview();
      assert(html.includes(heading) && html.includes('Набор &amp; подарок'), 'the active giveaway and escaped prize');
      assert(/class="btn home-giveaways-join" href="https:\/\/discord\.gg\/example"[^>]*>Участвовать<\/a>/.test(html), 'the join button opens the invite');
      assert(!/Wrong guild|Wrong channel|Unposted giveaway|Closed giveaway|Expired giveaway/.test(html), 'no other giveaways');
      process.env.SUPPORT_DISCORD = 'https://example.com/invite';
      assert((await overview()).includes(`class="btn home-giveaways-join" href="https://discord.com/channels/${E}/${B}"`), 'an invalid invite falls back to the Discord channel');
      await active.update({ ended: true });
      assert(!(await overview()).includes(heading), 'the notice disappears as soon as the giveaway is closed');
    } finally {
      delete process.env.PANEL_GIVEAWAY_GUILD_ID;
      delete process.env.PANEL_GIVEAWAY_CHANNEL_ID;
      if (previousInvite === undefined) delete process.env.SUPPORT_DISCORD;
      else process.env.SUPPORT_DISCORD = previousInvite;
    }
  });
  await test('the invite link carries the bot\'s own permission list, not Administrator; panel and README use the same value', async () => {
    const inv = require('../bot/utils/invite'); const { PermissionsBitField, PermissionFlagsBits: F } = require('discord.js');
    const html = await page();
    const links = [...html.matchAll(/href="(https:\/\/discord\.com\/oauth2\/authorize[^"]+)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
    assert(links.length === 1, 'one server without the bot -> one link, got ' + links.length);
    const u = new URL(links[0]); const bits = BigInt(u.searchParams.get('permissions'));
    assert(u.searchParams.get('guild_id') === B && u.searchParams.get('client_id') === 'cid' && u.searchParams.get('scope') === 'bot applications.commands', 'params ' + links[0]);
    assert(bits !== 8n && !new PermissionsBitField(bits).has(F.Administrator), 'not administrator');
    for (const f of ['ViewChannel', 'SendMessages', 'AttachFiles', 'EmbedLinks', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'ManageMessages', 'KickMembers', 'BanMembers', 'ModerateMembers', 'Connect', 'Speak', 'MoveMembers']) assert(new PermissionsBitField(bits).has(F[f]), 'missing ' + f);
    assert(bits.toString() === inv.permissionsValue(), 'same value');
    const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    assert(readme.includes('permissions=' + inv.permissionsValue()), 'README has the same number');
    assert(!/permissions=8(&|"|\s)/.test(fs.readFileSync(path.join(__dirname, '..', 'web', 'views', 'guilds.ejs'), 'utf8')), 'no admin link in the view');
  });
  server.close();
  results.forEach((r) => console.log(r.ok ? '✅' : '❌', r.l, r.ok ? '' : '\n   ' + r.e));
  console.log(`\nИтого: ${results.filter((r) => r.ok).length}/${results.length} прошли успешно`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
