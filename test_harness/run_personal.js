// Personal settings (P2-6) and Support Pack cosmetics (P3-2): the language of what only the person sees, no ping on a new
// level, quiet reminders; the frame of the profile card — allowed only by the status in support_packs, never by what the
// browser sends, and drawn only while the status lasts. The pages /me and /support-pack.
process.env.DATABASE_PATH = './data/test_personal.sqlite';
process.env.WEB_BASE_URL = 'https://dark.example';
delete process.env.PLATEGA_MERCHANT_ID; delete process.env.PLATEGA_SECRET;
const path = require('path');
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

(async () => {
  const db = require('../db'); await db.init();
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: String(e.stack || e).split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const ud = require('../bot/modules/userData');
  const i18n = require('../i18n');
  const dI = require('../i18n/discord');
  const cos = require('../bot/modules/spCosmetics');
  const sp = require('../bot/modules/supportPack');
  const ME = '700000000000000301'; const OTHER = '700000000000000302'; const G = '800000000000000301';
  i18n.setGuildLang(G, 'ru');

  await test('settings: defaults, wrong values dropped, the language goes to the translator', async () => {
    const p = await ud.prefsOf(ME);
    assert(p.lang === 'auto' && p.levelPing === true && p.quietReminders === false && p.dmOff === false && p.cardFrame === null, JSON.stringify(p));
    let n = await ud.setPrefs(ME, { lang: 'xx', levelPing: false, hacker: 1 });
    assert(n.lang === 'auto' && n.levelPing === false && !('hacker' in n), JSON.stringify(n));
    n = await ud.setPrefs(ME, { lang: 'en', quietReminders: true });
    assert(n.lang === 'en' && n.levelPing === false && n.quietReminders === true, 'kept the earlier change');
    const row = await db.UserPref.findByPk(ME);
    assert(row.lang === 'en' && row.levelPing === false && row.quietReminders === true, 'in the database');
    assert(i18n.userLangOf(ME) === 'en', 'translator');
    i18n.userLangs.clear();
    assert(await ud.loadLangs() === 1 && i18n.userLangOf(ME) === 'en', 'loaded on start');
    assert(await ud.dmAllowed(ME) && !(await ud.setDmOff(ME, true)) === false && !(await ud.dmAllowed(ME)), 'dmOff still works');
    await ud.setDmOff(ME, false);
  });

  await test('language: own language only for what the person alone sees; public replies keep the server language', async () => {
    const it = (extra = {}) => ({ guildId: G, user: { id: ME }, locale: 'ru', ...extra });
    assert(dI.byInteraction(it(), [{ content: 'x', flags: 64 }], 'reply') === 'en', 'hidden reply');
    assert(dI.byInteraction(it(), [{ content: 'x', flags: ['Ephemeral'] }], 'followUp') === 'en', 'hidden follow-up');
    assert(dI.byInteraction(it(), [{ content: 'x' }], 'reply') === 'ru', 'public reply: server');
    assert(dI.byInteraction(it({ ephemeral: true }), [{}], 'editReply') === 'en' && dI.byInteraction(it({ ephemeral: false }), [{}], 'editReply') === 'ru', 'edit of a reply');
    assert(dI.byInteraction(it(), [{}], 'showModal') === 'en', 'a form');
    assert(dI.byInteraction(it({ message: { flags: 64 } }), [{}], 'update') === 'en', 'a button under a hidden message');
    assert(dI.byInteraction({ guildId: G, user: { id: OTHER }, locale: 'en-US' }, [{ flags: 64 }], 'reply') === 'ru', 'no own choice: the server');
    assert(dI.byInteraction({ guildId: null, user: { id: OTHER }, locale: 'en-US' }, [{}], 'reply') === 'en', 'DM without a choice: Discord language');
    assert(dI.byDm({ recipientId: ME }) === 'en', 'a DM to the person');
  });

  await test('level-up: the member who turned pings off is named but not pinged; others are pinged as before', async () => {
    const levelUp = require('../bot/utils/levelUp');
    const sent = []; const channel = { send: async (p) => sent.push(p) };
    const guild = { id: G, name: 'S', roles: { cache: new Map() }, iconURL: () => null };
    const settings = { levelUpMessage: '{user} теперь {level}!', levelUpEmbed: false, levelUpDestination: 'auto' };
    await levelUp.announceLevelUp({ guild, user: { id: ME, username: 'me', displayAvatarURL: () => '' }, level: 3, oldLevel: 2, channel, settings });
    await levelUp.announceLevelUp({ guild, user: { id: OTHER, username: 'o', displayAvatarURL: () => '' }, level: 3, oldLevel: 2, channel, settings });
    assert(sent[0].content.includes(`<@${ME}>`) && sent[0].allowedMentions.parse.length === 0 && !sent[0].allowedMentions.users, JSON.stringify(sent[0]));
    assert(sent[1].allowedMentions.users[0] === OTHER, JSON.stringify(sent[1]));
  });

  await test('reminders: quiet ones come as silent messages, in the channel and in DMs', async () => {
    const rem = require('../bot/modules/reminders');
    const got = [];
    const client = { channels: { fetch: async (id) => (id === 'gone' ? null : { send: async (p) => { got.push(['ch', p]); return {}; } }) }, users: { fetch: async () => ({ send: async (p) => got.push(['dm', p]) }) } };
    await rem.deliver(client, { id: 1, userId: ME, channelId: 'c1', text: 'a' });
    await rem.deliver(client, { id: 2, userId: ME, channelId: 'gone', text: 'b' });
    await rem.deliver(client, { id: 3, userId: OTHER, channelId: 'c1', text: 'c' });
    assert(got[0][0] === 'ch' && got[0][1].flags === 4096, JSON.stringify(got[0]));
    assert(got[1][0] === 'dm' && got[1][1].flags === 4096 && got[1][1].content.includes('b'), JSON.stringify(got[1]));
    assert(got[2][1].flags === undefined, 'others: with sound');
  });

  await test('frames: only by the status in the database; a forged choice is not drawn; it goes and comes back with the status', async () => {
    const fails = async (f, re) => { try { await f(); } catch (e) { assert(re.test(e.message), e.message); return; } throw new Error('did not fail'); };
    await fails(() => cos.setFrame(ME, 'aurora'), /активным Support Pack/);
    await fails(() => cos.setFrame(ME, 'rainbow'), /нет/);
    await db.UserPref.update({ cardFrame: 'gold' }, { where: { userId: ME } }); // written around the checks
    const p = await ud.prefsOf(ME); p.cardFrame = 'gold'; // and even in the cache
    assert(await cos.frameFor(ME) === null, 'no Support Pack: nothing drawn');
    await sp.extend(ME, 1, 'rub');
    assert(await cos.frameFor(ME) === null, 'gold needs SP+');
    await fails(() => cos.setFrame(ME, 'gold'), /Support Pack\+/);
    assert(await cos.setFrame(ME, 'aurora') === 'aurora' && (await cos.frameFor(ME)).from === cos.FRAMES.aurora.from, 'aurora with Support Pack');
    await sp.extend(ME, 1, 'rub', null, new Date(), { plus: true });
    assert(await cos.setFrame(ME, 'gold') === 'gold' && (await cos.frameFor(ME)).key === 'gold', 'gold with SP+');
    const c = await cos.choicesFor(ME);
    assert(c.chosen === 'gold' && c.frames.every((f) => f.available), JSON.stringify(c.frames.map((f) => f.available)));
    await db.SupportPack.update({ until: new Date(Date.now() - 86400e3), plusUntil: new Date(Date.now() - 86400e3) }, { where: { userId: ME } });
    assert(await cos.frameFor(ME) === null && (await ud.prefsOf(ME)).cardFrame === 'gold', 'ended: not drawn, the choice kept');
    await db.SupportPack.update({ until: new Date(Date.now() + 86400e3 * 10), plusUntil: new Date(Date.now() + 86400e3 * 10) }, { where: { userId: ME } });
    assert((await cos.frameFor(ME))?.key === 'gold', 'back with the status');
    assert(await cos.setFrame(ME, '') === null && await cos.frameFor(ME) === null, 'taken off');
    await cos.setFrame(ME, 'gold');
  });

  await test('the card: the frame is drawn, a bad colour is ignored, the free card is the same as before', async () => {
    const { renderRankCard } = require('../bot/modules/rankCard');
    const base = { username: 'Ann', level: 3, xpIntoLevel: 10, xpNeeded: 100, balance: 5, currencyName: 'м', messageCount: 1 };
    const plain = await renderRankCard(base);
    const framed = await renderRankCard({ ...base, frame: { from: '#d9a520', to: '#fff1b8' } });
    const bad = await renderRankCard({ ...base, frame: { from: 'red;x', to: '#fff' } });
    assert(Buffer.isBuffer(framed) && !framed.equals(plain), 'framed differs');
    assert(bad.equals(plain), 'a bad colour draws nothing');
  });

  await test('the pages: /me saves personal settings; /support-pack shows the frames and refuses one above the status', async () => {
    const express = require('express'); const app = express();
    app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
    let who = OTHER;
    app.use((q, r, nx) => { q.user = { id: who, username: 'u' }; r.locals.user = q.user; q.isAuthenticated = () => true; r.locals.guilds = []; r.locals.access = { full: true, scopes: [] }; nx(); });
    app.use('/me', require('../web/routes/me'));
    app.use('/support-pack', require('../web/routes/support'));
    app.use((err, req, res, next) => res.status(500).send(String(err.stack)));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    const post = (u, body) => fetch(base + u, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
    try {
      let html = await (await fetch(`${base}/me`)).text();
      assert(html.includes('Личные настройки') && /name="levelPing" checked/.test(html) && !/name="quietReminders" checked/.test(html), 'the form');
      let r = await post('/me/prefs', { lang: 'en', quietReminders: 'on' });
      assert(r.status === 302 && r.headers.get('location') === '/me?done=prefs', 'saved');
      const p = await ud.prefsOf(OTHER);
      assert(p.lang === 'en' && p.levelPing === false && p.quietReminders === true, JSON.stringify(p));
      html = await (await fetch(`${base}/me?done=prefs`)).text();
      assert(html.includes('Личные настройки сохранены') && /value="en" selected/.test(html), 'shown back');
      html = await (await fetch(`${base}/support-pack`)).text();
      assert(html.includes('Рамка карточки профиля') && (html.match(/name="frame" value="[a-z]+" disabled/g) || []).length === 5, 'locked without Support Pack');
      r = await post('/support-pack/frame', { frame: 'gold' });
      assert(/err=/.test(r.headers.get('location')) && (await ud.prefsOf(OTHER)).cardFrame === null, 'refused: ' + r.headers.get('location'));
      who = ME;
      html = await (await fetch(`${base}/support-pack`)).text();
      assert(/value="gold" checked/.test(html) && !/disabled/.test(html.split('id="looks"')[1].split('</form>')[0]), 'SP+ sees all frames');
      r = await post('/support-pack/frame', { frame: 'aurora' });
      assert(/done=frame/.test(r.headers.get('location')) && (await ud.prefsOf(ME)).cardFrame === 'aurora', 'chosen');
    } finally { srv.close(); }
  });

  await test('deleting my data: the settings stay (as dmOff always did), so the bot keeps honouring them; the page says so', async () => {
    await ud.erase(OTHER);
    const p = await ud.prefsOf(OTHER);
    assert(p.lang === 'en' && p.quietReminders === true && i18n.userLangOf(OTHER) === 'en', JSON.stringify(p));
    assert(ud.KEPT.some((k) => k.includes('личные настройки')), 'listed as kept');
  });

  const bad = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})();
