// The fixes of the 4.0 check: the automod word rules see through styled letters, look-alikes, symbols and repeated
// letters; the test access can never be an owner of the bot; a change by an owner of the bot on someone's server goes into
// that server's panel log.
const path = require('path'); const assert = require('assert'); const { EventEmitter } = require('events');

const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const { containsProfanity } = require('../bot/utils/profanity');
  const { containsExtremist } = require('../bot/utils/extremist');
  const { containsPolitics } = require('../bot/utils/politics');
  const fold = require('../bot/utils/textFold');

  await test('profanity: the usual tricks do not hide a word', () => {
    const hidden = ['хууууй', 'ххххуй', 'пиииздец', 'бляяяядь', 'ｆｕｃｋ', '𝐟𝐮𝐜𝐤', 'ⓕⓤⓒⓚ', 'ѕhit', 'бл@дь', 'х​уй', 'сyка', 'еб@ть'];
    const missed = hidden.filter((t) => !containsProfanity(t));
    assert.deepStrictEqual(missed, []);
  });

  await test('profanity: ordinary words stay clean', () => {
    const plain = ['хлеб', 'требует', 'класс', 'class', 'рассказ', 'страхуй', 'застрахуйте', 'ассоциация', 'потребляю', 'оскорбление',
      'суббота', 'бассейн', 'учебник', 'колбаса', 'вахта', 'рубля', 'shiitake', 'assist', 'hello world', 'блатной', 'бладхаунд', 'Скорее всего'];
    assert.deepStrictEqual(plain.filter((t) => containsProfanity(t)), []);
  });

  await test('own banned words: caught in any form, no match on a shorter word', () => {
    const words = require('../bot/modules/automod').FILTERS.find((f) => f.key === 'words');
    const s = { automodBannedWords: JSON.stringify(['казино', 'Ссора', 'c++']) };
    for (const t of ['казино', 'КАЗИНО', 'кааазино', 'ｋазино', 'kaзинo', 'к​азино', 'мы в казино', 'ссора', 'c++']) assert(words.test(s, t), t);
    for (const t of ['наказ', 'сора', 'ссорился', 'c+', 'обычный текст']) assert(!words.test(s, t), t);
  });

  await test('nazi codes and politics: styled digits and invisible characters', () => {
    assert(containsExtremist('１４８８') && containsExtremist('14​88') && !containsExtremist('214880'));
    assert(containsPolitics('ｐｕｔｉｎ') && containsPolitics('пу​тин') && !containsPolitics('распутин') && !containsPolitics('свой'));
  });

  await test('the text fold keeps «й» and turns «ё» into «е»', () => {
    assert.strictEqual(fold.base('Хуйня ЁЖ'), 'хуйня еж');
    assert(fold.variants('кооот').includes('кот'));
  });

  await test('the test access is never an owner of the bot', () => {
    const was = { d: process.env.DEMO_USER_ID, o: process.env.BOT_OWNER_IDS };
    try {
      const { demoId } = require('../web/routes/auth');
      process.env.BOT_OWNER_IDS = '700000000000000011, 700000000000000012';
      process.env.DEMO_USER_ID = '700000000000000012';
      assert.strictEqual(demoId(), '100000000000000777');
      process.env.DEMO_USER_ID = '700000000000000099';
      assert.strictEqual(demoId(), '700000000000000099');
    } finally {
      if (was.d === undefined) delete process.env.DEMO_USER_ID; else process.env.DEMO_USER_ID = was.d;
      if (was.o === undefined) delete process.env.BOT_OWNER_IDS; else process.env.BOT_OWNER_IDS = was.o;
    }
  });

  await test('a change by an owner of the bot goes into the server panel log', async () => {
    const auditFile = require.resolve(path.join('..', 'web', 'utils', 'audit.js'));
    const calls = [];
    require.cache[auditFile] = { id: auditFile, filename: auditFile, loaded: true, exports: { record: async (...a) => { calls.push(a); } } };
    const { panelAudit } = require('../web/middleware/panelAudit');
    const run = async (access, guildAccess) => {
      const res = new EventEmitter(); res.statusCode = 302;
      const req = { method: 'POST', originalUrl: '/dashboard/800000000000000001/leveling', user: null, access, guildAccess };
      await panelAudit(req, res, () => {});
      res.emit('finish');
    };
    await run({ full: true }, { viaOwnerOverride: true });
    await run({ full: true }, { manageable: true, owner: true }); // the server's own admin: not logged, as before
    await run({ full: false }, { manageable: false }); // delegated rights: logged, as before
    assert.strictEqual(calls.length, 2);
    assert(/^Владелец бота: POST \/leveling$/.test(calls[0][3]), calls[0][3]);
    assert.strictEqual(calls[1][3], 'POST /leveling');
  });

  console.log(results.join('\n'));
  console.log(failed ? `\n${failed} failed` : `\nall ${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
