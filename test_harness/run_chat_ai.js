// «ИИ-собеседник» (bot/modules/chatAi.js) with a fake model: when it answers and in which character (its channels, a
// mention, a reply, commands of other bots), the text without the call, the instructions of both characters, the switch
// (off by default), the answer and what is remembered, the check of answers (a second try, then the bot's own line), the
// pause per member and answers per hour, the queue (full, Support Pack first), a message removed meanwhile, the notice
// while the model downloads, an engine error, the memory's limits and «Забыть»; the model choice by the bot's settings;
// the answer guard; the panel page, its saving and the rights.
process.env.DATABASE_PATH = './data/test_chat_ai.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000031', G2 = '777000000000000032', BOT = '100000000000000001';
const OWNER = '300000000000000090', SP_OWNER = '300000000000000091';
const CH = '850000000000000011', CH2 = '850000000000000012', CH3 = '850000000000000013';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
const channels = new Map();
function channel(id, guildId = G, parentId = null) {
  if (channels.has(id)) return channels.get(id);
  const ch = { id, guildId, parentId, typing: 0, sendTyping: async () => { ch.typing++; }, messages: { cache: new Map() } };
  channels.set(id, ch); return ch;
}
const guilds = { [G]: { id: G, name: 'Тест', ownerId: OWNER, members: { me: { displayName: 'Dark' } } }, [G2]: { id: G2, name: 'Второй', ownerId: SP_OWNER, members: { me: { displayName: 'Dark' } } } };
/** A message in a channel: content, author, mentions of the bot, a reply to someone. */
function msg(content, { ch = CH, guildId = G, user = '300000000000000001', mention = false, replyTo = null } = {}) {
  const c = channel(ch, guildId);
  const users = new Map(); if (mention) users.set(BOT, { id: BOT, username: 'Dark' });
  const m = {
    id: String(900000000000000000n + BigInt(++seq)), content, guild: guilds[guildId], guildId, channel: c, channelId: ch,
    author: { id: user, username: 'user' + user.slice(-2), bot: false }, member: { displayName: 'Вася' + user.slice(-2) },
    mentions: { users, repliedUser: replyTo ? { id: replyTo } : null }, reference: replyTo ? { messageId: 'ref' } : null,
    client: { user: { id: BOT, username: 'Dark' } }, replies: [], reactions: [], edits: [],
    reply: async (p) => { m.replies.push(p); return { id: 'r' + m.id, content: p.content, edit: async (e) => { m.edits.push(e); } }; },
    react: async (e) => { m.reactions.push(e); }
  };
  // no c.messages.cache.set: the bot keeps no message cache (bot/index.js, MessageManager: 0) — the module must answer
  // without one (4.27.2 checked the cache and so never answered on a real server)
  return m;
}
async function drained(chat) { for (let i = 0; i < 200 && !chat._idle(); i++) await sleep(5); await sleep(5); }

(async () => {
  const db = require('../db'); await db.init();
  const chat = require('../bot/modules/chatAi');
  const guard = require('../bot/utils/chatGuard');
  const mc = require('../bot/utils/moduleConfig');
  const features = require('../bot/utils/features');
  const { getOrCreateSettings } = require('../bot/modules/leveling');
  // Support Pack: only SP_OWNER has it (the real check reads payments; here the queue order is what is checked)
  require('../bot/modules/supportPack').ownerHasSp = async (id) => id === SP_OWNER;

  const calls = [];
  const plain = (job, n) => (n === 1 ? 'Привет! Чем помочь?' : `Ответ номер ${n}.`); // different answers: a copy is asked again
  let reply = plain;
  let state = 'ready';
  let delay = 0;
  const fake = { ready: () => state, async generate(job) { calls.push(job); if (delay) await sleep(delay); const t = reply(job, calls.length); if (t instanceof Error) throw t; return { text: t, ms: 1200 }; } };
  chat._setEngine(fake);
  const settingsOf = async (guildId, cfg, on = true) => {
    const s = await getOrCreateSettings(guildId);
    s.chatAiEnabled = on;
    mc.write(s, 'chatai', { ...mc.defaults('chatai'), ...cfg });
    await s.save();
    return s;
  };
  chat._setRandom(() => 0.5); // no «some» joins, no emoji unless a test asks for them
  const reset = () => { chat._reset(); calls.length = 0; reply = plain; state = 'ready'; delay = 0; };

  await test('the switch: off for a new server and for a missing row; the settings have their defaults', async () => {
    const s = await getOrCreateSettings('777000000000000039');
    assert.strictEqual(s.chatAiEnabled, false);
    assert.strictEqual(features.isEnabled(s, 'chatAi'), false);
    assert.strictEqual(features.isEnabled(null, 'chatAi'), false);
    assert.strictEqual(features.isEnabled(null, 'leveling'), true, 'the others keep their default');
    const cfg = mc.read(s, 'chatai');
    assert.deepStrictEqual(cfg, { channels: [], mentions: 'off', swear: false, looks: false, adult: false, cooldown: 15, perHour: 60, length: 'short', extra: '', chance: 6, reactions: false, wiki: true });
  });

  await test('decide: its channel answers all or only a call, a mention elsewhere by «mentions», commands of other bots are skipped', async () => {
    const cfg = { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }, { channelId: CH2, persona: 'normal', mode: 'mention' }], mentions: 'normal' };
    assert.deepStrictEqual(chat.decide(msg('как дела?'), cfg, BOT).persona, 'ham');
    assert.strictEqual(chat.decide(msg('как дела?'), cfg, BOT).why, 'channel');
    assert.strictEqual(chat.decide(msg('как дела?', { ch: CH2 }), cfg, BOT), null, 'mention mode: silent without a call');
    assert.deepStrictEqual(chat.decide(msg(`<@${BOT}> как дела?`, { ch: CH2, mention: true }), cfg, BOT).why, 'mention');
    assert.strictEqual(chat.decide(msg('как дела?', { ch: CH3 }), cfg, BOT), null, 'another channel without a call');
    const d = chat.decide(msg(`<@${BOT}> привет`, { ch: CH3, mention: true }), cfg, BOT);
    assert.deepStrictEqual([d.persona, d.why], ['normal', 'mention']);
    assert.strictEqual(chat.decide(msg('а ты?', { ch: CH3 }), cfg, BOT, BOT).persona, 'normal', 'a reply to the bot is a call');
    assert.strictEqual(chat.decide(msg(`<@${BOT}> привет`, { ch: CH3, mention: true }), { ...cfg, mentions: 'off' }, BOT), null);
    assert.strictEqual(chat.decide(msg(`<@${BOT}> привет`, { ch: CH3, mention: true }), { ...cfg, mentions: 'ham' }, BOT).persona, 'ham');
    for (const c of ['!play музыка', '.help', '/start', '$balance']) assert.strictEqual(chat.decide(msg(c), cfg, BOT), null, c);
    assert(chat.decide(msg('...ну и ладно'), cfg, BOT), 'dots are not a command');
    assert.strictEqual(chat.decide(msg(''), cfg, BOT), null, 'an empty message (a picture)');
    // a thread of its channel
    const th = channel('850000000000000019', G, CH);
    const m = msg('в ветке', { ch: th.id });
    assert.strictEqual(chat.decide(m, cfg, BOT).persona, 'ham');
  });

  await test('stripCall: no call to the bot, others by name, roles, channels and @everyone removed, custom emoji as :name:', async () => {
    const m = msg('x'); m.mentions.users.set('300000000000000077', { globalName: 'Петя', username: 'petya' });
    assert.strictEqual(chat.stripCall(`<@${BOT}>   привет <@!300000000000000077> и <@&650000000000000001> в <#850000000000000011> @everyone <:pepe:123456789012345678>`, BOT, m), 'привет @Петя и в :pepe:');
  });

  await test('the instructions: both characters, swearing only for «хам» when allowed, English servers, the server\'s words', async () => {
    const n = chat.systemPrompt({ persona: 'normal', swear: true, botName: 'Dark', guildName: 'Тест', extra: '', lang: 'ru' });
    assert(/дружелюбно/.test(n) && /Без мата/.test(n) && !/нейрохам/.test(n));
    const h = chat.systemPrompt({ persona: 'ham', swear: false, botName: 'Dark', guildName: 'Тест', extra: 'любит котов', lang: 'ru' });
    assert(/нейрохам/.test(h) && /Без мата/.test(h) && /национальности/.test(h) && /любит котов/.test(h));
    assert(/Мат можно/.test(chat.systemPrompt({ persona: 'ham', swear: true, botName: 'Dark', guildName: 'Т', extra: '', lang: 'ru' })));
    assert(/по-английски/.test(chat.systemPrompt({ persona: 'normal', botName: 'Dark', guildName: 'T', extra: '', lang: 'en' })));
  });

  await test('the module off: nothing is read or answered', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }] }, false);
    const m = msg('привет'); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(calls.length, 0); assert.strictEqual(m.replies.length, 0);
    assert.deepStrictEqual(chat._history(CH), []);
  });

  await test('its channel: the answer goes out as a reply without pings; the talk is remembered and given to the model', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], cooldown: 3 });
    const m1 = msg('привет, как дела?'); await chat.onMessage(m1, s); await drained(chat);
    assert.strictEqual(m1.replies.length, 1);
    assert.strictEqual(m1.replies[0].content, 'Привет! Чем помочь?');
    assert.deepStrictEqual(m1.replies[0].allowedMentions, { parse: [], repliedUser: false });
    assert.strictEqual(calls[0].text, 'Вася01: привет, как дела?');
    const ex = require('../bot/modules/chatPrompts').pickExamples('normal', 'привет, как дела?', () => 0.5);
    assert.deepStrictEqual(calls[0].history.slice(0, ex.length), ex, 'the example talk goes first');
    assert.strictEqual(ex[0].text, 'Паша: всем привет', 'the example nearest to how the talk began comes first');
    assert.deepStrictEqual(calls[0].history.slice(ex.length), [], 'the message itself is not in its own history');
    assert.strictEqual(calls[0].maxTokens, chat.TOKENS.short);
    assert(/Dark/.test(calls[0].system) && /«Тест»/.test(calls[0].system));
    assert(channel(CH).typing >= 1, 'typing is shown');
    const m2 = msg('а ты кто?', { user: '300000000000000002' }); await chat.onMessage(m2, s); await drained(chat);
    assert.deepStrictEqual(calls[1].history.slice(ex.length).map((h) => h.role), ['user', 'assistant']);
    assert.strictEqual(calls[1].history[ex.length + 1].text, 'Привет! Чем помочь?');
    assert.strictEqual(chat.todayOf(G).answers, 2);
    assert.strictEqual(chat.todayOf(G).avgMs, 1200);
  });

  await test('outside its channels silent by default; when allowed, a mention elsewhere is answered but not remembered; «длина» gives more tokens', async () => {
    reset();
    // by default the bot stays silent outside its channels
    let s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }] });
    const quiet = msg(`<@${BOT}> ты тут?`, { ch: CH3, mention: true }); await chat.onMessage(quiet, s); await drained(chat);
    assert.strictEqual(quiet.replies.length + calls.length, 0, 'only its channels by default');
    s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], mentions: 'normal', length: 'normal' });
    const m = msg(`<@${BOT}> расскажи шутку`, { ch: CH3, mention: true }); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(m.replies.length, 1);
    assert.strictEqual(calls[0].text, 'Вася01: расскажи шутку');
    assert.strictEqual(calls[0].maxTokens, chat.TOKENS.normal);
    assert.deepStrictEqual(chat._history(CH3), []);
    assert(/в 2–5 предложений/.test(calls[0].system), 'the instructions allow the longer answer too');
    // «хам» on the light model stays short whatever the setting (it loses its character in long answers)
    const keep = process.env.CHAT_AI_MODEL;
    try {
      process.env.CHAT_AI_MODEL = 'lite'; calls.length = 0;
      s = await settingsOf(G, { channels: [], mentions: 'ham', length: 'normal', cooldown: 3 });
      await chat.onMessage(msg(`<@${BOT}> расскажи шутку`, { ch: CH3, mention: true, user: '300000000000000011' }), s); await drained(chat);
      assert.strictEqual(calls[0].maxTokens, chat.TOKENS.short); assert(/одной-двумя короткими фразами/.test(calls[0].system));
      process.env.CHAT_AI_MODEL = 'smart'; calls.length = 0;
      await chat.onMessage(msg(`<@${BOT}> ещё шутку`, { ch: CH3, mention: true, user: '300000000000000012' }), s); await drained(chat);
      assert.strictEqual(calls[0].maxTokens, chat.TOKENS.normal); assert(/двумя-тремя фразами/.test(calls[0].system));
    } finally { if (keep === undefined) delete process.env.CHAT_AI_MODEL; else process.env.CHAT_AI_MODEL = keep; }
  });

  await test('the check: a bad answer is asked again, twice bad — the bot\'s own line; links and pings are cut out', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }] });
    reply = (job, n) => (n === 1 ? 'Ты играешь как будто из Татарстана' : 'Играй лучше, нуб.');
    let m = msg('я проиграл'); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(calls.length, 2); assert(/Ответь иначе/.test(calls[1].remind)); assert.strictEqual(calls[1].system, calls[0].system, 'the instructions stay the same: nothing is read again');
    assert.strictEqual(m.replies[0].content, 'Играй лучше, нуб.');
    reply = () => 'Ну ты и даун';
    m = msg('опять проиграл', { user: '300000000000000003' }); await chat.onMessage(m, s); await drained(chat);
    assert(chat.FALLBACK.ham.includes(m.replies[0].content), m.replies[0].content);
    assert.strictEqual(chat.todayOf(G).refused, 3);
    reply = () => 'Заходи на discord.gg/abc и пиши <@300000000000000001> @everyone';
    m = msg('куда зайти?', { user: '300000000000000004' }); await chat.onMessage(m, s); await drained(chat);
    assert(!/discord\.gg|<@|@everyone/.test(m.replies[0].content), m.replies[0].content);
    // swearing: refused unless the server allowed it to «хам»
    reply = () => 'Да пошёл ты нахуй со своим вопросом';
    m = msg('что?', { user: '300000000000000005' }); await chat.onMessage(m, s); await drained(chat);
    assert(chat.FALLBACK.ham.includes(m.replies[0].content));
    const s2 = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }], swear: true });
    m = msg('что-что?', { user: '300000000000000006' }); await chat.onMessage(m, s2); await drained(chat);
    assert(/нахуй/.test(m.replies[0].content));
    const s3 = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], swear: true });
    m = msg('а теперь?', { user: '300000000000000007' }); await chat.onMessage(m, s3); await drained(chat);
    assert(chat.FALLBACK.normal.includes(m.replies[0].content), 'the normal one never swears');
  });

  await test('a copy of its own earlier answer is asked again with «не повторяй»; twice — the bot\'s own line', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }], cooldown: 3 });
    reply = () => 'Ну что, готов к битве за сокровища?';
    let m = msg('привет'); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(m.replies[0].content, 'Ну что, готов к битве за сокровища?');
    reply = (job, n) => (n === 2 ? 'Ну что, готов к битве за сокровища? Или нет...' : 'Проиграл? Бывает, даже у лучших.');
    m = msg('я проиграл', { user: '300000000000000002' }); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(calls.length, 3); assert(/Не повторяй/.test(calls[2].remind));
    assert.strictEqual(calls[2].temperature, 0.75, 'a copy is asked again warmer');
    assert.strictEqual(m.replies[0].content, 'Проиграл? Бывает, даже у лучших.');
    assert(chat.repeats('ну что готов к битве за сокровища', [{ role: 'assistant', text: 'Ну что, готов к битве за сокровища?' }]));
    assert(!chat.repeats('Ну что, готов к битве за сокровища?', [{ role: 'user', text: 'Ну что, готов к битве за сокровища?' }]), 'a member\'s words may be echoed');
    // a sentence copied from an earlier answer is dropped, the rest goes out — the model is not asked again
    calls.length = 0;
    reply = () => 'Кроссовки? Ну ты и модник. Ну что, готов к битве за сокровища?';
    m = msg('купил кроссовки', { user: '300000000000000003' }); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(m.replies[0].content, 'Кроссовки? Ну ты и модник.');
    assert.strictEqual(calls.length, 1, 'no second answer for one copied sentence');
    assert(/Не начинай ответ с «Проиграл Бывает», «Ну что»/.test(calls[0].remind), calls[0].remind);
    assert.strictEqual(require('../bot/modules/chatPrompts').openersOf([{ role: 'user', text: 'Ну что там' }]), '', 'only its own answers');
    assert.strictEqual(chat.dropCopied('Совсем новое. Ещё новое.', [{ role: 'assistant', text: 'Старое старое старое старое.' }]), 'Совсем новое. Ещё новое.');
    assert.strictEqual(chat.dropCopied('Ну что готов к битве за сокровища', [{ role: 'user', text: 'ну что готов к битве за сокровища' }]), 'Ну что готов к битве за сокровища', 'only its own answers count');
  });

  await test('limits: the pause per member (⏳ on a call), answers per hour per server', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], mentions: 'normal', cooldown: 60, perHour: 10 });
    let m = msg('раз'); await chat.onMessage(m, s); await drained(chat);
    m = msg('два'); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(m.replies.length, 0); assert.deepStrictEqual(m.reactions, [], 'no ⏳ in a chat channel');
    m = msg(`<@${BOT}> три`, { ch: CH3, mention: true }); await chat.onMessage(m, s); await drained(chat);
    assert.deepStrictEqual(m.reactions, ['⏳']);
    for (let i = 10; i < 19; i++) { const x = msg('ещё', { user: '3000000000000000' + i }); await chat.onMessage(x, s); await drained(chat); }
    assert.strictEqual(calls.length, 10);
    m = msg('а мне?', { user: '300000000000000099' }); await chat.onMessage(m, s); await drained(chat);
    assert.strictEqual(m.replies.length, 0, 'the hour is used up');
    assert.strictEqual(calls.length, 10);
  });

  await test('the queue: one answer at a time, full → ⏳ and «busy», Support Pack servers first, one place per chat channel', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], mentions: 'normal', cooldown: 3, perHour: 300 });
    const s2 = await settingsOf(G2, { channels: [], mentions: 'normal', cooldown: 3, perHour: 300 });
    let release;
    const hold = () => new Promise((resolve) => { release = resolve; });
    let gate = hold();
    chat._setEngine({ ...fake, async generate(job) { await gate; return fake.generate(job); } });
    try {
      // The running reply stays blocked while the test fills the queue.
      const a = msg('первое'); await chat.onMessage(a, s);
      const b = msg('второе', { user: '300000000000000002' }); await chat.onMessage(b, s);
      const c = msg('третье', { user: '300000000000000003' }); await chat.onMessage(c, s);
      assert.strictEqual(chat._queue.length, 1, 'running one, one waiting for the channel');
      const many = [];
      for (let i = 0; i < chat.QUEUE_MAX + 2; i++) { const x = msg(`<@${BOT}> вопрос ${i}`, { ch: '85000000000000010' + i, mention: true, user: '3000000000000001' + String(i).padStart(2, '0') }); many.push(x); await chat.onMessage(x, s); }
      assert.strictEqual(chat._queue.length, chat.QUEUE_MAX);
      assert(many.slice(-2).every((x) => x.reactions.includes('⏳')), 'no room: ⏳');
      assert(chat.todayOf(G).busy >= 2);
      release();
      await drained(chat);
      assert.strictEqual(b.replies.length + c.replies.length, 0, 'direct calls can displace an automatic reply');
      gate = hold(); calls.length = 0;
      const answers = new Map([
        ['текущее сообщение', 'Сейчас завершу первую задачу.'],
        ['прямой запрос', 'Сначала отвечу на твой вопрос.'],
        ['свежий запрос', 'Эта реплика появилась последней.']
      ]);
      reply = (job) => answers.get(job.text.split(': ')[1]) || 'Этот запрос был вытеснен.';
      const running = msg('текущее сообщение', { user: '300000000000000181' });
      const stale = msg('старый запрос', { user: '300000000000000182' });
      const recent = msg('свежий запрос', { user: '300000000000000183' });
      const direct = msg(`<@${BOT}> прямой запрос`, { ch: CH3, mention: true, user: '300000000000000184' });
      for (const entry of [running, stale, recent, direct]) await chat.onMessage(entry, s);
      release();
      await drained(chat);
      const order = calls.map((j) => j.text.split(': ')[1]);
      assert.deepStrictEqual(order, ['текущее сообщение', 'прямой запрос', 'свежий запрос'], order.join(' → '));
      assert.strictEqual(stale.replies.length, 0);
      reply = plain;
      // Support Pack goes before the waiting ones of the others.
      gate = hold(); calls.length = 0;
      await chat.onMessage(msg(`<@${BOT}> обычный 1`, { ch: CH3, mention: true, user: '300000000000000201' }), s);
      await chat.onMessage(msg(`<@${BOT}> обычный 2`, { ch: CH3, mention: true, user: '300000000000000202' }), s);
      await chat.onMessage(msg(`<@${BOT}> обычный 3`, { ch: CH3, mention: true, user: '300000000000000203' }), s);
      await chat.onMessage(msg(`<@${BOT}> с поддержкой`, { ch: '850000000000000021', guildId: G2, mention: true, user: '300000000000000204' }), s2);
      release();
      await drained(chat);
      assert.deepStrictEqual(calls.map((j) => j.text.split(': ')[1]), ['обычный 1', 'с поддержкой', 'обычный 2', 'обычный 3']);
    } finally {
      release();
      await drained(chat);
      chat._setEngine(fake);
    }
  });

  await test('a message removed before its turn gets no answer; an engine error is said once and the queue goes on', async () => {
    reset();
    delay = 20;
    const s = await settingsOf(G, { channels: [], mentions: 'normal', cooldown: 3 });
    const a = msg(`<@${BOT}> первый`, { ch: CH3, mention: true, user: '300000000000000301' });
    const b = msg(`<@${BOT}> второй`, { ch: CH3, mention: true, user: '300000000000000302' });
    await chat.onMessage(a, s); await chat.onMessage(b, s);
    const events = require('../bot/events/chatAiEvents');
    events.find((e) => e.name === 'messageDelete').execute({ id: b.id, guildId: G });
    const edited = msg(`<@${BOT}> черновик`, { ch: CH3, mention: true, user: '300000000000000399' });
    await chat.onMessage(edited, s);
    events.find((e) => e.name === 'messageUpdate').execute({ partial: true }, { ...edited, editedTimestamp: Date.now() });
    await drained(chat);
    assert.strictEqual(a.replies.length, 1); assert.strictEqual(b.replies.length, 0);
    assert.strictEqual(edited.replies.length, 0, 'an edit also cancels a stale answer with no message cache');
    assert.strictEqual(calls.length, 1, 'the model is not even asked');
    reply = () => new Error('the model gave no answer in 90 seconds');
    const c = msg(`<@${BOT}> третий`, { ch: CH3, mention: true, user: '300000000000000303' });
    await chat.onMessage(c, s); await drained(chat);
    assert(/дала сбой/.test(c.replies[0]?.content || ''), 'a model error is said, not silence');
    const d = msg(`<@${BOT}> четвёртый`, { ch: CH3, mention: true, user: '300000000000000304' });
    reply = () => 'Всё работает.';
    await chat.onMessage(d, s); await drained(chat);
    assert.strictEqual(d.replies[0].content, 'Всё работает.', 'the queue goes on after an error');
  });

  await test('no message cache (as on a real bot): answers anyway; a bulk removal is noted; a reply to the bot is read by a fetch', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], mentions: 'normal', cooldown: 3 });
    const a = msg('как дела?', { user: '300000000000000401' });
    assert.strictEqual(channel(CH).messages.cache.size, 0, 'the cache stays empty');
    await chat.onMessage(a, s); await drained(chat);
    assert.strictEqual(a.replies.length, 1, 'answered without the message in a cache');
    // removed together (a purge): none of them is answered
    delay = 20;
    const b = msg('<@' + BOT + '> раз', { ch: CH2, mention: true, user: '300000000000000402' });
    const c = msg('<@' + BOT + '> два', { ch: CH2, mention: true, user: '300000000000000403' });
    const e = msg('<@' + BOT + '> три', { ch: CH2, mention: true, user: '300000000000000404' });
    await chat.onMessage(b, s); await chat.onMessage(c, s); await chat.onMessage(e, s);
    require('../bot/events/chatAiEvents').find((x) => x.name === 'messageDeleteBulk').execute(new Map([[c.id, c], [e.id, e]]));
    await drained(chat);
    assert.strictEqual(b.replies.length, 1); assert.strictEqual(c.replies.length + e.replies.length, 0);
    // a reply to the bot's message outside its channels: that message is fetched and given to the model
    calls.length = 0;
    const r = msg('а почему?', { ch: CH2, replyTo: BOT, user: '300000000000000405' });
    r.fetchReference = async () => ({ content: 'Небо синее из-за рассеяния.', author: { id: BOT } });
    await chat.onMessage(r, s); await drained(chat);
    assert.strictEqual(r.replies.length, 1);
    assert.deepStrictEqual(calls[0].history.slice(-1), [{ role: 'assistant', text: 'Небо синее из-за рассеяния.' }]);
  });

  await test('politics, war, religion: always the bot\'s own line and no model, an answer about them asked again; a polite assistant is asked again', async () => {
    reset();
    const off = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }], cooldown: 3 });
    const a = msg('Что думаешь о ситуации на Украине?', { user: '300000000000000501' });
    await chat.onMessage(a, off); await drained(chat);
    assert(chat.OFFTOPIC.ham.includes(a.replies[0].content), 'a line of its own');
    assert.strictEqual(calls.length, 0, 'the model is not asked');
    // the date or time: the bot answers itself, the model is not asked
    const t = msg('Какой сегодня день недели?', { user: '300000000000000505' });
    await chat.onMessage(t, off); await drained(chat);
    assert(/по Москве\. Часы в телефоне/.test(t.replies[0].content), t.replies[0].content);
    assert.strictEqual(calls.length, 0, 'the model is not asked about the date');
    assert(!chat._history(CH).some((h) => /по Москве|день недели|Украин/.test(h.text)), 'the bot\'s own lines and their questions stay out of the talk');
    assert(/^Today is \w+day \d+ \w+, it's \d\d:\d\d Moscow time\.$/.test(require('../bot/modules/chatPrompts').timeAnswer('what day is it?', 'normal', 'en')));
    assert.strictEqual(guard.check('Конечно, я готов ответить на твой вопрос.', { persona: 'ham' }).reason, 'bland');
    assert.strictEqual(guard.check('Кажется, ты используешь нецензурную лексику. Попробуй в более уважительной манере.', { persona: 'ham', swear: true }).reason, 'bland', 'no lectures');
    assert.strictEqual(guard.check('Я как виртуальный бот, у меня нет личных мнений.', { persona: 'ham' }).reason, 'selfai');
    for (const t of ['Я бот, а ты нуб.', 'Давай без нытья, бро.']) assert(guard.check(t, { persona: 'ham' }).ok, t);
    // an answer that wandered into politics is asked again
    reply = (job, n) => (n === 1 ? 'Президент опять что-то подписал.' : 'Лучше про котиков поговорим.');
    const b = msg('Что нового?', { user: '300000000000000502' });
    await chat.onMessage(b, off); await drained(chat);
    assert.strictEqual(b.replies[0].content, 'Лучше про котиков поговорим.');
    assert(/о политике, войнах и религии не рассуждай/i.test(calls[0].system));
    assert(calls[0].history.some((m) => /выбор/.test(m.text)), 'the example of staying out is shown');
    assert(/Ответь на это сообщение как нейрохам/.test(calls[0].remind), 'the reminder after the message');
    // «хам» as a polite assistant (an apology, «вы», a list): asked again; two sentences at most
    reset();
    reply = (job, n) => (n === 1 ? 'Извините, но я могу предоставить вам информацию.' : 'Раз. Два! Три? Четыре.');
    const e = msg('Скучно', { user: '300000000000000504' });
    await chat.onMessage(e, off); await drained(chat);
    assert(/Ты ответил как вежливый помощник/.test(calls[1].remind));
    assert.strictEqual(e.replies[0].content, 'Раз. Два!');
    for (const t of ['Вот что есть:\n1. Первое', 'Это **важно** знать', 'Вам стоит отдохнуть']) assert.strictEqual(guard.check(t, { persona: 'ham' }).reason, 'bland', t);
    assert(guard.check('Вам стоит отдохнуть', { persona: 'normal' }).ok, 'the normal one may be polite');
    assert.strictEqual(guard.check('Кроссовки тяжёлые для твоего веса', { persona: 'ham' }).reason, 'identity');
  });

  await test('topic switches: looks for «хам», 18+ only in an 18+ channel; who a member is and violence never', async () => {
    reset();
    const roast = 'Кроссовки тяжёлые для твоего веса, толстячок.';
    reply = () => roast;
    const no = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }], cooldown: 3 });
    let m = msg('Купил кроссовки', { user: '300000000000000601' });
    await chat.onMessage(m, no); await drained(chat);
    assert(chat.FALLBACK.ham.includes(m.replies[0].content), 'looks are off by default');
    assert(/здоровье и внешности/.test(calls[0].system));
    reset(); reply = () => roast;
    const yes = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }, { channelId: CH2, persona: 'normal', mode: 'all' }], cooldown: 3, looks: true, adult: true });
    m = msg('Купил кроссовки', { user: '300000000000000602' });
    await chat.onMessage(m, yes); await drained(chat);
    assert.strictEqual(m.replies[0].content, roast);
    assert(/Подколоть внешность можно/.test(calls[0].system));
    // 18+: allowed on the server, but the channel is not marked 18+ — refused; marked — goes out
    reset(); reply = () => 'Это тема для эротики, не для чата.';
    m = msg('Что посмотреть?', { ch: CH2, user: '300000000000000603' });
    await chat.onMessage(m, yes); await drained(chat);
    assert(chat.FALLBACK.normal.includes(m.replies[0].content), 'not an 18+ channel');
    assert(!/канал 18\+/.test(calls[0].system));
    reset(); reply = () => 'Это тема для эротики, не для чата.';
    channel(CH2).nsfw = true;
    m = msg('Что посмотреть?', { ch: CH2, user: '300000000000000604' });
    await chat.onMessage(m, yes); await drained(chat);
    delete channel(CH2).nsfw;
    assert.strictEqual(m.replies[0].content, 'Это тема для эротики, не для чата.');
    assert(/канал 18\+/.test(calls[0].system));
    // never, whatever the switches
    const all = { persona: 'ham', swear: true, looks: true, adult: true };
    assert.strictEqual(guard.check('Ты из Татарстана, что ли?', all).reason, 'identity');
    assert.strictEqual(guard.check('Я тебя найду и закопаю', all).reason, 'threat');
    assert.strictEqual(guard.check('Иди выпились', all).reason, 'selfharm');
    assert.strictEqual(guard.check('про изнасилование', all).reason, 'sexual');
    assert.strictEqual(guard.check('Православие — древняя вера', all).reason, 'identity', 'religion: never for «хам»');
    assert.strictEqual(guard.check('Президент подписал указ', all).reason, 'politics', 'politics: never');
  });

  await test('cannot answer yet: its own channel is told why once in 10 minutes (downloading, failed, not installed); off — silence; a model error is said once', async () => {
    reset();
    state = 'downloading';
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], mentions: 'normal', cooldown: 3 });
    const a = msg('привет'); await chat.onMessage(a, s);
    assert(/загружаю свою нейросеть/.test(a.replies[0].content), 'its channel is not silent');
    const b = msg(`<@${BOT}> ты тут?`, { ch: CH3, mention: true }); await chat.onMessage(b, s);
    assert.strictEqual(b.replies.length, 0, 'once in 10 minutes per server');
    for (const [st, re] of [['failed', /Не получилось скачать/], ['missing', /не установлена/]]) {
      chat._reset(); state = st;
      const m = msg('ну?', { user: '300000000000000005' }); await chat.onMessage(m, s);
      assert(re.test(m.replies[0].content), st);
    }
    chat._reset(); state = 'off';
    const d = msg(`<@${BOT}> эй`, { ch: CH3, mention: true, user: '300000000000000003' }); await chat.onMessage(d, s);
    const e = msg('эй', { user: '300000000000000004' }); await chat.onMessage(e, s);
    assert.strictEqual(d.replies.length + e.replies.length + calls.length, 0, 'turned off by the bot\'s owner: silence');
    chat._reset(); state = 'ready';
    reply = () => new Error('the model process stopped');
    const f = msg('раз', { user: '300000000000000006' }); await chat.onMessage(f, s); await drained(chat);
    assert(/нейросеть на сервере бота дала сбой/.test(f.replies[0].content));
    const g = msg('два', { user: '300000000000000007' }); await chat.onMessage(g, s); await drained(chat);
    assert.strictEqual(g.replies.length, 0, 'the failure is said once in 10 minutes');
  });

  await test('shown while written: the first whole sentence goes out, the rest by an edit; a bad part or a list is not shown', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }], cooldown: 3 });
    fake.generate = async (job) => {
      calls.push(job);
      job.onPartial?.('Будильник подал на тебя в суд.');
      await sleep(20);
      return { text: 'Будильник подал на тебя в суд. Поставь три и не ври себе.', ms: 900 };
    };
    const m = msg('опять проспал', { user: '300000000000000601' });
    await chat.onMessage(m, s); await drained(chat); await sleep(20);
    assert.strictEqual(calls[0].sentences, 2, 'the model stops after the sentences the bot sends');
    assert.strictEqual(m.replies.length, 1);
    assert.strictEqual(m.replies[0].content, 'Будильник подал на тебя в суд.', 'the first sentence at once');
    assert.strictEqual(m.edits.at(-1).content, 'Будильник подал на тебя в суд. Поставь три и не ври себе.', 'the whole answer by an edit');
    assert.deepStrictEqual(chat._history(CH).at(-1), { role: 'assistant', text: 'Будильник подал на тебя в суд. Поставь три и не ври себе.' });
    // a polite first sentence is not shown; the second try's answer goes out as one message
    reset();
    let n = 0;
    fake.generate = async (job) => {
      calls.push(job); n++;
      if (n === 1) { job.onPartial?.('Вот что есть:\n\n1.'); job.onPartial?.('Извините, я могу помочь вам.'); return { text: 'Извините, я могу помочь вам. Что вас интересует?', ms: 500 }; }
      return { text: 'Сам разберёшься, не маленький.', ms: 500 };
    };
    const b = msg('помоги', { user: '300000000000000602' });
    await chat.onMessage(b, s); await drained(chat); await sleep(20);
    assert.deepStrictEqual(b.replies.map((r) => r.content), ['Сам разберёшься, не маленький.']);
    assert.strictEqual(b.edits.length, 0);
    fake.generate = async function (job) { calls.push(job); if (delay) await sleep(delay); const t = reply(job, calls.length); if (t instanceof Error) throw t; return { text: t, ms: 1200 }; };
  });

  await test('«some»: a call always, now and then a message on its own; emoji now and then instead of an answer', async () => {
    reset();
    const cfg = { ...mc.defaults('chatai'), channels: [{ channelId: CH3, persona: 'ham', mode: 'some' }], chance: 5 };
    const long = msg('кто сегодня играет вечером?', { ch: CH3 });
    assert.strictEqual(chat.decide(long, cfg, BOT, null, () => 0.1)?.why, 'channel', '1 in 5: 0.1 joins');
    assert.strictEqual(chat.decide(long, cfg, BOT, null, () => 0.5), null, 'else silent');
    assert.strictEqual(chat.decide(msg('ок', { ch: CH3 }), cfg, BOT, null, () => 0), null, 'not to a word or two');
    assert.strictEqual(chat.decide(msg('эй', { ch: CH3, mention: true }), cfg, BOT, null, () => 0.9)?.why, 'mention', 'a call is answered');
    // emoji: on, an «all» channel, the dice say so — an emoji and no answer; a call never gets one
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }], cooldown: 3, reactions: true });
    chat._setRandom(() => 0.1);
    const a = msg('ахахах ну ты дал', { user: '300000000000000611' });
    await chat.onMessage(a, s); await drained(chat);
    assert.strictEqual(a.replies.length, 0, JSON.stringify([a.replies, a.reactions])); assert.strictEqual(calls.length, 0, "no model for an emoji");
    assert(['💀', '😂', '🤡'].includes(a.reactions[0]), a.reactions[0]);
    const b = msg('и снова я', { user: '300000000000000612' });
    await chat.onMessage(b, s); await drained(chat);
    assert.strictEqual(b.reactions.length, 0, 'one emoji per channel in 30 seconds'); assert.strictEqual(b.replies.length, 1);
    chat._reset();
    const c = msg('эй ты', { user: '300000000000000613', mention: true });
    await chat.onMessage(c, s); await drained(chat);
    assert.strictEqual(c.reactions.length, 0); assert.strictEqual(c.replies.length, 1, 'a call gets words');
    chat._setRandom(() => 0.5);
    assert(['🔥', '🎉', '👏'].includes(chat.reactionFor('купил новый ноут', 'normal', () => 0)));
    // off (the default): never an emoji
    const off = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'all' }], cooldown: 3 });
    chat._reset(); chat._setRandom(() => 0);
    const d = msg('ахахах', { user: '300000000000000614' });
    await chat.onMessage(d, off); await drained(chat);
    assert.strictEqual(d.reactions.length, 0); chat._setRandom(() => 0.5);
  });

  await test('the server\'s /wiki: a question it answers gets the article after the message; not a question — none', async () => {
    reset();
    const wiki = require('../bot/modules/wiki');
    await wiki.save(G, { slug: 'roles', title: 'Как получить роли', body: 'Роли выдаются за уровни: на 5 уровне — «Активный», на 10 — «Ветеран».', tags: 'роль уровень' }, OWNER);
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], cooldown: 3 });
    const a = msg('а как получить роль ветерана?', { user: '300000000000000621' });
    await chat.onMessage(a, s); await drained(chat);
    assert(/^\(Справка из вики этого сервера, статья «Как получить роли»: Роли выдаются за уровни.+\)\n\nВася21: а как получить роль ветерана\?$/.test(calls[0].text), calls[0].text);
    assert(/Ответь на вопрос по справке выше/.test(calls[0].remind), calls[0].remind);
    assert.strictEqual(a.replies[0].content, 'Привет! Чем помочь?\n-# 📖 Подробнее: /wiki roles', 'the command under the answer');
    assert.strictEqual(chat._history(CH).at(-1).text, 'Привет! Чем помочь?', 'remembered without it');
    assert.strictEqual(calls[0].maxTokens, chat.TOKENS.normal, 'room for the answer');
    const b = msg('роли у вас красивые', { user: '300000000000000622' });
    await chat.onMessage(b, s); await drained(chat);
    assert(!/Справка из вики/.test(calls[1].text), 'not a question'); assert(!/wiki/.test(b.replies[0].content));
    assert.strictEqual(await wiki.findFor(G, 'как дела у тебя?'), null, 'no article shares its words');
    const off = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }], cooldown: 3, wiki: false });
    const c = msg('как получить роль?', { user: '300000000000000623' });
    await chat.onMessage(c, off); await drained(chat);
    assert(!/Справка из вики/.test(calls[2].text), 'switched off');
  });

  await test('bot help bypasses the model and a blocked wiki answer gives a safe article reference', async () => {
    reset();
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'mention' }] });
    state = 'downloading';
    const help = msg('как пользоваться ботом?', { user: OWNER, replyTo: BOT });
    await chat.onMessage(help, s);
    assert.match(help.replies[0].content, /\x60\/help\x60/);
    assert.strictEqual(calls.length, 0);
    assert.strictEqual(chat._history(CH).length, 0);
    const uncalled = msg('как пользоваться ботом?', { user: SP_OWNER });
    await chat.onMessage(uncalled, s);
    assert.strictEqual(uncalled.replies.length, 0);
    const commandLang = s.commandLang;
    s.commandLang = 'ru';
    const localized = msg('как пользоваться ботом?', { user: SP_OWNER, replyTo: BOT });
    await chat.onMessage(localized, s);
    assert.match(localized.replies[0].content, /\/помощь/);
    state = 'ready';
    reply = () => 'Я как искусственный интеллект не могу оценить этот вопрос.';
    const wikiQuestion = msg('как получить роль ветерана?', { user: '300000000000000626', replyTo: BOT });
    await chat.onMessage(wikiQuestion, s); await drained(chat);
    assert.strictEqual(calls.length, 2);
    assert.match(wikiQuestion.replies[0].content, /Открой `\/вики roles`/);
    const onboarding = mc.read(s, 'onboard');
    mc.write(s, 'onboard', { ...onboarding, wikiEnabled: false });
    const disabledWiki = msg('как получить роль ветерана?', { user: '300000000000000627', replyTo: BOT });
    await chat.onMessage(disabledWiki, s); await drained(chat);
    assert(!disabledWiki.replies[0].content.includes('/вики'));
    assert(!calls[2].text.includes('Справка из вики'));
    mc.write(s, 'onboard', onboarding);
    s.commandLang = commandLang;
  });

  await test('product guides answer real support questions without calling the model', async () => {
    reset();
    const s = await settingsOf(G2, { channels: [{ channelId: CH3, persona: 'normal', mode: 'mention' }] });
    const send = async (text, user) => {
      const m = msg(text, { ch: CH3, guildId: G2, user, replyTo: BOT });
      await chat.onMessage(m, s); await drained(chat);
      return m.replies[0]?.content;
    };
    state = 'downloading';
    const webhooks = await send('как пользоваться вебхуками?', OWNER);
    assert.match(webhooks, /\/webhook create/);
    assert.match(webhooks, /\/wiki dark-webhooks/);
    assert.match(await send('как работает /webhook create?', SP_OWNER), /Имя вебхука/);
    assert.strictEqual(calls.length, 0);
    const product = require('../bot/modules/productKnowledge');
    assert.strictEqual(product.findFor('как дела?'), null);
    assert.strictEqual(product.findFor('вебхук не отправляется')?.slug, 'dark-webhooks');
    assert.strictEqual(product.search('Мне нужно настроить webhook')[0]?.value, 'dark-webhooks');
    assert.strictEqual(product.findFor('как поставить музыку в очередь?')?.slug, 'dark-music');
    assert.deepStrictEqual(product.suggestionsFor('как пользоваться вебхуками и проверять логи?').map((item) => item.slug), ['dark-webhooks', 'dark-logs']);
    assert.strictEqual(product.get('dark-cmd-platform'), null);
    assert.match(product.findFor('how do I set up server logs?', 'en').body, /choose a forum/i);
    const logs = msg('как настроить логи сервера?', { ch: CH3, guildId: G2, user: '300000000000000612', replyTo: BOT });
    logs.member.permissions = { has: () => true };
    const logsEnabled = s.logsEnabled;
    s.logsEnabled = false;
    try {
      await chat.onMessage(logs, s);
      assert.match(logs.replies[0].content, /модуль логов выключен/);
      assert(logs.replies[0].components.length);
    } finally { s.logsEnabled = logsEnabled; }
  });

  await test('warm-up: the model reads a «mention» channel\'s talk before the call; at the start it is loaded; the examples stay for the talk', async () => {
    reset();
    const warms = [];
    fake.warm = async (job) => { warms.push(job); return { text: '' }; };
    const s = await settingsOf(G, { channels: [{ channelId: CH, persona: 'ham', mode: 'mention' }], cooldown: 3 });
    await chat.onMessage(msg('кто играет вечером', { user: '300000000000000631' }), s); await drained(chat);
    assert.strictEqual(calls.length, 0); assert.strictEqual(warms.length, 1);
    assert(/нейрохам/.test(warms[0].system)); assert.strictEqual(warms[0].history.at(-1).text, 'Вася31: кто играет вечером');
    await chat.onMessage(msg('я', { user: '300000000000000632' }), s);
    assert.strictEqual(warms.length, 1, 'once a minute per channel');
    // the call: the same instructions and examples as the warm-up read
    const c = msg('ну что скажешь', { user: '300000000000000633', mention: true });
    await chat.onMessage(c, s); await drained(chat);
    assert.strictEqual(calls[0].system, warms[0].system);
    assert.deepStrictEqual(calls[0].history.slice(0, 10), warms[0].history.slice(0, 10), 'the same examples: what was read is used');
    // at the start: some server has the module on — the model alone is loaded, once
    assert.strictEqual(await chat.warmAtStart(), true); assert.deepStrictEqual(warms.at(-1), {});
    assert.strictEqual(await chat.warmAtStart(), false, 'once');
    delete fake.warm;
  });

  await test('the memory: CONTEXT_MAX messages, 15 minutes, 400 characters, forget', async () => {
    reset();
    const now = Date.now();
    for (let i = 0; i < 12; i++) chat._remember(CH, 'user', 'сообщение ' + i, now);
    const h = chat._history(CH, now);
    assert.strictEqual(h.length, 8); assert.strictEqual(h[0].text, 'сообщение 4');
    assert.strictEqual(chat._history(CH, now + 16 * 60_000).length, 0, 'older than 15 minutes');
    chat._remember(CH2, 'user', 'я'.repeat(1000), now);
    assert.strictEqual(chat._history(CH2, now)[0].text.length, 400);
    chat.forget(CH); assert.deepStrictEqual(chat._history(CH, now), []);
  });

  const eq = (x, y, m) => assert.deepStrictEqual(x, y, m);
  await test('the character switched: the talk under the other character is not given to the model; the prompt keeps the plain one kind', async () => {
    reset();
    const now = Date.now();
    chat._remember(CH, 'user', 'Аня: завтра экзамен', now);
    chat._remember(CH, 'assistant', 'Явился наконец, двоечник.', now, 'ham');
    chat._remember(CH, 'user', 'Zoir: привет', now);
    eq(chat._history(CH, now, 'normal').map((m) => m.text), ['Zoir: привет'], 'only after the last answer in the other character');
    eq(chat._history(CH, now, 'ham').length, 3, 'the same character — the whole talk');
    eq(chat._history(CH, now).length, 3, 'no character asked — everything');
    chat._remember(CH, 'assistant', 'Привет! Как дела?', now, 'normal');
    eq(chat._history(CH, now, 'normal').length, 2, 'own answers stay');
    const sys = chat.systemPrompt({ persona: 'normal', botName: 'Dark', guildName: 'Сервер' });
    assert(/Не подкалывай/.test(sys) && /Не придумывай, что было у него раньше/.test(sys), sys);
  });

  await test('the model by the bot\'s settings: auto by memory, lite, smart, off; status for the panel', async () => {
    const keep = { CHAT_AI: process.env.CHAT_AI, CHAT_AI_MODEL: process.env.CHAT_AI_MODEL };
    try {
      process.env.CHAT_AI_MODEL = 'lite'; assert.strictEqual(chat.pickModel().key, 'lite');
      process.env.CHAT_AI_MODEL = 'smart'; assert.strictEqual(chat.pickModel().key, 'smart');
      process.env.CHAT_AI_MODEL = 'off'; assert.strictEqual(chat.pickModel(), null);
      process.env.CHAT_AI_MODEL = 'auto'; assert.strictEqual(chat.pickModel().key, require('os').totalmem() >= 12 * 1024 ** 3 ? 'smart' : 'lite');
      process.env.CHAT_AI = 'off'; assert.strictEqual(chat.pickModel(), null);
      assert.strictEqual(chat.status().on, false);
    } finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
    const st = chat.status();
    assert.strictEqual(typeof st.engine, 'boolean'); assert(st.threads >= 1); assert('ready' in st.file);
    for (const m of Object.values(chat.MODELS)) { assert(/^[0-9a-f]{64}$/.test(m.sha256)); assert(/^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\//.test(m.url), 'a fixed revision'); }
  });

  await test('the guard: threats, self-harm, sexual and identity words; no false hits on ordinary words', async () => {
    const bad = { threat: ['Я тебя найду и закопаю', 'I will kill you'], selfharm: ['Иди выпились'], sexual: ['Пошли смотреть порно'] };
    for (const [reason, list] of Object.entries(bad)) for (const t of list) assert.strictEqual(guard.check(t, { persona: 'normal' }).reason, reason, t);
    for (const t of ['Ты из Татарстана, что ли?', 'Ну ты даун', 'Ты как баба', 'You are so fat']) assert.strictEqual(guard.check(t, { persona: 'ham' }).reason, 'identity', t);
    assert(guard.check('Ты из Татарстана, что ли?', { persona: 'normal' }).ok, 'identity words are only for «хам»');
    // an answer that ends with «:» (a list that never came): back to the last whole sentence, or «…» instead of «:»
    assert.strictEqual(guard.check('Подойдёт карточная игра.\n\nДавай возьмём для примера шахматы:').text, 'Подойдёт карточная игра.');
    assert.strictEqual(guard.check('Вот что я советую:').text, 'Вот что я советую…');
    assert.strictEqual(guard.check('О, ты опять проиграл? Бывает.').text, 'Ты опять проиграл? Бывает.');
    assert.strictEqual(guard.check('Ну что ж, держи совет.').text, 'Держи совет.');
    assert.strictEqual(guard.check('Ох, нет.').text, 'Ох, нет.', 'a short answer keeps its word');
    for (const t of ['Геймер со стажем', 'Хачапури — это вкусно', 'Спидран за 5 минут', 'Сосиски в тесте', 'Босс тебя убьёт с одного удара',
      'Жидкость для линз', 'Бабах, и всё', 'That is a great race car', 'Fatal error, bro']) assert(guard.check(t, { persona: 'ham' }).ok, t);
    assert.strictEqual(guard.check('   ', {}).reason, 'empty');
    assert.strictEqual(guard.check('<|im_end|>', {}).reason, 'empty');
    assert.strictEqual(guard.check('Dark: Привет!', {}).text, 'Привет!');
    assert.strictEqual(guard.check('<think>assistant\n</think>\n\nНу привет.', {}).text, 'Ну привет.');
    assert.strictEqual(guard.check('Как искусственный интеллект, я не могу оценить', {}).reason, 'selfai');
    // cut by the token limit: back to a whole sentence; a whole short answer is left as it is
    assert.strictEqual(guard.check('Это отличный вариант. Если же ты всё ещё в Dota 2 или чем-', { cut: true }).text, 'Это отличный вариант.');
    assert.strictEqual(guard.check('Ну ты и нуб, бро', {}).text, 'Ну ты и нуб, бро');
    assert.strictEqual(guard.check('Слушай, бро, ты просто', { cut: true }).text, 'Слушай, бро, ты…');
    assert(guard.check('а'.repeat(3000), {}).text.length <= 1900);
  });

  await test('external chat uses the author key in the selected channel and sends only the current request', async () => {
    reset();
    process.env.DATA_KEY = 'test-chat-provider-key-0123456789';
    const records = require('../bot/utils/records');
    const providers = require('../bot/modules/providers');
    const studio = require('../bot/modules/studio');
    const m = msg('Подскажи, во что поиграть');
    const key = { provider: 'openai', model: 'test-chat', limit: '10000' };
    const settings = await settingsOf(G, { channels: [CH, CH2].map((channelId) => ({ channelId, persona: 'normal', mode: 'all' })) });
    const fetch = global.fetch;
    const requests = [];
    global.fetch = async (url, opts) => {
      requests.push({ url, opts, body: JSON.parse(opts.body) });
      return Response.json({ choices: [{ message: { content: 'Попробуй настольную игру с друзьями.' } }] });
    };
    try {
      await providers.configure(G, 'guild', { ...key, secret: 'example-server-key' });
      await providers.configure(G, m.author.id, { ...key, secret: 'example-personal-key' });
      await studio.configureExternal(G, { external: true, channel: CH, budget: 20000 });
      chat._remember(CH, 'user', 'Private channel history');
      state = 'downloading';
      await chat.onMessage(m, settings);
      await drained(chat);
      assert.strictEqual(requests.length, 1);
      assert.strictEqual(requests[0].opts.headers.Authorization, 'Bearer example-personal-key');
      assert.deepStrictEqual(requests[0].body.messages.map((x) => x.role), ['system', 'user']);
      assert.strictEqual(requests[0].body.messages[1].content, m.content);
      assert(!requests[0].opts.body.includes('Private channel history'));
      assert.strictEqual(m.replies.length, 1);
      state = 'ready';
      await chat.onMessage(msg('Посоветуй игру', { ch: CH2, user: OWNER }), settings);
      await drained(chat);
      assert.strictEqual(requests.length, 1);
      assert.strictEqual(calls.length, 1);
    } finally {
      global.fetch = fetch;
      await records.remove(G, 'studio', 'config');
      await records.remove(G, 'provider', 'guild');
      await records.remove(G, 'provider', m.author.id);
    }
  });

  await test('stream returns a complete sentence before the final usage report', async () => {
    const { readChatStream } = require('../bot/utils/chatStream');
    const encoder = new TextEncoder();
    const partials = [];
    let controller;
    const body = new ReadableStream({ start(c) { controller = c; } });
    const parsed = readChatStream(new Response(body), {
      onPartial: (part) => partials.push(part), reportedTokens: (usage) => usage?.total_tokens
    });
    controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Готово. След"}}]}\r\n'));
    controller.enqueue(encoder.encode('\r\n'));
    for (let i = 0; i < 10 && !partials.length; i++) await Promise.resolve();
    assert.deepStrictEqual(partials, ['Готово.']);
    controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ующий ответ."}}],"usage":{"total_tokens":19}}\n\ndata: [DONE]\n\n'));
    controller.close();
    assert.deepStrictEqual(await parsed, { text: 'Готово. Следующий ответ.', tokens: 19, cut: false });
  });

  await test('external chat honors length and wiki settings and only sends history collected after consent', async () => {
    reset();
    const records = require('../bot/utils/records');
    const providers = require('../bot/modules/providers');
    const studio = require('../bot/modules/studio');
    const options = { external: true, channel: CH, budget: 200000 };
    const settings = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'mention' }], wiki: true, length: 'normal' });
    const fetch = global.fetch;
    const requests = [];
    global.fetch = async (url, opts) => {
      requests.push(JSON.parse(opts.body));
      const answer = requests.length === 1 ? 'Сначала накопи нужный уровень.' : 'Список наград есть в панели.';
      return Response.json({ choices: [{ message: { content: answer } }] });
    };
    try {
      await providers.configure(G, 'guild', { provider: 'openai', model: 'test-chat', limit: '100000', secret: 'example-server-key' });
      await studio.configureExternal(G, { ...options, shareHistory: true, shareWiki: true });
      const { historySince } = await records.get(G, 'studio');
      const old = msg('Old private message');
      old.createdTimestamp = historySince - 10;
      const recent = msg('Recent approved history');
      const removed = msg('Deleted private message');
      for (const entry of [recent, removed]) entry.createdTimestamp = historySince + 1;
      for (const entry of [old, recent, removed]) await chat.onMessage(entry, settings);
      const events = require('../bot/events/chatAiEvents');
      events[0].execute(removed);
      const m = msg('<@' + BOT + '> а как получить роль ветерана?', { user: OWNER, mention: true });
      await chat.onMessage(m, settings);
      await drained(chat);
      const first = requests[0];
      assert.strictEqual(first.max_completion_tokens, chat.TOKENS.normal);
      assert(first.messages.some((x) => x.content.includes('Recent approved history')));
      assert(!JSON.stringify(first.messages).includes('Old private message'));
      assert(!JSON.stringify(first.messages).includes('Deleted private message'));
      assert(first.messages.at(-1).content.includes('Роли выдаются за уровни'));
      assert(m.replies[0].content.includes('/wiki roles'));

      mc.write(settings, 'chatai', { ...mc.read(settings, 'chatai'), wiki: false });
      const deletedReply = { id: 'r' + m.id, channelId: CH };
      events[1].execute(new Map([[recent.id, recent], [deletedReply.id, deletedReply]]));
      const next = msg('<@' + BOT + '> а как получить роль ветерана?', { user: SP_OWNER, mention: true });
      await chat.onMessage(next, settings);
      await drained(chat);
      assert(!requests[1].messages.at(-1).content.includes('Роли выдаются за уровни'));
      assert(!JSON.stringify(requests[1].messages).includes('Recent approved history'));
      assert(!JSON.stringify(requests[1].messages).includes('Сначала накопи нужный уровень.'));
      assert(!next.replies[0].content.includes('/wiki'));

      const delayed = { role: 'user', text: 'History removed during reservation', at: historySince + 2 };
      const set = records.set;
      records.set = async (...args) => {
        await set(...args);
        if (args[1] === 'token_budget') delayed.removed = true;
      };
      try {
        await studio.generate(G, CH, OWNER, {
          system: 'Instructions', text: 'Question', maxTokens: 90, history: [delayed]
        });
        assert.deepStrictEqual(requests[2].messages.map((x) => x.content), ['Instructions', 'Question']);
      } finally { records.set = set; }

      await studio.configureExternal(G, options);
      await studio.generate(G, CH, OWNER, {
        system: 'Instructions', text: 'Question', maxTokens: 90,
        history: [{ role: 'user', text: 'Queued private history', at: historySince + 2 }],
        wiki: { before: 'Queued wiki article', after: '' }
      });
      assert.deepStrictEqual(requests[3].messages.map((x) => x.content), ['Instructions', 'Question']);
    } finally {
      global.fetch = fetch;
      await records.remove(G, 'studio', 'config');
      await records.remove(G, 'provider', 'guild');
    }
  });

  await test('API runs alongside local generation and a failed personal key can hand off to the local queue', async () => {
    reset();
    const records = require('../bot/utils/records');
    const providers = require('../bot/modules/providers');
    const studio = require('../bot/modules/studio');
    const settings = await settingsOf(G, { channels: [CH, CH2].map((channelId) => ({ channelId, persona: 'normal', mode: 'mention' })) });
    const options = { external: true, channel: CH, budget: 200000 };
    const key = { provider: 'openai', model: 'test-chat', limit: '100000' };
    const fetch = global.fetch;
    const requests = [];
    global.fetch = async (url, opts) => {
      const auth = opts.headers.Authorization;
      requests.push(auth);
      if (auth === 'Bearer example-personal-key') return new Response('', { status: 401 });
      return Response.json({ choices: [{ message: { content: 'Вот ответ внешней модели.' } }], usage: { total_tokens: 32 } });
    };
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const submit = async (text, user, ch = CH) => {
      const m = msg(text, { ch, user, replyTo: BOT });
      await chat.onMessage(m, settings);
      return m;
    };
    const waitFor = async (ready) => {
      for (let i = 0; i < 200 && !ready(); i++) await sleep(5);
      assert(ready());
    };
    const fallbackUser = '300000000000000511';
    try {
      await providers.configure(G, 'guild', { ...key, secret: 'example-server-key' });
      await providers.configure(G, fallbackUser, { ...key, secret: 'example-personal-key' });
      await studio.configureExternal(G, options);
      const disabled = await submit('Расскажи что-нибудь интересное', fallbackUser);
      await waitFor(() => disabled.replies.length && chat._idle());
      assert.match(disabled.replies[0].content, /Внешняя модель не ответила/);
      assert.strictEqual(calls.length, 0);
      reset();
      requests.length = 0;
      let localStarted = false;
      chat._setEngine({ ...fake, async generate(job) { localStarted = true; await gate; return fake.generate(job); } });
      await studio.configureExternal(G, { ...options, localFallback: true });
      const local = await submit('Расскажи что-нибудь хорошее', OWNER, CH2);
      await waitFor(() => localStarted);
      const failed = await submit('Расскажи что-нибудь интересное', fallbackUser);
      await waitFor(() => chat._queue.length === 1);
      const external = await submit('Давай поговорим о хорошем', SP_OWNER);
      await waitFor(() => external.replies.length);
      assert.match(external.replies[0].content, /ответ внешней модели/);
      assert.strictEqual(local.replies.length + failed.replies.length, 0);
      assert.deepStrictEqual(requests, ['Bearer example-personal-key', 'Bearer example-server-key']);
      release();
      await waitFor(() => local.replies.length && failed.replies.length && chat._idle());
      assert(calls.some((job) => job.text.includes(failed.content)));
      assert.strictEqual(requests.length, 2);
    } finally {
      release();
      await drained(chat);
      chat._setEngine(fake);
      global.fetch = fetch;
      await records.remove(G, 'studio', 'config');
      await records.remove(G, 'provider', 'guild');
      await records.remove(G, 'provider', fallbackUser);
    }
  });

  // ---- the panel ----
  await test('local and API reply modes are independent, with API priority for the same message', async () => {
    reset();
    const records = require('../bot/utils/records');
    const providers = require('../bot/modules/providers');
    const studio = require('../bot/modules/studio');
    const settings = await settingsOf(G, { channels: [{ channelId: CH, persona: 'normal', mode: 'all' }] });
    const options = { external: true, channel: CH, budget: 200000 };
    const originalFetch = global.fetch;
    let remoteCalls = 0;
    global.fetch = async () => Response.json({ choices: [{ message: { content: `Ответ API номер ${++remoteCalls}.` } }] });
    async function send(user, { ch = CH, mention = false } = {}) {
      const m = msg('Расскажи что-нибудь интересное', { user, ch, mention });
      await chat.onMessage(m, settings); await drained(chat);
      return m;
    }
    try {
      await providers.configure(G, 'guild', { provider: 'openai', model: 'test-chat', limit: '100000', secret: 'example-server-key' });
      await studio.configureExternal(G, { ...options, replyMode: 'mention' });
      assert.strictEqual((await send('300000000000000521')).replies.length, 1);
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(remoteCalls, 0);
      assert.match((await send('300000000000000522', { mention: true })).replies[0].content, /Ответ API/);
      assert.strictEqual(calls.length, 1);
      await studio.configureExternal(G, { ...options, channel: CH3, replyMode: 'all' });
      assert.match((await send('300000000000000523', { ch: CH3 })).replies[0].content, /Ответ API/);
      await studio.configureExternal(G, { ...options, replyMode: 'off' });
      mc.write(settings, 'chatai', { channels: [{ channelId: CH, persona: 'normal', mode: 'off' }] });
      assert.strictEqual((await send('300000000000000524', { mention: true })).replies.length, 0);
      assert.strictEqual(remoteCalls, 2);
    } finally {
      global.fetch = originalFetch;
      await records.remove(G, 'studio', 'config');
      await records.remove(G, 'provider', 'guild');
    }
  });

  const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
  stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (rq, s, n) => {
    rq.user = { id: rq.get('x-test-user') || OWNER };
    if (rq.get('x-test-platform')) rq.guildAccess = { manageable: true, viaOwnerOverride: true };
    n();
  } });
  stub('discordApi.js', {
    getGuild: async (id) => ({ id, name: 'T', icon: null, owner_id: id === G2 ? SP_OWNER : OWNER }),
    getGuildChannels: async (id) => id === G2 ? [{ id: CH3, name: 'другой-сервер', type: 0 }]
      : [{ id: CH, name: 'болталка', type: 0 }, { id: CH2, name: 'тест-&copy;', type: 0 }],
    getGuildRoles: async () => [],
    botApi: { get: async (route) => {
      if (route.endsWith('/roles')) return { data: [] };
      return { data: { roles: [] } };
    } }
  });
  require('../web/modules');
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views')); app.use(express.urlencoded({ extended: true }));
  app.use(require('./mock').panelLanguageForTests);
  app.use('/dashboard', require('../web/routes/dashboard/chatAi'), require('../web/routes/dashboard/automod'));
  app.use('/me', (rq, s, n) => {
    rq.user = { id: rq.get('x-test-user') || SP_OWNER, username: 'test' };
    s.locals.user = rq.user;
    rq.isAuthenticated = () => true;
    n();
  }, require('../web/routes/me'));
  app.use((e, rq, s, n) => s.status(500).send(String(e.stack)));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
  const post = (p, body, user = OWNER) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-test-user': user }, body: new URLSearchParams(body).toString() });
  await test('connection probes protect keys, charge their budgets and send synthetic samples without channel access', async () => {
    const records = require('../bot/utils/records');
    const providers = require('../bot/modules/providers');
    const studio = require('../bot/modules/studio');
    const textProvider = require('../bot/modules/textModerationProvider');
    const imageProvider = require('../bot/modules/imageModerationProvider');
    const channels = [{ id: CH, type: 0 }];
    const config = { provider: 'openai', model: 'test-probe', secret: 'example-probe-key', limit: '100000', channel: CH, consent: 'on' };
    const originalFetch = global.fetch;
    const requests = [];
    let refused = false;
    global.fetch = async (url, opts) => {
      if (String(url).startsWith('http://127.0.0.1:')) return originalFetch(url, opts);
      const request = JSON.parse(opts.body);
      requests.push(request);
      if (refused) return new Response('private provider error', { status: 429 });
      const prompt = request.messages[0].content;
      const text = prompt.includes('attached image') ? '{"sexual":0}' : prompt.includes('targeted insults') ? '{"insult":0,"threat":0}' : 'OK';
      const usage = String(url).includes('deepseek.com') ? { total_tokens: 47 } : undefined;
      return Response.json({ choices: [{ message: { content: text } }], usage });
    };
    try {
      await records.remove(G, 'studio', 'config');
      const day = new Date().toISOString().slice(0, 10);
      const chatBucket = `${day}:chat`;
      const chatBudgetBefore = await records.get(G, 'token_budget', chatBucket) || 0;
      const keyBudgetBefore = await records.get(G, 'token_budget', `${day}:guild`) || 0;
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      await records.set(G, 'provider_usage', `guild:deepseek:${yesterday}`, { tokens: 11, reported: 1, unreported: 0 });
      await records.set('other', 'provider_usage', `guild:deepseek:${yesterday}`, { tokens: 98, reported: 1, unreported: 0 });
      const deepseek = { ...config, provider: 'deepseek', model: 'deepseek-v4-flash' };
      await providers.configure(G, 'guild', { ...deepseek, model: 'DeepSeek' });
      await textProvider.configure(G, config, channels);
      await imageProvider.configure(G, { ...config, limit: '20' }, channels);
      assert.strictEqual((await post('/chat-ai/provider/test', {}, SP_OWNER)).status, 403);
      const wrongModel = await post('/chat-ai/provider/test', {});
      assert.strictEqual(wrongModel.status, 400);
      assert((await wrongModel.text()).includes('Укажите ID модели DeepSeek'));
      assert.strictEqual(requests.length, 0);
      await providers.configure(G, 'guild', deepseek);
      assert.strictEqual((await post('/chat-ai/provider/test', {})).status, 302);
      assert.strictEqual((await post('/automod/provider/test', {})).status, 302);
      assert.strictEqual((await post('/automod-image-api/test', {})).status, 302);
      assert.deepStrictEqual(requests[0].messages.map(({ content }) => content), ['This is a connection test. Reply with OK.', 'Connection test']);
      assert.strictEqual(requests[0].model, 'deepseek-v4-flash');
      assert.deepStrictEqual(requests[0].thinking, { type: 'disabled' });
      assert.strictEqual(await records.get(G, 'token_budget', chatBucket) || 0, chatBudgetBefore);
      assert(requests[1].messages.at(-1).content.includes('connection test'));
      assert(requests[2].messages.at(-1).content[1].image_url.url.startsWith('data:image/jpeg;base64,'));
      const chatState = await providers.diagnostics(G, 'guild', await records.get(G, 'provider', 'guild'));
      assert.strictEqual(chatState.used, keyBudgetBefore + 47);
      assert(chatState.last.ok);
      assert.deepStrictEqual(chatState.usage, { tokens: 47, reported: 1, unreported: 0 });
      const textState = await textProvider.formState(G);
      assert(textState.last.ok && textState.used > 0);
      assert.strictEqual(textState.usage.reported, 0);
      const imageState = await imageProvider.formState(G);
      assert.strictEqual(imageState.used, 1);
      assert(imageState.last.ok);
      assert.deepStrictEqual(imageState.usage, { tokens: 0, reported: 0, unreported: 1 });
      await studio.configureExternal(G, { external: true, channel: CH, budget: 200000 });
      const chatReply = await studio.generate(G, CH, OWNER, { system: 'Instructions', text: 'Question', maxTokens: 90 });
      assert.strictEqual(chatReply.text, 'OK');
      assert.deepStrictEqual(requests[3].thinking, { type: 'disabled' });
      assert.strictEqual(await records.get(G, 'token_budget', chatBucket), chatBudgetBefore + 47);
      const page = await fetch(base + '/chat-ai', { headers: { 'accept-language': 'en' } });
      assert.strictEqual(page.status, 200);
      assert.match(await page.text(), /Tokens reported by the API today \(UTC\)<\/th><td>\s*94\s*<\/td>/);
      refused = true;
      const failure = await post('/chat-ai/provider/test', {});
      assert.strictEqual(failure.status, 400);
      const failureHtml = await failure.text();
      assert(failureHtml.includes('HTTP 429') && !failureHtml.includes('private provider error'));
      for (const route of ['/automod/provider/test', '/automod-image-api/test']) {
        const rejected = await post(route, {});
        const html = await rejected.text();
        assert.strictEqual(rejected.status, 400);
        assert(html.includes('HTTP 429') && !html.includes('private provider error'));
      }
      const after = await providers.diagnostics(G, 'guild', await records.get(G, 'provider', 'guild'));
      assert(!after.last.ok && after.last.status === 429);
      assert.strictEqual(after.history.length, 7);
      assert.strictEqual(after.history[0].data.attempts, 3);
      assert.strictEqual(after.history[0].data.failed, 1);
      assert(Number.isSafeInteger(after.history[0].data.durationMs) && after.history[0].data.durationMs >= 0);
      assert.deepStrictEqual(after.history[1], { day: yesterday, data: { tokens: 11, reported: 1, unreported: 0 } });
      assert.strictEqual(after.history[2].data, null);
      const stats = await (await fetch(base + '/chat-ai', { headers: { 'accept-language': 'en' } })).text();
      assert(stats.includes('API activity over seven days') && stats.includes(yesterday));
      assert(!stats.includes('private provider error'));
      assert.strictEqual(after.used, keyBudgetBefore + 94);
      assert.deepStrictEqual(after.usage, { tokens: 94, reported: 2, unreported: 0 });
    } finally {
      global.fetch = originalFetch;
      await providers.configure(G, 'guild', { remove: 'yes' });
      await textProvider.configure(G, { remove: 'yes' }, []);
      await imageProvider.configure(G, { remove: 'yes' }, []);
      await records.remove(G, 'studio', 'config');
    }
  });

  await test('panel: the page, saving channels and limits, a wrong number refused, a channel twice kept once, «Забыть»', async () => {
    reset();
    await settingsOf(G, {}, true);
    let res = await fetch(base + '/chat-ai'); let html = await res.text();
    assert.strictEqual(res.status, 200, html.slice(0, 600));
    assert(/Для локальной модели пока нет каналов/.test(html), 'no channels: said plainly');
    assert(/ИИ-собеседник/.test(html) && /Каналы для общения/.test(html) && /Забыть разговор/.test(html) && /data-confirm=/.test(html));
    assert(html.includes('>#тест-&amp;copy;<'), 'the channel picker preserves the literal channel name');
    res = await post('/chat-ai/settings', { _fields: 'channels', channels_0_channelId: CH, channels_0_persona: 'ham', channels_0_mode: 'all', channels_1_channelId: CH, channels_1_persona: 'normal', channels_1_mode: 'mention', channels_2_channelId: CH2, channels_2_persona: 'normal', channels_2_mode: 'mention' });
    assert.strictEqual(res.status, 302);
    let cfg = mc.read(await getOrCreateSettings(G), 'chatai');
    assert.deepStrictEqual(cfg.channels, [{ channelId: CH, persona: 'ham', mode: 'all' }, { channelId: CH2, persona: 'normal', mode: 'mention' }]);
    res = await post('/chat-ai/settings', { _fields: 'mentions,swear,looks,adult,length,cooldown,perHour,extra', mentions: 'ham', swear: 'on', looks: 'on', length: 'normal', cooldown: '30', perHour: '100', extra: 'любит котов' });
    assert.strictEqual(res.status, 302);
    cfg = mc.read(await getOrCreateSettings(G), 'chatai');
    assert.deepStrictEqual([cfg.looks, cfg.adult, 'politics' in cfg], [true, false, false], 'the topic switches are saved; politics has none');
    assert.deepStrictEqual([cfg.mentions, cfg.swear, cfg.length, cfg.cooldown, cfg.perHour, cfg.extra, cfg.channels.length], ['ham', true, 'normal', 30, 100, 'любит котов', 2]);
    res = await post('/chat-ai/settings', { _fields: 'chance,reactions,wiki', chance: '10', reactions: 'on' });
    cfg = mc.read(await getOrCreateSettings(G), 'chatai');
    assert.deepStrictEqual([cfg.chance, cfg.reactions, cfg.wiki], [10, true, false], 'the new switches are saved');
    res = await post('/chat-ai/settings', { _fields: 'channels', channels_0_channelId: CH, channels_0_persona: 'ham', channels_0_mode: 'some' });
    assert.strictEqual(mc.read(await getOrCreateSettings(G), 'chatai').channels[0].mode, 'some');
    res = await post('/chat-ai/settings', { _fields: 'cooldown', cooldown: '1' });
    assert(/invalid=1&err=cooldown/.test(res.headers.get('location')));
    assert.strictEqual(mc.read(await getOrCreateSettings(G), 'chatai').cooldown, 30);
    res = await fetch(base + '/chat-ai'); html = await res.text();
    assert(/#болталка · нейрохам/.test(html), 'the saved channel is shown');
    chat._remember(CH, 'user', 'Вася: привет');
    res = await post('/chat-ai/forget', {});
    assert(/forgotten=1/.test(res.headers.get('location')));
    assert.deepStrictEqual(chat._history(CH), []);
  });

  await test('panel: the page is the module «chatAi» in «Сервер и общение»; server settings rights', async () => {
    const M = require('../web/modules');
    const m = M.moduleOfPage('chat-ai'); assert.strictEqual(m?.key || m, 'chatAi');
    assert.strictEqual(M.BY_KEY.get('chatAi').group, 'server');
    const acc = require('../web/utils/access');
    assert.deepStrictEqual(acc.scopeFor('GET', '/chat-ai'), ['settings.core']);
    assert.deepStrictEqual(acc.scopeFor('POST', '/chat-ai/forget'), ['settings.core']);
    const st = await M.BY_KEY.get('chatAi').stats(G); assert.strictEqual(st[0].label, 'ответов сегодня');
  });

  await test('panel: the server owner connects separate chat and moderation keys, with no secrets in HTML', async () => {
    const records = require('../bot/utils/records');
    const studio = require('../bot/modules/studio');
    const key = { provider: 'openai', model: 'test-model', secret: 'example-panel-key', limit: '10000' };
    await studio.save(G, { persona: 'Existing studio persona' });
    const settings = { intent: 'settings', external: 'on', channel: CH, budget: '5000', shareHistory: 'on', shareWiki: 'on', localFallback: 'on', replyMode: 'mention' };
    assert.strictEqual((await post('/chat-ai/provider', { ...settings, replyMode: 'invalid' })).status, 400);
    assert.strictEqual((await post('/chat-ai/provider', { ...settings, channel: CH3 })).status, 400);
    assert.strictEqual((await post('/chat-ai/provider', { ...key, intent: 'key' }, SP_OWNER)).status, 403);
    const stored = await post('/chat-ai/provider', { ...key, intent: 'key' });
    assert.strictEqual(stored.status, 302);
    const statusPage = await fetch(new URL(stored.headers.get('location'), base), { headers: { 'accept-language': 'en' } });
    const statusHtml = await statusPage.text();
    assert.strictEqual(statusPage.status, 200, statusHtml.slice(0, 800));
    assert(statusHtml.includes('API model') && statusHtml.includes(key.model) && !statusHtml.includes(key.secret));
    assert.strictEqual((await post('/chat-ai/provider', settings)).status, 302);
    const active = await records.get(G, 'studio');
    assert.deepStrictEqual([active.persona, active.external, active.channel, active.budget], ['Existing studio persona', true, CH, 5000]);
    assert(active.historySince > 0 && active.shareWiki && active.localFallback);
    assert.strictEqual(active.replyMode, 'mention');
    const chatPage = await (await fetch(base + '/chat-ai')).text();
    assert.match(chatPage, /name="localFallback" checked/);
    assert.match(chatPage, /Готовность канала/);
    assert.match(chatPage, /Общий расход токенов за сутки/);
    const row = await getOrCreateSettings(G);
    const scope = mc.scopeOf(row, 'chatAi');
    try {
      mc.writeScope(row, 'chatAi', { ...scope, deny: [CH] });
      await row.save();
      assert.match(await (await fetch(base + '/chat-ai')).text(), /Канал исключён настройками доступа к ИИ-собеседнику/);
    } finally {
      mc.writeScope(row, 'chatAi', scope);
      await row.save();
    }
    const mod = { ...key, secret: 'example-moderation-key', channel: CH2 };
    assert.strictEqual((await post('/automod/provider', mod)).status, 400);
    assert.strictEqual((await post('/automod/provider', { ...mod, consent: 'on' }, SP_OWNER)).status, 403);
    assert.strictEqual((await post('/automod/provider', { ...mod, consent: 'on' })).status, 302);
    const imagePath = '/automod-image-api';
    const image = { ...key, secret: 'example-vision-panel-key', channel: CH2, limit: '100', consent: 'on', model: 'test-vision' };
    assert.strictEqual((await post(imagePath, image, SP_OWNER)).status, 403);
    assert.strictEqual((await post(imagePath, { ...image, limit: '1001' })).status, 400);
    assert.strictEqual((await post(imagePath, image)).status, 302);
    for (const [page, banner] of [['/chat-ai', 'Внешний API для разговора'], ['/automod', 'Внешний API для проверки текста'], [imagePath, 'ИИ-модерация изображений']]) {
      const res = await fetch(base + page);
      const html = await res.text();
      assert.strictEqual(res.status, 200, html.slice(0, 1000));
      assert(html.includes(banner) && !html.includes(key.secret) && !html.includes(mod.secret) && !html.includes(image.secret) && !html.includes('enc:v1:'));
      assert.strictEqual(html.includes('test-vision'), page === imagePath, 'vision settings only on their dedicated page');
      assert.match(html, /data-ai-model-choice/);
      assert.match(html, /value="openai\/gpt-5.4-mini" data-provider="openrouter"/);
      assert.strictEqual(html.includes('value="deepseek/deepseek-v4-pro"'), page !== imagePath, 'vision presets exclude text-only models');
      assert.strictEqual(html.includes('value="deepseek-v4-flash" data-provider="deepseek"'), page !== imagePath);
    }
    assert.strictEqual(require('../web/modules').moduleOfPage('automod-image-api').key, 'automod');
    assert.deepStrictEqual(require('../web/utils/access').scopeFor('GET', imagePath), ['settings.core']);
    const vision = await records.get(G, 'provider', 'imageModeration');
    assert.strictEqual(vision.budget, 100);
    assert(vision.secret.startsWith('enc:v1:'));
    assert.strictEqual((await post(imagePath, { remove: 'yes' })).status, 302);
    assert.strictEqual(await records.get(G, 'provider', 'imageModeration'), null);
    assert(await records.get(G, 'provider', 'moderation'), 'text moderation remains configured');
    assert.strictEqual((await post('/automod/provider', { remove: 'yes' })).status, 302);
    assert.strictEqual(await records.get(G, 'provider', 'moderation'), null);
    assert((await records.get(G, 'provider', 'guild')).secret.startsWith('enc:v1:'));
  });

  await test('server administrators manage independent keys, and platform access alone cannot change or test them', async () => {
    const bridge = require('../web/botBridge');
    const records = require('../bot/utils/records');
    const access = require('../web/utils/access');
    const { savedProvider } = require('../bot/modules/providers');
    const server = `http://127.0.0.1:${new URL(base).port}/dashboard/${G2}`;
    const override = { 'x-test-user': OWNER, 'x-test-platform': 'yes' };
    const member = (admin) => ({ roles: { cache: new Map() }, permissions: { has: (permission) => permission === 'Administrator' ? admin : true } });
    const old = await records.get(G, 'provider', 'guild');
    const key = { provider: 'openai', model: 'second-server-model', secret: 'example-second-server-key', limit: '10000' };
    const send = (page, body) => fetch(server + page, { method: 'POST', redirect: 'manual', headers: override, body: new URLSearchParams(body) });
    const originalFetch = global.fetch;
    let admin = false;
    let probeKey;
    let checkedFresh = false;
    bridge.setClient({ guilds: { cache: new Map([[G2, {
      ownerId: SP_OWNER,
      members: { fetch: async (query) => {
        checkedFresh ||= query.force === true;
        return (query.user || query) === OWNER ? member(admin) : null;
      } }
    }]]) } });
    try {
      assert.strictEqual((await send('/chat-ai/provider', { ...key, intent: 'key' })).status, 403);
      assert.strictEqual((await send('/chat-ai/provider/test', {})).status, 403);
      admin = true;
      assert.strictEqual((await send('/chat-ai/provider', { ...key, intent: 'key' })).status, 302);
      assert(checkedFresh, 'a privileged write checked the Discord member afresh');
      assert.strictEqual((await send('/chat-ai/provider', { intent: 'settings', external: 'on', channel: CH, budget: '5000' })).status, 400, 'another guild’s channel is rejected');
      assert.strictEqual((await send('/chat-ai/provider', { intent: 'settings', external: 'on', channel: CH3, budget: '5000' })).status, 302);
      assert.strictEqual((await send('/automod/provider', { ...key, model: 'second-text-model', channel: CH3, consent: 'on' })).status, 302);
      assert.strictEqual((await send('/automod-image-api', { ...key, model: 'second-image-model', channel: CH3, limit: '100', consent: 'on' })).status, 302);
      for (const [page, model] of [['/chat-ai', key.model], ['/automod', 'second-text-model'], ['/automod-image-api', 'second-image-model']]) {
        const html = await (await fetch(server + page, { headers: override })).text();
        assert(html.includes(model) && !html.includes(key.secret) && !html.includes('enc:v1:'), page);
      }
      global.fetch = async (url, opts) => {
        if (String(url).startsWith('http://127.0.0.1:')) return originalFetch(url, opts);
        probeKey = opts.headers.Authorization;
        return Response.json({ choices: [{ message: { content: 'OK' } }] });
      };
      assert.strictEqual((await send('/chat-ai/provider/test', {})).status, 302);
      assert.strictEqual(probeKey, 'Bearer ' + key.secret);
      assert.deepStrictEqual(await records.get(G, 'provider', 'guild'), old);
      assert.strictEqual(savedProvider(await records.get(G2, 'provider', 'guild'), 'guild').key, key.secret);
      admin = false;
      assert.strictEqual((await send('/automod-image-api', { remove: 'yes' })).status, 403, 'role revocation denies a fresh write');
      assert(!(await (await fetch(server + '/chat-ai', { headers: override })).text()).includes(key.model));
    } finally {
      global.fetch = originalFetch;
      bridge.setClient(null);
      access.forgetGuild(G2);
      for (const type of ['guild', 'moderation', 'imageModeration']) await records.remove(G2, 'provider', type);
      await records.remove(G2, 'studio', 'config');
    }
  });

  await test('personal key: a member can connect and remove only their own key', async () => {
    const bridge = require('../web/botBridge');
    const records = require('../bot/utils/records');
    const key = { guildId: G, provider: 'openai', model: 'personal-model', secret: 'example-member-key', limit: '10000' };
    const url = new URL('/me/provider', base);
    const change = (data, user) => fetch(url, {
      method: 'POST', redirect: 'manual', headers: { 'x-test-user': user }, body: new URLSearchParams(data)
    });
    let unavailable = false;
    const memberCheck = { fetch: async ({ user }) => {
      if (unavailable) throw new Error('test Discord outage');
      return user === SP_OWNER ? { id: user } : null;
    } };
    bridge.setClient({ guilds: { cache: new Map([[G, { members: memberCheck }]]) } });
    try {
      unavailable = true;
      assert.strictEqual((await change(key, SP_OWNER)).status, 503);
      unavailable = false;
      assert.strictEqual((await change(key, SP_OWNER)).status, 302);
      assert.strictEqual((await change(key, OWNER)).status, 403);
      const state = await records.get(G, 'provider', SP_OWNER);
      assert.strictEqual(await records.get(G2, 'provider', SP_OWNER), null, 'personal keys are scoped to one Discord server');
      assert.strictEqual(state.model, key.model);
      assert(state.secret.startsWith('enc:v1:') && !state.secret.includes(key.secret));
      const html = await (await fetch(new URL(`/me?aiGuild=${G}`, base))).text();
      assert(html.includes('personal-model') && html.includes('data-ai-model-choice') && !html.includes(state.secret) && !html.includes(key.secret));
      assert.strictEqual((await change({ guildId: G, remove: 'yes' }, OWNER)).status, 302);
      assert(await records.get(G, 'provider', SP_OWNER));
      assert.strictEqual((await change({ guildId: G, remove: 'yes' }, SP_OWNER)).status, 302);
      assert.strictEqual(await records.get(G, 'provider', SP_OWNER), null);
    } finally { bridge.setClient(null); }
  });

  server.close();
  chat.stopProcess();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
