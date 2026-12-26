// «Автомодерация» → «Оскорбления и угрозы (ИИ)» (bot/modules/textAi.js) and its tokenizer (bot/utils/wordpiece.js):
// the tokens match the original BERT tokenizer, the text the model gets, the thresholds and the three modes — with the
// model replaced (it is never downloaded here).
process.env.DATABASE_PATH = './data/test_text_ai.sqlite';
const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const modelsDir = path.join('data', 'test_text_ai_models');
process.env.IMAGE_MOD_MODELS_DIR = modelsDir;
delete process.env.TEXT_AI;

const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const wordpiece = require('../bot/utils/wordpiece');
  const vocabText = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '..', 'bot', 'assets', 'models', 'rubert-tiny-toxicity-vocab.txt.gz'))).toString('utf8');
  const tok = wordpiece.create(vocabText);

  await test('словарь модели в репозитории целый', () => {
    assert.ok(tok.size > 29000, `слов: ${tok.size}`);
    assert.strictEqual(tok.id('[CLS]'), 2); assert.strictEqual(tok.id('[SEP]'), 3); assert.strictEqual(tok.id('[UNK]'), 1);
  });

  await test('токены те же, что у оригинального токенизатора BERT (Hugging Face tokenizers)', () => {
    // ids from tokenizers 0.x on the model's tokenizer.json
    const same = {
      'Ты ничтожество, Вася!!': [2, 298, 700, 5548, 1669, 1026, 17011, 16, 282, 22522, 5, 5, 3],
      'Hello, world: naïve café': [2, 9944, 16, 1419, 30, 1, 11102, 3],
      'ёжик…': [2, 345, 3419, 865, 1, 3]
    };
    for (const [text, ids] of Object.entries(same)) assert.deepStrictEqual(tok.encode(text), ids, text);
  });

  await test('длинный текст обрезается, [SEP] остаётся в конце', () => {
    const ids = tok.encode('слово '.repeat(1000), 32);
    assert.strictEqual(ids.length, 32); assert.strictEqual(ids[0], 2); assert.strictEqual(ids[31], 3);
    assert.deepStrictEqual(tok.encode(''), [2, 3]);
    assert.deepStrictEqual(tok.encode('\u0000​'), [2, 3], 'управляющие символы выбрасываются');
  });

  const textAi = require('../bot/modules/textAi');

  await test('модель читает текст без упоминаний, ссылок, эмодзи и кода', () => {
    assert.strictEqual(textAi.cleanText('<@123456789012345678> ты <:pepe:123456789012345678> глянь https://x.example/a ```код``` @everyone'), 'ты глянь');
    assert.strictEqual(textAi.cleanText(null), '');
  });

  await test('длинный текст делится на части по предложениям, не больше 12', () => {
    assert.deepStrictEqual(textAi.chunks('коротко'), ['коротко']);
    const long = Array.from({ length: 30 }, (_, i) => `Предложение номер ${i} про игру и вечер.`).join(' ');
    const parts = textAi.chunks(long);
    assert.ok(parts.length > 1 && parts.length <= 12);
    assert.ok(parts.every((p) => p.length <= 150));
    assert.ok(parts[0].endsWith('.'), 'режет на конце предложения');
    assert.strictEqual(textAi.chunks('а'.repeat(400)).length, 3, 'без точек — по 150 символов');
  });

  await test('порог по чувствительности: мягкая пропускает больше, строгая меньше', () => {
    const on = { insult: true, threat: true };
    assert.strictEqual(textAi.verdict({ ...on, level: 'normal' }, { insult: 0.92, threat: 0.1 }), null, '«игра тупая» не нарушение');
    assert.strictEqual(textAi.verdict({ ...on, level: 'strict' }, { insult: 0.92, threat: 0.1 }).key, 'insult');
    assert.strictEqual(textAi.verdict({ ...on, level: 'soft' }, { insult: 0.97, threat: 0 }), null);
    assert.strictEqual(textAi.verdict({ ...on, level: 'normal' }, { insult: 0.2, threat: 0.9 }).reason, 'угроза');
    assert.strictEqual(textAi.verdict({ insult: true, threat: false, level: 'normal' }, { insult: 0.2, threat: 0.99 }), null, 'выключенная категория не срабатывает');
    const both = textAi.verdict({ ...on, level: 'normal' }, { insult: 0.96, threat: 0.99 });
    assert.strictEqual(both.key, 'threat', 'берётся то, что сильнее превышает порог');
    assert.strictEqual(textAi.thresholdFor({ level: 'wrong' }, 'insult'), 0.95, 'неизвестный уровень — обычный');
  });

  // a «downloaded» model of the right size (never loaded: the classifier is replaced)
  fs.rmSync(modelsDir, { recursive: true, force: true }); fs.mkdirSync(modelsDir, { recursive: true });
  const putModel = () => { const fd = fs.openSync(path.join(modelsDir, textAi.MODEL.file), 'w'); fs.ftruncateSync(fd, textAi.MODEL.bytes); fs.closeSync(fd); };
  const asked = [];
  textAi._test.setClassify(async (texts) => {
    asked.push(texts);
    return texts.map((t) => ({ insult: /ничтожество/i.test(t) ? 0.99 : 0.01, threat: /убью/i.test(t) ? 0.98 : 0.01 }));
  });

  await test('счёт: максимум по частям, короткое не проверяется, повтор берётся из кэша', async () => {
    asked.length = 0;
    assert.strictEqual(await textAi.scoresOf('ок'), null);
    const long = `${'Обычный рассказ о том, как прошёл день. '.repeat(10)}Ты ничтожество. ${'И ещё немного текста. '.repeat(5)}`;
    const s = await textAi.scoresOf(long, 'g1');
    assert.strictEqual(s.insult, 0.99); assert.strictEqual(s.threat, 0.01);
    assert.strictEqual(asked.length, 1); assert.ok(asked[0].length > 1, 'прочитан частями');
    await textAi.scoresOf(long, 'g1');
    assert.strictEqual(asked.length, 1, 'второй раз из кэша');
  });

  await test('маскировка снимается: буквы через пробел, точки и дефисы, латиница и цифры в русском слове', async () => {
    const fold = require('../bot/utils/textFold');
    assert.strictEqual(fold.unmask('т ы  н и ч т о ж е с т в о'), 'т ы  ничтожество');
    assert.strictEqual(fold.unmask('я т-е-б-я н-а-й-д-у и у-б-ь-ю'), 'я тебя найду и убью');
    assert.strictEqual(fold.unmask('тy нuчтoжecтвo'), 'ту ничтожество');
    assert.strictEqual(fold.unmask('ты ничт0ж3ств0'), 'ты ничтожество');
    // обычный текст не портится
    for (const t of ['кто идёт в рейд в 20:00?', 'у меня ник Xyz и 30 лвл', 'I love C++ and v2.1', '5-6 человек', 'т.е. так и есть']) assert.strictEqual(fold.unmask(t), fold.base(t), t);
    textAi._test.cache.clear(); asked.length = 0;
    const s = await textAi.scoresOf('ты н.и.ч.т.о.ж.е.с.т.в.о, я у-б-ь-ю', 'gm');
    assert.strictEqual(s.insult, 0.99); assert.strictEqual(s.threat, 0.98);
    assert.deepStrictEqual(s.parts, {}, 'короткое сообщение — без «части»');
    assert.strictEqual(asked[0].length, 2, 'прочитано как есть и без маскировки');
    asked.length = 0;
    await textAi.scoresOf('обычное сообщение без масок', 'gm');
    assert.strictEqual(asked[0].length, 1, 'без маскировки — один проход');
  });

  await test('часовой лимит сервера: сверх лимита сообщение пропускается без проверки', async () => {
    process.env.TEXT_AI_PER_HOUR = '2'; textAi._test.hourly.clear(); textAi._test.cache.clear();
    assert.ok(await textAi.scoresOf('первое сообщение тут', 'gq'));
    assert.ok(await textAi.scoresOf('второе сообщение тут', 'gq'));
    const before = textAi._test.state.overQuota;
    assert.strictEqual(await textAi.scoresOf('третье сообщение тут', 'gq'), null);
    assert.strictEqual(textAi._test.state.overQuota, before + 1);
    assert.ok(await textAi.scoresOf('третье сообщение тут', 'другой'), 'у другого сервера свой лимит');
    delete process.env.TEXT_AI_PER_HOUR;
  });

  // a server and a message
  const settingsOf = (cfg, extra = {}) => ({ guildId: 'G', automodEnabled: true, textAiConfig: JSON.stringify(cfg), automodRules: '{}', automodIgnoredChannels: '[]', automodIgnoredRoles: '[]', ...extra });
  const msg = (content, { mod = false, channelId = 'C1', bot = false } = {}) => ({
    id: 'M1', content, channelId, url: 'https://discord.com/channels/G/C1/M1', guild: { id: 'G' }, author: { id: 'U1', bot },
    client: { user: { id: 'BOT' } }, member: { permissions: { has: () => mod }, roles: { cache: new Map() } }
  });
  const cfg = { enabled: true, insult: true, threat: true, level: 'normal', mode: 'verdict' };
  const automod = require('../bot/modules/automod');
  const verdicts = require('../bot/modules/verdicts');
  const serverLog = require('../bot/modules/serverLog');
  const calls = { violation: [], verdict: [], log: [] };
  automod.handleViolation = async (s, m, reason, rule) => { calls.violation.push({ reason, rule }); };
  let openResult = { ok: true };
  verdicts.open = async (guild, s, data) => { calls.verdict.push(data); return openResult; };
  serverLog.sendLog = async (gid, cat, e) => { calls.log.push({ gid, cat, text: e.data.description }); return true; };
  const reset = () => { calls.violation.length = 0; calls.verdict.length = 0; calls.log.length = 0; };

  await test('без скачанной модели ИИ текста не работает и начинает скачивание', async () => {
    assert.strictEqual(textAi.activeFor(settingsOf(cfg)), null);
  });
  putModel();

  await test('выключенный модуль, выключенная автомодерация, обе категории выключены — сообщение не читается', async () => {
    asked.length = 0;
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное'), settingsOf({ ...cfg, enabled: false })), null);
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное'), settingsOf(cfg, { automodEnabled: false })), null);
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное'), settingsOf({ ...cfg, insult: false, threat: false })), null);
    assert.strictEqual(asked.length, 0);
  });

  await test('TEXT_AI=off выключает его для всего бота', async () => {
    process.env.TEXT_AI = 'off';
    assert.strictEqual(textAi.activeFor(settingsOf(cfg)), null);
    delete process.env.TEXT_AI;
    assert.ok(textAi.activeFor(settingsOf(cfg)));
  });

  await test('модераторы, боты, исключённые каналы и исключения правила не проверяются', async () => {
    reset(); textAi._test.cache.clear();
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное', { mod: true }), settingsOf(cfg)), null);
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное', { bot: true }), settingsOf(cfg)), null);
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное'), settingsOf(cfg, { automodIgnoredChannels: '["C1"]' })), null);
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное'), settingsOf(cfg, { automodRules: '{"toxic":{"ch":["C1"]}}' })), null);
    assert.strictEqual(calls.verdict.length + calls.violation.length + calls.log.length, 0);
  });

  await test('режим «на вердикт»: карточка модераторам, сообщение остаётся', async () => {
    reset();
    const r = await textAi.scan(msg('я тебя найду и убью'), settingsOf(cfg));
    assert.strictEqual(r.key, 'threat'); assert.strictEqual(r.mode, 'verdict');
    assert.strictEqual(calls.verdict.length, 1); assert.strictEqual(calls.violation.length, 0);
    const d = calls.verdict[0];
    assert.strictEqual(d.source, 'ai_text'); assert.strictEqual(d.targetId, 'U1'); assert.strictEqual(d.messageId, 'M1');
    assert.strictEqual(d.reason, 'угроза (ИИ, 98%)'); assert.strictEqual(d.evidence, 'я тебя найду и убью');
    assert.strictEqual(d.category, 'threat'); assert.strictEqual(d.part, null, 'короткое сообщение — без отдельной части');
  });

  await test('длинное сообщение: в вердикт идёт часть, на которую сработал ИИ', async () => {
    reset();
    const long = `${'Обычный рассказ о том, как прошёл день у меня. '.repeat(6)}А ты ничтожество полное. ${'Потом ещё немного про погоду и кино. '.repeat(4)}`;
    await textAi.scan(msg(long), settingsOf(cfg));
    assert.strictEqual(calls.verdict.length, 1);
    assert.ok(calls.verdict[0].part.includes('ничтожество'), calls.verdict[0].part);
    assert.ok(calls.verdict[0].part.length <= 150);
  });

  await test('нет канала для карточек — хотя бы строка в журнале', async () => {
    reset(); openResult = { ok: false, why: 'nochannel' };
    await textAi.scan(msg('я тебя найду и убью'), settingsOf(cfg));
    assert.strictEqual(calls.log.length, 1); assert.strictEqual(calls.log[0].cat, 'punishments');
    openResult = { ok: false, why: 'open' }; reset();
    await textAi.scan(msg('я тебя найду и убью'), settingsOf(cfg));
    assert.strictEqual(calls.log.length, 0, 'вердикт об участнике уже идёт — второй строки нет');
    openResult = { ok: true };
  });

  await test('режим «удалять»: наказание по правилу toxic, как у остальных правил', async () => {
    reset();
    await textAi.scan(msg('ты ничтожество полное'), settingsOf({ ...cfg, mode: 'delete' }));
    assert.deepStrictEqual(calls.violation, [{ reason: 'оскорбление (ИИ, 99%)', rule: 'toxic' }]);
    assert.strictEqual(calls.verdict.length, 0);
  });

  await test('одинаковые одновременные запросы используют один запуск модели', async () => {
    asked.length = 0;
    const scores = await Promise.all(Array.from({ length: 8 }, () => textAi.scoresOf('одновременно отправили один текст', 'shared')));
    assert.strictEqual(asked.length, 1);
    assert(scores.every((score) => score === scores[0]));
  });

  await test('исправленное в Discord сообщение не удаляется по старой оценке', async () => {
    reset();
    const m = msg('ты ничтожество полное');
    m.fetch = async (force) => {
      assert.equal(force, true);
      return { ...m, content: 'исправленный текст', editedTimestamp: 123 };
    };
    assert.strictEqual(await textAi.scan(m, settingsOf({ ...cfg, mode: 'delete' })), null);
    assert.strictEqual(calls.violation.length, 0);
  });

  await test('пограничная локальная оценка идёт модераторам, уверенная удаляется', async () => {
    reset();
    const classify = textAi._test.setClassify(async (texts) => texts.map((t) => {
      if (t.includes('дедлайн')) return { insult: 0, threat: 0.945 };
      if (t.includes('boss')) return { insult: 0, threat: 0.984 };
      return { insult: 0.96, threat: 0 };
    }));
    const settings = settingsOf({ ...cfg, mode: 'delete', reviewBorderline: true });
    try {
      const borderline = await textAi.scan(msg('спорная реплика в переписке'), settings);
      assert.strictEqual(borderline.mode, 'verdict');
      assert.strictEqual((await textAi.scan(msg('Я убью этот дедлайн'), settings)).mode, 'verdict');
      assert.strictEqual((await textAi.scan(msg('Kill the boss and collect the loot'), settings)).mode, 'verdict');
      assert.strictEqual(calls.verdict.length, 3);
      assert.strictEqual(calls.violation.length, 0);
    } finally { textAi._test.setClassify(classify); }
    const clear = await textAi.scan(msg('ты ничтожество полное'), settings);
    assert.strictEqual(clear.mode, 'delete');
    assert.strictEqual(calls.violation.length, 1);
  });

  await test('режим «только в журнал»: строка в журнале, без карточки и без удаления', async () => {
    reset();
    await textAi.scan(msg('ты ничтожество полное'), settingsOf({ ...cfg, mode: 'log' }));
    assert.strictEqual(calls.log.length, 1); assert.ok(calls.log[0].text.includes('оскорбление (ИИ, 99%)'));
    assert.strictEqual(calls.violation.length + calls.verdict.length, 0);
  });

  await test('обычное сообщение ничего не вызывает', async () => {
    reset();
    assert.strictEqual(await textAi.scan(msg('хорошая сегодня погода, ребята'), settingsOf(cfg)), null);
    assert.strictEqual(calls.violation.length + calls.verdict.length + calls.log.length, 0);
  });

  await test('внешний API модерации использует отдельный ключ только в разрешённом канале', async () => {
    reset();
    process.env.DATA_KEY = 'test-text-moderation-key';
    const provider = require('../bot/modules/textModerationProvider');
    const providers = require('../bot/modules/providers');
    const records = require('../bot/utils/records');
    const channels = [{ type: 0, id: 'C1' }];
    const key = { provider: 'openai', model: 'test-moderation', secret: 'example-moderation-key', limit: '10000', channel: 'C1' };
    const fetch = global.fetch;
    const requests = [];
    let response = '{"insult":0,"threat":0.92}';
    global.fetch = async (url, opts) => {
      requests.push({ url, opts, body: JSON.parse(opts.body) });
      await new Promise((resolve) => setTimeout(resolve, 10));
      return Response.json({ choices: [{ message: { content: response } }] });
    };
    try {
      await assert.rejects(provider.configure('G', key, channels), RangeError);
      await providers.configure('G', 'guild', { ...key, secret: 'example-chat-key' });
      await provider.configure('G', { ...key, consent: 'on' }, channels);
      assert(!JSON.stringify(await records.get('G', 'provider', 'moderation')).includes(key.secret));

      await textAi.scan(msg('пример сообщения', { channelId: 'C2' }), settingsOf(cfg));
      await textAi.scan(msg('пример сообщения', { mod: true }), settingsOf(cfg));
      await textAi.scan(msg('пример сообщения'), settingsOf(cfg, { automodIgnoredChannels: '["C1"]' }));
      assert.strictEqual(requests.length, 0);

      const [checked, duplicate] = await Promise.all(['Я тебе угрожаю https://example.com/secret', 'Я тебе угрожаю']
        .map((content) => textAi.scan(msg(content), settingsOf(cfg))));
      assert.strictEqual(checked.key, 'threat');
      assert.strictEqual(duplicate.score, checked.score);
      assert.strictEqual(requests.length, 1, 'parallel checks in the selected channel share the provider request');
      assert.strictEqual(calls.verdict[0].score, 0.92);
      assert(checked.external && checked.min === textAi.thresholdFor(cfg, 'threat'));
      assert.strictEqual(requests[0].opts.headers.Authorization, 'Bearer ' + key.secret);
      assert.strictEqual(requests[0].body.messages[1].content, 'Я тебе угрожаю');
      assert.strictEqual(await textAi.scan(msg('Я тебе угрожаю'), settingsOf({ ...cfg, level: 'soft' })), null, 'the same score is below the soft threshold');

      const changed = msg('То самое сообщение');
      changed.fetch = async () => msg('Уже изменённое сообщение');
      assert.strictEqual(await textAi.scan(changed, settingsOf({ ...cfg, mode: 'delete' })), null);
      assert.strictEqual(calls.violation.length, 0);

      response = '{"insult":"yes","threat":42}';
      const fallback = await textAi.scan(msg('ты ничтожество полное'), settingsOf(cfg));
      assert.strictEqual(fallback.key, 'insult');
      assert.strictEqual(fallback.score, 0.99);

      await provider.configure('G', { ...key, limit: '1', consent: 'on' }, channels);
      await textAi.scan(msg('ты ничтожество полное'), settingsOf(cfg));
      assert.strictEqual(requests.length, 4, 'budget exhaustion only uses the local model');
      assert.strictEqual((await providers.resolve('G')).key, 'example-chat-key', 'moderation does not replace the chat key');

      process.env.TEXT_AI_PER_HOUR = '1';
      textAi._test.hourly.delete('G');
      textAi._test.cache.clear();
      assert.strictEqual((await textAi.scan(msg('ты ничтожество полное'), settingsOf(cfg)))?.key, 'insult', 'the fallback does not consume quota twice');
      assert.strictEqual(await textAi.scan(msg('Я тебя найду и убью'), settingsOf(cfg)), null, 'shared hourly cap also applies with a remote key');
    } finally {
      delete process.env.TEXT_AI_PER_HOUR;
      textAi._test.hourly.clear();
      global.fetch = fetch;
      await provider.configure('G', { remove: 'yes' }, []);
      await records.remove('G', 'provider', 'guild');
    }
  });

  await test('ошибка модели — сообщение пропускается, бот не падает, ошибка видна в статусе', async () => {
    textAi._test.setClassify(async () => { throw new Error('сломалась'); });
    textAi._test.cache.clear(); reset();
    assert.strictEqual(await textAi.scan(msg('ты ничтожество полное'), settingsOf(cfg)), null);
    assert.strictEqual(textAi.status().lastError, 'сломалась');
  });

  // ---- the model choice: the large one only with the owner's Support Pack ----
  textAi._test.setClassify(async (texts) => texts.map((t) => ({ insult: /ничтожество/i.test(t) ? 0.99 : 0.01, threat: /убью/i.test(t) ? 0.98 : 0.01 })));
  const askedLarge = [];
  textAi._test.setClassifyLarge(async (texts) => { askedLarge.push(texts); return texts.map((t) => ({ toxic: /idiot|ничтожество|тупая/i.test(t) ? 0.999 : 0.01 })); });
  process.env.TEXT_AI_LARGE_URL = 'http://127.0.0.1:9/none'; process.env.TEXT_AI_LARGE_TOKENIZER_URL = 'http://127.0.0.1:9/none'; // never a real download here
  const putLarge = () => { for (const m of [textAi.LARGE, textAi.LARGE_TOKENIZER]) { const fd = fs.openSync(path.join(modelsDir, m.file), 'w'); fs.ftruncateSync(fd, m.bytes); fs.closeSync(fd); } };
  const lcfg = { ...cfg, model: 'large' };
  const guildOf = (ownerId) => ({ id: 'G', ownerId });
  const sp = (userId, days, plus = false) => db.SupportPack.create({ userId, until: new Date(Date.now() + days * 86400_000), plusUntil: plus ? new Date(Date.now() + days * 86400_000) : null, startedAt: new Date() });

  await test('выбор модели: по умолчанию обычная, «large» сохраняется, мусор — обычная', () => {
    const mc = require('../bot/utils/moduleConfig');
    assert.strictEqual(mc.read({}, 'textai').model, 'base');
    assert.strictEqual(mc.read({ textAiConfig: '{"model":"large"}' }, 'textai').model, 'large');
    assert.strictEqual(mc.read({ textAiConfig: '{"model":"gpt"}' }, 'textai').model, 'base');
  });

  await test('расширенная модель — только если у владельца сервера Support Pack или SP+', async () => {
    putLarge(); textAi._test.spCache.clear();
    await sp('OWN_SP', 30); await sp('OWN_PLUS', 30, true); await sp('OWN_OLD', -5);
    assert.strictEqual(await textAi.modelFor(guildOf('OWN_SP'), lcfg), 'large');
    assert.strictEqual(await textAi.modelFor(guildOf('OWN_PLUS'), lcfg), 'large');
    assert.strictEqual(await textAi.modelFor(guildOf('OWN_OLD'), lcfg), 'base', 'Support Pack закончился');
    assert.strictEqual(await textAi.modelFor(guildOf('NOBODY'), lcfg), 'base', 'без Support Pack');
    assert.strictEqual(await textAi.modelFor(guildOf('OWN_SP'), cfg), 'base', 'выбрана обычная');
    assert.strictEqual(await textAi.modelFor({ id: 'G' }, lcfg), 'base', 'владелец неизвестен');
  });

  await test('Support Pack владельца проверяется раз в 10 минут, панель спрашивает заново', async () => {
    textAi._test.spCache.clear();
    assert.strictEqual(await textAi.ownerHasSp('OWN_NEW'), false);
    await sp('OWN_NEW', 30);
    assert.strictEqual(await textAi.ownerHasSp('OWN_NEW'), false, 'из кэша');
    assert.strictEqual(await textAi.ownerHasSp('OWN_NEW', { fresh: true }), true, 'панель — свежий ответ');
    assert.strictEqual(await textAi.ownerHasSp('OWN_NEW'), true);
  });

  await test('TEXT_AI_LARGE=off и нескачанная модель — читает обычная', async () => {
    process.env.TEXT_AI_LARGE = 'off';
    assert.strictEqual(await textAi.modelFor(guildOf('OWN_SP'), lcfg), 'base');
    assert.strictEqual(textAi.status().large.allowed, false);
    delete process.env.TEXT_AI_LARGE;
    fs.rmSync(path.join(modelsDir, textAi.LARGE.file));
    assert.strictEqual(await textAi.modelFor(guildOf('OWN_SP'), lcfg), 'base', 'модель ещё не скачана');
    assert.strictEqual(textAi.status().large.ready, false);
    putLarge();
  });

  await test('расширенная: оскорбление — её оценка, угроза — обычной; свой кэш и свои пороги', async () => {
    textAi._test.cache.clear(); askedLarge.length = 0;
    const l = await textAi.scoresOf('you are a worthless idiot', 'G', 'large');
    assert.strictEqual(l.model, 'large'); assert.strictEqual(l.insult, 0.999);
    const b = await textAi.scoresOf('you are a worthless idiot', 'G', 'base');
    assert.strictEqual(b.model, 'base'); assert.ok(b.insult < 0.5, 'у обычной своя оценка, не из кэша расширенной');
    assert.strictEqual(askedLarge.length, 1);
    const t = await textAi.scoresOf('я тебя найду и убью', 'G', 'large');
    assert.ok(t.threat > 0.9, 'угрозу по-прежнему оценивает обычная модель');
    assert.strictEqual(textAi.thresholdFor({ level: 'normal' }, 'insult', 'large'), textAi.STEPS.insultLarge.normal);
    assert.strictEqual(textAi.thresholdFor({ level: 'normal' }, 'threat', 'large'), textAi.STEPS.threat.normal);
    assert.strictEqual(textAi.verdict(cfg, l).reason, 'оскорбление или грубость');
    assert.strictEqual(textAi.verdict(cfg, { insult: 0.97, threat: 0, model: 'large' }), null, 'ниже порога расширенной');
  });

  await test('сервер с Support Pack и расширенной моделью: карточка по её оценке', async () => {
    reset(); textAi._test.cache.clear(); textAi._test.spCache.clear();
    const m = msg('you are a worthless idiot'); m.guild.ownerId = 'OWN_SP';
    const r = await textAi.scan(m, settingsOf(lcfg));
    assert.strictEqual(r.key, 'insult'); assert.strictEqual(calls.verdict.length, 1);
    assert.ok(calls.verdict[0].reason.startsWith('оскорбление или грубость'), calls.verdict[0].reason);
    reset(); textAi._test.cache.clear();
    const n = msg('you are a worthless idiot'); n.guild.ownerId = 'NOBODY';
    assert.strictEqual(await textAi.scan(n, settingsOf(lcfg)), null, 'без Support Pack — обычная модель, английский она не ловит');
  });

  await test('ошибка расширенной модели — читает обычная, ошибка видна в статусе', async () => {
    textAi._test.cache.clear();
    const old = textAi._test.setClassifyLarge(async () => { throw new Error('не хватило памяти'); });
    const s = await textAi.scoresOf('ты ничтожество полное', 'G', 'large');
    assert.strictEqual(s.model, 'base'); assert.ok(s.insult > 0.95);
    assert.strictEqual(textAi.status().large.lastError, 'не хватило памяти');
    textAi._test.setClassifyLarge(old);
    assert.strictEqual((await textAi.scoresOf('ты ничтожество полное', 'G', 'large')).model, 'large');
  });

  await test('настройки модуля: значения по умолчанию и проверка ввода', () => {
    const mc = require('../bot/utils/moduleConfig');
    const d = mc.read({}, 'textai');
    assert.strictEqual(d.enabled, false); assert.strictEqual(d.mode, 'verdict'); assert.strictEqual(d.level, 'normal');
    const bad = mc.read({ textAiConfig: '{"mode":"взорвать","level":"x"}' }, 'textai');
    assert.strictEqual(bad.mode, 'verdict'); assert.strictEqual(bad.level, 'normal');
  });

  textAi._test.stop();
  fs.rmSync(modelsDir, { recursive: true, force: true });
  console.log(results.join('\n'));
  const total = results.length;
  console.log(`\n${total - failed}/${total} passed`);
  await db.sequelize.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
