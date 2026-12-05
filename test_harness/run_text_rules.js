// The automod text rules «Нацистские коды и лозунги» and «Политика»: the detectors themselves (with their
// look-alike spellings and the words they must leave alone), and that the rules also read a forum post's title and the
// previews Discord shows under links — on sending and when a preview appears later (the same text, a new embed).
process.env.DATABASE_PATH = './data/test_text_rules.sqlite';
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

(async () => {
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const { containsExtremist } = require('../bot/utils/extremist');
  const { containsPolitics } = require('../bot/utils/politics');

  await test('extremist: codes and slogans, in disguise too', () => {
    for (const s of ['1488', 'деревня 1488 в майнкрафте', '14/88', '14 88', 'Sieg Heil!', 'зиг хайль', 'ZIIIG HAAAIL', 'хайль гитлер', 'heil hitler', 'white power', 'вайт пауэр', 'знак 卐 тут'])
      assert(containsExtremist(s), 'missed: ' + s);
  });
  await test('extremist: ordinary numbers and words stay', () => {
    for (const s of ['14880', '21488', 'ширина 1488px', 'v1488', 'в 14:30 и 88 рублей', 'хайль не пишу', 'зигзаг', 'power bank white', 'гитлер был диктатором', '']) // a history topic is not a slogan
      assert(!containsExtremist(s), 'false hit: ' + s);
  });
  await test('politics: names, the war, slurs', () => {
    for (const s of ['путин', 'Зеленский опять', 'Навальный', 'про СВО', 'ZOV', 'слава украине', 'хохлы', 'кацапы', 'русня', 'Трампа выбрали', 'вступить в НАТО', 'ВСУшники', 'Кремль решил', 'мобилизация', 'крымнаш', 'Госдума', 'майдан', 'ДНР'])
      assert(containsPolitics(s), 'missed: ' + s);
  });
  await test('politics: look-alike words stay', () => {
    for (const s of ['натоптал', 'лавровый лист', 'трамплин', 'всучил', 'Распутин', 'свой', 'сводка погоды', 'Россия большая', 'зовут Петя', ''])
      assert(!containsPolitics(s), 'false hit: ' + s);
  });

  const db = require('../db'); await db.init();
  const { GuildSettings } = db;
  const automod = require('../bot/modules/automod');
  await test('the columns exist and are off by default', async () => {
    const s = await GuildSettings.create({ guildId: 'T1' });
    assert(s.automodExtremist === false && s.automodPolitics === false, JSON.stringify({ e: s.automodExtremist, p: s.automodPolitics }));
  });

  const settings = { automodEnabled: true, automodExtremist: true, automodPolitics: true, automodIgnoredChannels: '[]', automodIgnoredRoles: '[]', automodRules: '{}' };
  const member = { permissions: { has: () => false }, roles: { cache: new Map() } };
  const msg = (o = {}) => ({ id: 'M1', channelId: 'C1', content: '', embeds: [], member, author: { id: 'U1', bot: false }, channel: { id: 'C1', isThread: () => false }, ...o });
  const preview = (title, description, type = 'video') => ({ title, description, author: null, data: { type } });

  await test('a YouTube preview title is read', async () => {
    const v = await automod.evaluate(settings, msg({ content: 'https://youtu.be/x', embeds: [preview('…НАПАЛ НА ДЕРЕВНЮ 1488 В МАЙНКРАФТЕ', '')] }));
    assert(v && v.key === 'extremist', JSON.stringify(v));
  });
  await test('a forum post title is read (the first message only)', async () => {
    const thread = { id: 'M1', name: 'Путин и Зеленский', isThread: () => true };
    let v = await automod.evaluate(settings, msg({ content: 'смотрите', channel: thread, channelId: 'M1' }));
    assert(v && v.key === 'politics', JSON.stringify(v));
    v = await automod.evaluate(settings, msg({ id: 'M2', content: 'ответ', channel: thread, channelId: 'M1' }));
    assert(v === null, 'a reply in the post is not the title: ' + JSON.stringify(v));
  });
  await test('a bot-made (rich) embed is not a preview', async () => {
    assert(automod.extraText(msg({ embeds: [preview('1488', '', 'rich')] })) === '', 'rich read');
    assert(automod.extraText(msg({ embeds: [{ title: 'a', description: 'b', author: { name: 'c' }, data: { type: 'article' } }] })) === 'a\nb\nc', 'article');
  });
  await test('rules off — nothing is caught', async () => {
    const off = { ...settings, automodExtremist: false, automodPolitics: false };
    assert(await automod.evaluate(off, msg({ content: '1488 путин' })) === null, 'caught while off');
  });
  await test('previewsOnly reads only the previews and only text rules', async () => {
    const s = { ...settings, automodLinks: true, automodAllowedLinks: '[]' };
    assert(await automod.evaluate(s, msg({ content: 'путин https://a.b', embeds: [preview('кошки', '')] }), { previewsOnly: true }) === null, 'the text or the link was checked again');
    const v = await automod.evaluate(s, msg({ content: 'https://a.b', embeds: [preview('кошки', 'слава украине')] }), { previewsOnly: true });
    assert(v && v.key === 'politics', JSON.stringify(v));
  });
  await test('moderators are not checked', async () => {
    const mod = { permissions: { has: (p) => p === 'ManageMessages' }, roles: { cache: new Map() } };
    assert(await automod.evaluate(settings, msg({ content: '1488', member: mod })) === null, 'mod caught');
  });
  await test('the rule\'s own exceptions apply', async () => {
    const s = { ...settings, automodRules: JSON.stringify({ politics: { ch: ['C1'] } }) };
    assert(await automod.evaluate(s, msg({ content: 'путин' })) === null, 'exception ignored');
    assert((await automod.evaluate(s, msg({ content: '1488' })))?.key === 'extremist', 'other rule off too');
  });

  await test('edit flow: a preview that appears later is checked', async () => {
    const calls = [];
    const leveling = require('../bot/modules/leveling');
    const realGet = leveling.getOrCreateSettings; const realHandle = automod.handleViolation;
    const imageMod = require('../bot/modules/imageMod'); const realUpd = imageMod.onUpdate;
    leveling.getOrCreateSettings = async () => settings;
    automod.handleViolation = async (s, m, reason, key) => { calls.push(['violation', key]); };
    imageMod.onUpdate = async () => { calls.push(['images']); };
    const p = require.resolve('../bot/events/automodEdits'); delete require.cache[p];
    const [ev] = require('../bot/events/automodEdits');
    try {
      const guild = { id: 'G', members: { fetch: async () => member } };
      const old = { partial: false, content: 'https://youtu.be/x' };
      await ev.execute(old, { ...msg({ content: 'https://youtu.be/x', embeds: [preview('деревня 1488', '')] }), guild, partial: false });
      await ev.execute(old, { ...msg({ content: 'https://youtu.be/x', embeds: [preview('котики', '')] }), guild, partial: false });
      assert(JSON.stringify(calls) === JSON.stringify([['violation', 'extremist'], ['images']]), JSON.stringify(calls));
    } finally {
      leveling.getOrCreateSettings = realGet; automod.handleViolation = realHandle; imageMod.onUpdate = realUpd; delete require.cache[p];
    }
  });

  await test('the panel has both switches and saves them', () => {
    const ejs = fs.readFileSync('./web/views/dashboard/automod.ejs', 'utf8');
    assert(/name="automodExtremist"/.test(ejs) && /name="automodPolitics"/.test(ejs), 'switches');
    const route = fs.readFileSync('./web/routes/dashboard/automod.js', 'utf8');
    assert(/settings\.automodExtremist = req\.body\.automodExtremist === 'on'/.test(route) && /settings\.automodPolitics = req\.body\.automodPolitics === 'on'/.test(route), 'route');
  });

  let failed = 0;
  for (const r of results) { console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.l}${r.ok ? '' : ' — ' + r.e}`); if (!r.ok) failed++; }
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await db.sequelize.close().catch(() => {});
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(failed ? 1 : 0);
})();
