// HTTP-level tests of the dashboard routes for levels / economy (Discord API and auth are stubbed).
process.env.DATABASE_PATH = './data/test_web.sqlite';
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const path = require('path');
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { s.locals.access = { full: q.get('x-test-delegated') !== '1', scopes: ['polls.manage'] }; q.access = s.locals.access; if (q.path.endsWith('/calendar')) q.guildAccess = { manageable: s.locals.access.full }; n(); } });
stub('discordApi.js', {
  getBotGuildIds: async () => [], getGuildChannels: async () => [{ id: '123456789012345678', name: 'chat', type: 0 }],
  getGuildRoles: async () => [{ id: '223456789012345678', name: 'Role' }], getGuild: async (id) => ({ id, name: 'T', icon: null }),
  getUsers: async (ids) => Object.fromEntries(ids.map((i) => [i, { name: 'n' + i, avatar: '' }])), botApi: { get: require('./ownerGuild').ownerGet('777000000000000001', ['223456789012345678']) }
});
const express = require('express');

(async () => {
  const db = require('../db'); await db.init();
  const app = express();
  app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  app.use(express.urlencoded({ extended: true }));
  app.use(require('./ownerGuild').asOwner);
  app.use('/dashboard', require('../web/routes/dashboard'));
  app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/dashboard/777000000000000001`;
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.message }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const post = (p, body) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
  const S = () => db.GuildSettings.findOne({ where: { guildId: '777000000000000001' } });

  await test('Pulse scopes, lifecycle, personal feed and layout', async () => {
    const pulse = require('../bot/modules/pulse');
    const records = require('../bot/utils/records');
    const id = '777000000000000001';
    const at = Date.now() - 500;
    const finding = { key: 'logs', category: 'error', page: 'logs', level: 'bad', text: 'LOG_CHECK' };
    const first = { at, items: pulse.merge(null, [finding, finding], at) };
    const second = pulse.merge(first, [finding], at + 1);
    assert(second.length === 1 && second[0].id === first.items[0].id, 'stable id');
    const fixed = pulse.merge(first, [], at + 2);
    assert(fixed[0].fixed && pulse.merge({ items: fixed }, [finding], at + 3)[0].count === 2, 'recurrence');
    const again = pulse.merge({ items: fixed }, [finding], at + 3);
    assert(again[0].history[1].start === at && again[0].history[1].end === at + 2, 'closed interval retained');
    assert(again[0].history[0].start === at + 3 && !first.items[0].history[0].end, 'new interval, immutable');
    assert(!pulse.merge({ items: fixed }, [], at + 31 * 86400000).length, 'expired');
    const legacy = { ...fixed[0], history: undefined };
    assert(!pulse.merge({items:[legacy]}, [finding], at+4)[0].history[1].start, 'no invented legacy timestamp');
    await records.set(id, 'pulse', 'config', { at, items: again });
    const details = await (await fetch(base + '/pulse?tab=errors&section=logs')).text();
    assert(details.includes('История сбоев (2)') && details.includes('Данные устарели'), details.slice(0,200));
    const { statusOf } = require('../bot/modules/mascotStatus');
    const status = await statusOf(id, { logsEnabled:true, logForumChannelId:'1' }, 'logs');
    assert(status.detail.includes('Переподключите форум.'), 'current webhook settings take priority over cached issues');
    await records.set(id, 'pulse', 'config', first);
    assert(!(await pulse.view(id, 'OWNER', { full: false, scopes: ['tickets.manage'] })).items.length, 'restricted');
    const page = await (await fetch(base + '/pulse')).text();
    assert(page.includes('LOG_CHECK'), page.slice(0, 400));
    const feedPage = await fetch(base + '/pulse/feed');
    assert(feedPage.headers.get('cache-control') === 'private, no-store', 'private notification feed');
    assert((await feedPage.text()).includes('LOG_CHECK'), 'notification in dialog');
    const delegatedFeed = await fetch(base + '/pulse/feed', { headers: { 'x-test-delegated': '1' } });
    assert(!(await delegatedFeed.text()).includes('LOG_CHECK'), 'restricted notification omitted');
    assert((await post('/pulse/feed', { action: 'refresh' })).status === 400, 'dialog only changes read state');
    assert((await post('/pulse/feed', { action: 'read', id: 'invalid' })).status === 404, 'unknown notification');
    const readFeed = await post('/pulse/feed', { action: 'read', id: second[0].id });
    const readHtml = await readFeed.text();
    assert(readHtml.includes('data-unread="0"') && readHtml.includes('/logs'), 'mark read updates the dialog and retains the module link');
    const unreadHtml = await (await fetch(base + '/pulse/feed?view=unread')).text();
    assert(!unreadHtml.includes('LOG_CHECK') && unreadHtml.includes('Нет непрочитанных уведомлений.'), 'unread filter excludes read notifications');
    const redirect = await post('/pulse?section=logs&level=bad&next=other', { action: 'read', id: second[0].id });
    assert(redirect.headers.get('location') === '/dashboard/' + id + '/pulse?section=logs&level=bad', 'safe filters');
    const read = user => pulse.view(id, user, { full: true });
    assert(!(await read('OWNER')).unread && (await read('OTHER')).unread === 1, 'personal read');
    await post('/pulse', { action:'prefs', event:'on' });
    assert(!(await read('OWNER')).feed.length, 'mute');
    await post('/pulse', { action:'prefs', error:'on' });
    await post('/pulse', { action:'clear' });
    assert(!(await read('OWNER')).feed.length && (await read('OWNER')).items.length, 'clear preserves history');
    assert((await post('/../layout', { layout:'dusk' })).status === 204, 'layout');
    assert((await post('/../layout', { layout:'orbit' })).status === 400, 'invalid layout');
    assert((await records.get('0','pulse_layout','OWNER')).layout === 'dusk', 'account layout');
    await records.remove(id,'pulse','config');
    const settings = await require('../web/utils/common').getSettings(id);
    const guild = { id, members: { me: { permissions: { has: () => false } } }, channels:{ cache:new Map() }, roles:{ cache:new Map() } };
    const snapshot = await pulse.refresh(guild, settings);
    assert(snapshot.items.some(x => x.key === 'release') && snapshot.items.some(x => x.key.startsWith('permission:')), 'live diagnostic');
    assert((await pulse.refresh(guild,settings)).at === snapshot.at, 'cache');
    const bridge = require('../web/botBridge');
    bridge.setClient({ guilds: { cache: new Map([[id, guild]]) } });
    try {
      const manual = () => post('/pulse?tab=errors', { action:'refresh' });
      assert((await manual()).status === 302 && (await records.get(id,'pulse')).at > snapshot.at, 'manual bypasses cache');
      bridge.setClient(null);
      assert((await manual()).status === 503, 'offline');
      await manual(); await manual();
      assert((await manual()).status === 429, 'manual cooldown');
    } finally { bridge.setClient(null); }
    await records.remove(id,'pulse','config');
  });

  await test('Pulse runs checks together and keeps individual sections private', async () => {
    const pulse = require('../bot/modules/pulse');
    const records = require('../bot/utils/records');
    const guildId = '777000000000000019';
    const channelId = '123456789012345678';
    const roleId = '223456789012345678';
    const guild = { id: guildId, members: { me: { permissions: { has: () => true } } },
      channels: { cache:new Map() }, roles: { cache:new Map() } };
    const settings = await db.GuildSettings.create({ guildId, ticketSupportRoleId:roleId, chatAiEnabled:true,
      chatAiConfig: JSON.stringify({ channels: [{ channelId, mode:'all' }] }),
      moduleScope: JSON.stringify({ chatAi: { deny:[channelId] } }) });
    await records.set(guildId, 'studio', 'config', { external:true, channel:channelId, replyMode:'off' });
    const row = { guildId, channelId, endsAt:new Date(Date.now()+3600000), messageId:'900000000000000001' };
    const giveaway = await db.Giveaway.create({ ...row, hostId:'1', prize:'test', requiredRoleId:roleId, rewardType:'role', rewardRoleId:roleId });
    const poll = await db.Poll.create({ ...row, question:'test', rules:JSON.stringify({ roleId }) });
    const scan = () => pulse.refresh(guild, settings, null, { force:true });
    const keys = snapshot => new Set(snapshot.items.filter(x => !x.fixed).map(x => x.key));
    const first = await scan();
    for (const key of ['chat:mode','chat:channel:'+channelId,'tickets:staff','giveaway:entry:'+giveaway.id,
      'giveaway:prize:'+giveaway.id,'poll:role:'+poll.id, 'poll:channel:'+channelId, 'giveaway:channel:'+channelId]) {
      assert(keys(first).has(key), 'missing ' + key);
    }
    const dashboard = base.replace(/\d+$/, guildId);
    const issues = await (await fetch(dashboard + '/pulse?tab=errors')).text();
    assert(issues.includes('/giveaways#giveaway-' + giveaway.id) && issues.includes('/polls#poll-' + poll.id), 'links to affected events');
    const page = await (await fetch(dashboard + '/polls')).text();
    assert(page.includes('id="poll-' + poll.id + '"'), 'poll anchor renders');
    const inspect = (page, delegated) => fetch(dashboard + '/assistant', {
      method: 'POST', headers: delegated ? { 'x-test-delegated': '1' } : {},
      body: new URLSearchParams({ inspect: 'section', page })
    });
    const section = await (await inspect('polls', true)).json();
    assert(section.article.page === 'polls' && section.diagnostics.total === 2, 'section guidance lists the recorded poll problems');
    assert(section.settingsLinks.every(link => link.href.startsWith(dashboard.replace(/^https?:\/\/[^/]+/, '') + '/polls#find=')), 'links stay in the checked section');
    assert((await inspect('logs', true)).status === 403, 'cannot inspect a restricted section');
    const limited = await pulse.view(guildId, 'VIEWER', { full:false, scopes:['polls.manage'] }, first);
    assert(limited.items.length && limited.items.every(x => x.page === 'polls'), 'only the permitted poll data');
    guild.channels.cache.set(channelId, { id:channelId, permissionsFor:() => ({ has:()=>true }) });
    guild.roles.cache.set(roleId, { id:roleId, editable:true });
    const second = keys(await scan());
    assert(second.has('chat:scope:'+channelId) && !second.has('tickets:staff'), 'channel restrictions and role recovery');
    await settings.update({ moduleScope: '{}' });
    await records.set(guildId, 'studio', 'config', { external:true, channel:channelId, replyMode:'mention' });
    const refreshed = await pulse.refresh(guild, settings);
    assert(!refreshed.items.some(x => !x.fixed && x.category === 'error'), 'new settings invalidate cached findings');
    assert(refreshed.items.some(x => x.fixed && x.key === 'chat:mode'), 'the previous issue remains in history');
    const old = Array.from({ length:250 }, (_,i) => ({ key:'closed'+i, category:'error', fixed:true, at:Date.now() }));
    const active = { key:'active', category:'error', text:'still failing', last:Date.now(), at:Date.now()-10000, id:'existing', count:1 };
    const merged = pulse.merge({items:[...old, active]}, [{ key:'active', category:'error', text:active.text }], Date.now());
    assert(merged.length === 250 && merged.some(x => x.id === active.id), 'preserve active issues when history fills');
  });

  await test('calendar groups local dates and follows the permissions of each source', async () => {
    const guildId = '777000000000000092';
    const calendarBase = base.replace(/\d+$/, guildId);
    const settings = await require('../web/utils/common').getSettings(guildId);
    await settings.update({ timezone: 'Europe/Moscow' });
    const row = { guildId, channelId:'123456789012345678', messageId:'900000000000000018', endsAt: new Date('2027-01-31T22:30:00Z') };
    await db.Giveaway.create({ ...row, hostId:'1', prize:'Calendar prize' });
    await db.Poll.create({ ...row, question:'Calendar poll' });
    await db.MeetPoll.create({ guildId, channelId:row.channelId, ownerId:'1', title:'Calendar meeting', zone:'UTC',
      chosen:+row.endsAt, status:'chosen' });
    await require('../bot/utils/records').set(guildId, 'giveaway_plan', 'test-calendar', {
      state:'scheduled', at:+row.endsAt, form:{ prize:'Calendar plan' }
    });
    const get = async (month, query = '', delegated = false) => (await fetch(calendarBase + '/calendar?month=' + month + query, {
      headers: delegated ? { 'x-test-delegated': '1' } : {}
    })).text();
    const feb = await get('2027-02');
    assert(feb.includes('Calendar prize') && feb.includes('Calendar poll') && feb.includes('Calendar meeting') && feb.includes('Calendar plan'), 'all permitted sources');
    assert(feb.includes('id="calendar-2027-02-01"'), '22:30 UTC is next day in Moscow');
    assert(!(await get('2027-01')).includes('Calendar poll'), 'previous local month excludes event');
    const filtered = await get('2027-02', '&type=meeting');
    assert(filtered.includes('Calendar meeting') && !filtered.includes('Calendar poll'), 'category filter');
    const limited = await get('2027-02', '&type=giveaway', true);
    assert(limited.includes('Calendar poll') && !limited.includes('Calendar prize') && !limited.includes('Calendar meeting') &&
      !limited.includes('Calendar plan'), 'delegated viewer sees only permitted event data');
  });

  await test('GET all pages return 200', async () => {
    for (const p of ['', '/leveling', '/economy', '/level-roles', '/shop']) {
      const r = await fetch(base + p); assert(r.status === 200, `${p || '/'} -> ${r.status}: ${(await r.text()).slice(0, 200)}`);
    }
  });
  await test('alerts accept Twitch, GitHub, Steam and Reddit subscriptions', async () => {
    const page = await fetch(base + '/alerts');
    const html = await page.text();
    assert(page.status === 200 && html.includes('<option value="twitch">Twitch</option>') &&
      html.includes('<option value="github">GitHub</option>') &&
      html.includes('<option value="steam">Steam</option>') &&
      html.includes('<option value="reddit">Reddit</option>'), 'all platforms are selectable');
    const channelId = '123456789012345678';
    for (const [platform, targetId, target] of [
      ['twitch', 'https://www.twitch.tv/DarkBot', 'darkbot'],
      ['github', 'https://github.com/Serek1n/Dark-Bot/releases', 'serek1n/dark-bot'],
      ['github', 'example/releases', 'example/releases'],
      ['steam', 'https://store.steampowered.com/app/730/CounterStrike_2/', '730'],
      ['reddit', 'https://www.reddit.com/r/Steam/', 'steam']
    ]) {
      const r = await post('/alerts', { platform, targetId, channelId });
      assert(r.headers.get('location')?.endsWith('?saved=1'), 'subscription saved: ' + r.headers.get('location'));
      assert(await db.Alert.count({ where: { guildId: '777000000000000001', platform, targetId: target, channelId } }) === 1,
        'normalized subscription saved to the right server and channel');
    }
    const invalid = await post('/alerts', { platform: 'github', targetId: 'https://github.com.example/serek1n/dark-bot', channelId });
    assert(invalid.headers.get('location')?.endsWith('?invalid=1'), 'rejects a different hostname');
    const populated = await (await fetch(base + '/alerts')).text();
    const bridge = require('../web/botBridge');
    const history = require('../bot/modules/alerts/history');
    const guildId = '777000000000000001';
    const alert = await db.Alert.findOne({ where: { guildId, platform:'twitch' } });
    const sent = [];
    const channel = { id: channelId, guildId, send: msg => sent.push(msg) };
    bridge.setClient({ channels: { fetch: async () => channel } });
    try {
      const path = '/alerts/send/' + alert.id;
      await post(path, { content: 'ignored' });
      const [d] = await history.recent(guildId);
      assert(d?.kind === 'test' && sent[0].content.includes('darkbot') && !sent[0].allowedMentions.parse.length, 'safe test');
      await post(path, { delivery:d.key });
      assert(sent.length === 2 && sent[1].content === sent[0].content, 'repeat');
      channel.guildId = 'other';
      await post(path, {});
      assert(sent.length === 2 && (await history.recent(guildId))[0].reason, 'wrong guild blocked');
      assert((await post(path, { delivery:'unknown' })).status === 404, 'unknown history');
    } finally { bridge.setClient(null); }
    assert(populated.includes('serek1n/dark-bot') && populated.includes('darkbot'), 'saved sources are visible');
  });

  await test('Pulse separates alert permissions, source failures and automatic delivery', async () => {
    const history = require('../bot/modules/alerts/history');
    const pulse = require('../bot/modules/pulse');
    const guildId = '777000000000000001';
    const alert = await db.Alert.findOne({ where: { guildId, platform:'twitch' } });
    const me = { permissions: { has: () => true } };
    const channel = { id: alert.channelId, guildId, name:'news', permissionsFor: () => ({ has: () => false }),
      send: async () => { throw Object.assign(new Error('denied'), { code: 50013 }); } };
    const guild = { id:guildId, members:{ me }, channels:{ cache:new Map([[channel.id,channel]]) }, roles:{cache:new Map()} };
    const settings = await S();
    const scan = async () => (await pulse.refresh(guild, settings, null, { force:true })).items.filter(x => !x.fixed && x.page === 'alerts');
    await history.checked(alert, false);
    await history.deliver(alert, channel, 'auto');
    channel.send = async () => {};
    await history.deliver(alert, channel, 'test', 'test');
    const issues = await scan();
    for (const prefix of ['alert:', 'alert-auto:', 'alert-source:']) {
      assert(issues.some(x => x.key === prefix + alert.id), 'missing ' + prefix);
    }
    assert(!(await history.statuses('other', [alert]))[alert.id], 'guild isolation');
    const details = await (await fetch(base + '/pulse?tab=errors')).text();
    assert(details.includes('#subscription-' + alert.id), 'direct subscription link');
    const html = await (await fetch(base + '/alerts?result=failed&subscription=' + alert.id)).text();
    const journal = html.split('id="deliveries"')[1];
    assert(html.includes('Нет данных от источника.') && html.includes('Нет прав на отправку.'), 'concurrent errors');
    assert(journal.includes('Нет прав на отправку.') && !journal.includes('name="delivery"'), 'failed only');
    channel.permissionsFor = () => ({ has: () => true });
    await history.checked(alert, true);
    assert((await scan()).length === 1, 'source recovered independently');
    await history.deliver(alert, channel, 'recovered');
    assert(!(await scan()).length, 'auto recovery');
  });

  await test('the dashboard mascot provides guides and does not invent an answer outside its knowledge', async () => {
    const html = await (await fetch(base)).text();
    assert(html.includes('id="mascot-dialog"') && html.includes('/mascot/wave.png') && html.includes('/mascot/guide.png'), 'both mascot sprites');
    assert(html.includes('data-dusk-pose="wave"') && html.includes('data-dusk-pose="guide"') &&
      html.includes('/js/mascot-motion.js') && html.includes('<canvas hidden>'), 'animation with static sprites as fallback');
    assert(html.includes('Спросить Даска') && html.includes('Даск — помощник Dark-Bot'), 'mascot name');
    const endpoint = new URL('/dashboard/assistant', base);
    const ask = (fields) => fetch(endpoint, { method: 'POST', body: new URLSearchParams(fields) });
    const answer = await (await ask({ question: 'Как пользоваться вебхуками?' })).json();
    assert(answer.article.slug === 'dark-webhooks' && answer.article.body.includes('Управлять вебхуками'), 'built-in guide');
    const offTopic = await (await ask({ question: 'Сколько спутников у Нептуна?' })).json();
    assert(!offTopic.article && offTopic.topics.length > 0, 'unmatched questions have suggestions');
    const picked = await (await ask({ topic: offTopic.topics[0].slug })).json();
    assert(picked.article.slug === 'dark-start', 'suggestion opens its guide');
    const full = await (await ask({ question: 'Как пользоваться вебхуками и проверять логи?' })).json();
    assert(full.article.slug === 'dark-webhooks' && full.sections[0].article.slug === 'dark-logs', 'answers both questions');
    assert(full.context === null && full.sections[0].context === null, 'general help contains no server context');
    assert((await ask({ question: 'x'.repeat(401) })).status === 400, 'length limit');
  });
  await test('POST leveling saves chat and voice settings separately', async () => {
    const r = await post('/leveling', { levelingEnabled: 'on', chatEnabled: 'on', xpPerMessageMin: '30', xpPerMessageMax: '15', xpCooldownSeconds: '30', chatCoinsPerMessage: '9', crystalsPerLevel: '4',
      voiceXpPerMinute: '12', voiceCoinsPerMinute: '6', voiceMinMembers: '1', levelUpChannelId: '123456789012345678' });
    assert(r.status === 302, 'status ' + r.status);
    const s = await S();
    assert(s.xpPerMessageMin === 15 && s.xpPerMessageMax === 30 && s.chatCoinsPerMessage === 9 && s.crystalsPerLevel === 4, 'chat');
    assert(s.voiceEnabled === false && s.voiceXpPerMinute === 12 && s.voiceCoinsPerMinute === 6 && s.voiceMinMembers === 1 , 'voice (checkbox off => disabled) ' + JSON.stringify([s.voiceEnabled, s.voiceMinMembers]));
    assert(s.chatEnabled === true, 'chat enabled');
  });
  await test('POST leveling clamps junk values', async () => {
    await post('/leveling', { levelingEnabled: 'on', voiceXpPerMinute: '-5', voiceMinMembers: '99', chatCoinsPerMessage: 'abc' });
    const s = await S();
    assert(s.voiceXpPerMinute === 0 && s.voiceMinMembers === 10 && s.chatCoinsPerMessage === 9, JSON.stringify([s.voiceXpPerMinute, s.voiceMinMembers, s.chatCoinsPerMessage]));
  });
  await test('POST economy saves names and daily reward; empty name keeps the old one', async () => {
    await post('/economy', { currencyName: 'золото', crystalName: 'гемы', dailyCoins: '300' });
    let s = await S(); assert(s.currencyName === 'золото' && s.crystalName === 'гемы' && s.dailyCoins === 300, 'saved');
    await post('/economy', { currencyName: '  ', crystalName: '', dailyCoins: '-1' });
    s = await S(); assert(s.currencyName === 'золото' && s.crystalName === 'гемы' && s.dailyCoins === 0, 'fallback ' + s.dailyCoins);
  });
  await test('level roles: one role per level; saving the same level again replaces it; no direction in the table', async () => {
    await post('/level-roles', { level: '5', roleId: '223456789012345678', track: 'voice' }); // track is ignored
    await post('/level-roles', { level: '5', roleId: '223456789012345678' });
    await post('/level-roles', { level: '10', roleId: '223456789012345678' });
    const rows = await db.LevelRole.findAll({ where: { guildId: '777000000000000001' } });
    assert(rows.length === 2 && rows.every((r) => r.track === 'total'), rows.map((r) => r.level + r.track).join());
    const page = await (await fetch(base + '/level-roles')).text();
    assert(!page.includes('Направление'), 'table');
  });
  await test('export: JSON carries both directions + crystals; CSV has the new columns; import restores them', async () => {
    await db.MemberProfile.create({ guildId: '777000000000000001', userId: '100000000000000009', xp: 1000, level: 4, chatXp: 300, voiceXp: 700, balance: 12, crystals: 6, messageCount: 3, voiceSeconds: 90 });
    const json = await (await fetch(base + '/leveling/export')).json();
    const row = json.find((u) => u._id === '100000000000000009');
    assert(row.dark.chatXp === 300 && row.dark.voiceXp === 700 && row.dark.crystals === 6, JSON.stringify(row.dark));
    const csv = await (await fetch(base + '/leveling/export?format=csv')).text();
    assert(csv.split('\n')[0].includes('chat_xp,voice_xp') && csv.includes('100000000000000009,4,1000,300,700,3,90,12,6'), csv);
    await db.MemberProfile.destroy({ where: { userId: '100000000000000009' } });
    const r = await fetch(base + '/leveling/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ users: json }) });
    const j = await r.json(); assert(j.ok && j.imported >= 1, JSON.stringify(j));
    const p = await db.MemberProfile.findOne({ where: { userId: '100000000000000009' } });
    assert(Number(p.chatXp) === 300 && Number(p.voiceXp) === 700 && Number(p.crystals) === 6 && Number(p.xp) === 1000, 'restored ' + [p.chatXp, p.voiceXp, p.crystals]);
  });
  await test('the leaderboard is a tab of «Уровни»: total, chat and voice, search, the shared level editor', async () => {
    const r = await fetch(base + '/leaderboard?track=voice');
    const html = await r.text();
    assert(r.status === 200 && html.includes('Лидерборд') && html.includes('по опыту в голосе') && html.includes('data-filter-table="lvMembers"') && html.includes('id="adjust"') && html.includes('data-drawer="Изменить уровень участника"'), 'page');
    const chat = await (await fetch(base + '/leaderboard?track=chat')).text();
    assert(chat.includes('href="?track=chat" class="on"') && chat.includes('по опыту в чате') && chat.includes('Общий уровень'));
    const data = await (await fetch(base + '/leveling-data')).text();
    assert(data.includes('id="adjust"') && !data.includes('data-drawer="Изменить уровень участника"'), 'the same editor, open on the data tab');
  });

  await test('overview shows the real commands and no stale ones; top and recent actions render', async () => {
    await db.ModLog.create({ guildId: '777000000000000001', userId: '100000000000000009', moderatorId: '100000000000000008', action: 'ban', reason: 'x' });
    const h = await (await fetch(base + '')).text();
    assert(h.includes('/profile') && h.includes('/daily') && h.includes('/mod'), 'commands');
    assert(!/<code>\/(settings|manage)\b/.test(h), 'stale commands still mentioned');
    assert(h.includes('Топ по опыту') && h.includes('Бан'), 'top / recent actions');
  });
  await test('moderation: Russian action names and the action filter', async () => {
    await db.ModLog.create({ guildId: '777000000000000001', userId: '100000000000000009', moderatorId: '100000000000000008', action: 'warn', reason: null });
    const all = await (await fetch(base + '/moderation-log')).text();
    assert(all.includes('Бан') && all.includes('Предупреждение') && !all.includes('>ban<'), 'labels');
    const only = await (await fetch(base + '/moderation-log?action=ban')).text();
    assert(only.includes('Бан') && !only.includes('badge badge-warn'), 'filter');
    const junk = await fetch(base + '/moderation-log?action=%27%3Cscript%3E');
    assert(junk.status === 200, 'junk filter must be ignored');
  });
  await test('economy: totals render; grant adds, takes away, never below zero; bad ID rejected', async () => {
    const id = '100000000000000077';
    let r = await post('/economy/grant', { userId: id, currency: 'coins', amount: '500' });
    assert(r.status === 302 && r.headers.get('location').includes('granted'), 'grant');
    await post('/economy/grant', { userId: id, currency: 'crystals', amount: '7' });
    let p = await db.MemberProfile.findOne({ where: { userId: id } });
    assert(Number(p.balance) === 500 && Number(p.crystals) === 7, `${p.balance}/${p.crystals}`);
    await post('/economy/grant', { userId: id, currency: 'coins', amount: '-9999' });
    p = await db.MemberProfile.findOne({ where: { userId: id } });
    assert(Number(p.balance) === 0, 'must floor at zero: ' + p.balance);
    r = await post('/economy/grant', { userId: 'abc', currency: 'coins', amount: '5' });
    assert(r.headers.get('location').includes('baduser'), 'bad id');
    const page = await (await fetch(base + '/economy')).text();
    assert(page.includes('в обороте') && page.includes('Самые богатые'), 'stats');
  });
  await test('every page ships the unsaved-changes bar', async () => {
    for (const p of ['/leveling', '/economy', '/welcome']) assert((await (await fetch(base + p)).text()).includes('id="saveBar"'), p);
  });

  await test('shop: create, edit, validate, delete', async () => {
    const G = '777000000000000001';
    let r = await post('/shop/items', { name: 'VIP', price: '500', currency: 'crystals', type: 'role', roleId: '223456789012345678', stock: '3', minLevel: '2', enabled: 'on' });
    assert(r.status === 302 && !r.headers.get('location').includes('invalid'), 'create ' + r.headers.get('location'));
    const it = await db.ShopItem.findOne({ where: { guildId: G, name: 'VIP' } });
    assert(it && it.price === 500 && it.currency === 'crystals' && it.stock === 3 && it.minLevel === 2 && it.enabled, 'fields');
    r = await post('/shop/items', { name: 'Bad role', price: '5', type: 'role', roleId: 'zz' });
    assert(r.headers.get('location').includes('invalid'), 'role item without a role is rejected');
    r = await post('/shop/items', { name: '', price: '5' });
    assert(r.headers.get('location').includes('invalid'), 'empty name rejected');
    r = await post('/shop/items/' + it.id, { name: 'VIP+', price: '-5', currency: 'coins', type: 'item', stock: '', deliveryMessage: 'key-1' });
    await it.reload();
    assert(it.name === 'VIP+' && it.price === 1 && it.stock === null && it.type === 'item' && it.enabled === false && it.deliveryMessage === 'key-1', 'edit ' + JSON.stringify(it.toJSON()));
    const page = await (await fetch(base + '/shop')).text();
    assert(page.includes('VIP+') && page.includes('Новый товар'), 'page lists item');
    r = await post('/shop/items/' + it.id + '/delete', {});
    assert(!(await db.ShopItem.findByPk(it.id)), 'deleted');
  });
  await test('shop settings and daily streak settings save', async () => {
    await (await S()).update({ shopEnabled: true });
    await post('/shop/settings', { shopLogChannelId: '123456789012345678' });
    let s = await S(); assert(s.shopEnabled && s.shopLogChannelId === '123456789012345678', 'shop settings');
    await post('/shop/settings', {});
    // on/off belongs to the module switch now: the settings form leaves it as it is
    s = await S(); assert(s.shopEnabled && !s.shopLogChannelId, 'log channel cleared, the shop still on');
    await post('/economy', { currencyName: 'A', crystalName: 'B', dailyCoins: '50', dailyStreakBonus: '7', dailyStreakMax: '5' });
    s = await S(); assert(s.dailyStreakBonus === 7 && s.dailyStreakMax === 5, 'streak');
  });

  server.close();
  results.forEach((r) => console.log(r.ok ? '✅' : '❌', r.l, r.ok ? '' : '\n   ' + r.e));
  console.log(`\nИтого: ${results.filter((r) => r.ok).length}/${results.length} прошли успешно`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
