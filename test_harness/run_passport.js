// The member's passport (/passport): how long a member is here, the numbers from the tables (level, messages, voice,
// achievements, the tour, tournaments won, people helped in queues, tasks closed, groups gathered), the activity of 30 days
// from the daily coins for chat and voice — and «нет данных» when there are none, instead of made-up zeros; the picture,
// the text when it cannot be drawn, bots and people not on the server refused.
process.env.DATABASE_PATH = './data/test_passport.sqlite';
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000017'; const ME = '300000000000000071'; const OTHER = '300000000000000072'; const QUIET = '300000000000000073';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const DAY = 86400000;

(async () => {
  const db = require('../db'); await db.init();
  const pp = require('../bot/modules/passport');
  const NOW = Date.UTC(2026, 11, 17, 12);
  const utc = (ms) => new Date(ms).toISOString().slice(0, 10);

  await test('tenure: days, months, years and months, less than a day, unknown', async () => {
    assert.strictEqual(pp.tenure(NOW - 3600000, NOW), 'меньше дня');
    assert.strictEqual(pp.tenure(NOW - 5 * DAY, NOW), '5 дней');
    assert.strictEqual(pp.tenure(Date.UTC(2026, 6, 1), NOW), '5 месяцев');
    assert.strictEqual(pp.tenure(Date.UTC(2024, 9, 20), NOW), '2 года 1 месяц');
    assert.strictEqual(pp.tenure(Date.UTC(2025, 11, 10), NOW), '1 год');
    assert.strictEqual(pp.tenure(null, NOW), null);
  });

  // the records
  await db.MemberProfile.create({ guildId: G, userId: ME, level: 12, xp: 9000, messageCount: 1234, voiceSeconds: 7 * 3600 + 100 });
  for (const key of ['first', 'talker']) await db.MemberAchievement.create({ guildId: G, userId: ME, key });
  await db.OnboardRun.create({ guildId: G, userId: ME, status: 'passed', finishedAt: new Date(NOW) });
  const t1 = await db.Tournament.create({ guildId: G, channelId: '1', ownerId: OTHER, name: 'Кубок', status: 'finished' });
  const t2 = await db.Tournament.create({ guildId: G, channelId: '1', ownerId: OTHER, name: 'Дуэль', status: 'finished' });
  const t3 = await db.Tournament.create({ guildId: G, channelId: '1', ownerId: OTHER, name: 'Идёт', status: 'running' });
  const e1 = await db.TournamentEntrant.create({ tournamentId: t1.id, name: 'Мы', captainId: ME });
  await db.TournamentEntrant.create({ tournamentId: t2.id, name: 'Мы', captainId: ME });
  const e2 = await db.TournamentEntrant.create({ tournamentId: t2.id, name: 'Они', captainId: OTHER });
  await db.TournamentEntrant.create({ tournamentId: t3.id, name: 'Мы', captainId: ME });
  t1.winnerId = e1.id; await t1.save(); t2.winnerId = e2.id; await t2.save();
  await db.QueueEntry.create({ queueId: 1, guildId: G, userId: OTHER, status: 'done', calledBy: ME });
  await db.QueueEntry.create({ queueId: 1, guildId: G, userId: QUIET, status: 'called', calledBy: ME });
  await db.QueueEntry.create({ queueId: 1, guildId: G, userId: QUIET, status: 'left', calledBy: ME });
  await db.BoardCard.create({ guildId: G, channelId: 'c1', title: 'A', stage: 'done', assigneeId: ME });
  await db.BoardCard.create({ guildId: G, channelId: 'c2', title: 'B', stage: 'doing', assigneeId: ME });
  await db.BoardCard.create({ guildId: G, channelId: 'c3', title: 'C', stage: 'done', assigneeId: OTHER });
  const g1 = await db.LfgGroup.create({ guildId: G, channelId: '1', ownerId: OTHER, title: 'Рейд', slots: '[]', startsAt: new Date(NOW), status: 'started' });
  const g2 = await db.LfgGroup.create({ guildId: G, channelId: '1', ownerId: OTHER, title: 'Отменён', slots: '[]', startsAt: new Date(NOW), status: 'cancelled' });
  await db.LfgMember.create({ groupId: g1.id, userId: ME, slot: 'Танк', state: 'main' });
  await db.LfgMember.create({ groupId: g2.id, userId: ME, slot: 'Танк', state: 'main' });
  const earn = (userId, daysAgo, kind, amount) => db.EconomyEarn.create({ guildId: G, userId, day: utc(NOW - daysAgo * DAY), kind, currency: 'coins', amount });
  await earn(ME, 0, 'chat', 30); await earn(ME, 0, 'voice', 10); await earn(ME, 3, 'chat', 5); await earn(ME, 29, 'chat', 7);
  await earn(ME, 30, 'chat', 999); await earn(ME, 1, 'level', 500); // older than 30 days; a level reward is not activity
  await earn(OTHER, 2, 'chat', 3);

  let d;
  await test('gather: only real records, each counted where it belongs', async () => {
    d = await pp.gather(G, ME, { member: { joinedTimestamp: Date.UTC(2025, 0, 5) }, now: NOW });
    assert.strictEqual(d.tenure, '1 год 11 месяцев');
    assert(d.level === 12 && d.messages === 1234 && d.voiceHours === 7 && d.achievements === 2 && d.tour === 'passed', JSON.stringify(d));
    assert.deepStrictEqual(d.tournaments, { won: 1, played: 2 }, 'a running tournament is not counted');
    assert.strictEqual(d.helped, 2, 'people who left the queue are not counted');
    assert.deepStrictEqual(d.tasks, { done: 1, working: 1 });
    assert.strictEqual(d.groups, 1, 'a cancelled group is not counted');
    assert.strictEqual(d.activity.days.length, 30);
    assert.strictEqual(d.activity.days[29].value, 40, 'today: chat + voice');
    assert.strictEqual(d.activity.days[0].value, 7, '29 days ago is the first bar');
    assert.strictEqual(d.activity.days.reduce((a, x) => a + x.value, 0), 52, 'no level rewards, nothing older');
    assert(d.activity.any && d.activity.activeDays === 3);
  });

  let q;
  await test('a member without records: zeros where a table was asked, «нет данных» for the activity, no join date', async () => {
    q = await pp.gather(G, QUIET, { member: null, now: NOW });
    assert(q.tenure === null && q.level === 0 && q.tour === null && q.helped === 0);
    assert(!q.activity.any && q.activity.activeDays === 0);
    assert(/Активность за 30 дней:\*\* нет данных/.test(pp.text(q)) && /дата входа неизвестна/.test(pp.text(q)));
    assert(/побед 1 из 2/.test(pp.text(d)) && /тур новичка пройден/.test(pp.text(d)) && /Активных дней за 30:\*\* 3/.test(pp.text(d)));
  });

  await test('the picture: a PNG for a busy and for a quiet member', async () => {
    for (const x of [d, q]) {
      const png = await pp.render({ ...x, name: 'Очень длинное имя участника для проверки обрезки', guildName: 'Тест', avatarURL: null });
      assert(Buffer.isBuffer(png) && png.length > 5000 && png.slice(1, 4).toString() === 'PNG');
      if (process.env.PASSPORT_SHOT) fs.writeFileSync(`${process.env.PASSPORT_SHOT}/${x === d ? 'busy' : 'quiet'}.png`, png);
    }
  });

  await test('/passport: bots and strangers refused; the picture for a member; text when drawing fails', async () => {
    const cmd = require('../bot/commands/leveling/passport.js');
    assert.deepStrictEqual(cmd.data.toJSON().options.map((o) => o.name), ['user']);
    const user = (id, bot = false) => ({ id, bot, username: `u${id.slice(-2)}`, globalName: null, displayAvatarURL: () => null });
    const guild = { id: G, name: 'Тест', members: { cache: new Map([[ME, { id: ME, displayName: 'Я', joinedTimestamp: Date.now() - 10 * DAY - 60000 }]]), fetch: async () => { throw new Error('unknown'); } } };
    const call = async (target, from = ME) => {
      const out = [];
      const i = { guild, user: user(from), member: guild.members.cache.get(from), options: { getUser: () => target },
        reply: async (p) => { out.push(['reply', p]); }, deferReply: async () => { out.push(['defer']); }, editReply: async (p) => { out.push(['edit', p]); } };
      await cmd.execute(i);
      return out;
    };
    let out = await call(user(OTHER, true));
    assert(out[0][0] === 'reply' && /ботов нет паспорта/.test(JSON.stringify(out[0][1].embeds[0])));
    out = await call(user(QUIET));
    assert(/нет на сервере/.test(JSON.stringify(out[0][1].embeds[0])));
    out = await call(null);
    assert(out[0][0] === 'defer' && out[1][1].files[0].name === 'passport.png', JSON.stringify(out[1]).slice(0, 200));
    const real = pp.render; pp.render = async () => { throw new Error('canvas down'); };
    const logger = require('../bot/utils/logger'); const le = logger.error; logger.error = () => {};
    out = await call(null);
    pp.render = real; logger.error = le;
    const e = out[1][1].embeds[0].toJSON();
    assert(/Паспорт: Я/.test(e.title) && /10 дней/.test(e.description), JSON.stringify(e));
  });

  await test('wiring: the command has a Russian name', async () => {
    assert(fs.readFileSync('i18n/commandNames.js', 'utf8').includes("passport: 'паспорт'"));
  });

  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
