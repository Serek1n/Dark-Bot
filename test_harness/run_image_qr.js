// «Картинки (ИИ)» → «QR-коды» (bot/modules/imageQr.js): a QR on a picture is read in its own thread, a Discord login QR is
// removed always, the link of any other goes through the server's link rules with their exceptions — Discord's CDN
// replaced by pictures of real QR codes (test_harness/fixtures/qr-*.png).
process.env.DATABASE_PATH = './data/test_image_qr.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
process.env.IMAGE_MOD_MODELS_DIR = path.join('data', 'test_image_qr_models'); // empty: no model is ready
delete process.env.IMAGE_MOD_QR;
const G = '777000000000000051';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split("\n").slice(0, 8).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const axios = require('axios');
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', `qr-${n}.png`));
  const PICS = { login: fx('login'), invite: fx('invite'), link: fx('link') };
  // a photo-like picture 1920×1080 with the login QR small in a corner, and the same without it
  const noisy = (qr) => {
    const c = createCanvas(1920, 1080); const x = c.getContext('2d');
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 3000; i++) { x.fillStyle = `hsl(${i % 360},60%,${30 + (i % 40)}%)`; x.fillRect(rnd() * 1920, rnd() * 1080, 40, 40); }
    if (qr) { x.fillStyle = '#fff'; x.fillRect(1300, 500, qr.width * 1.5 + 20, qr.height * 1.5 + 20); x.drawImage(qr, 1310, 510, qr.width * 1.5, qr.height * 1.5); }
    return c.toBuffer('image/png');
  };
  PICS.photoqr = noisy(await loadImage(PICS.login));
  PICS.photo = noisy(null);
  axios.get = async (url) => { const name = /\/(\w+)\.png/.exec(url)[1]; if (!PICS[name]) throw new Error('404'); return { data: PICS[name] }; };
  axios.post = async () => { throw new Error('nothing is sent anywhere'); };

  const qr = require('../bot/modules/imageQr');
  const imageMod = require('../bot/modules/imageMod');
  const mc = require('../bot/utils/moduleConfig');

  await test('коды читаются: вход в Discord, приглашение, обычная ссылка', async () => {
    assert.deepStrictEqual(await qr.read(PICS.login), ['https://discord.com/ra/AbCdEf123_-xyz']);
    assert.deepStrictEqual(await qr.read(PICS.invite), ['https://discord.gg/freenitro']);
    assert.deepStrictEqual(await qr.read(PICS.link), ['https://example.org/menu']);
  });

  await test('небольшой код в углу большой картинки находится; на картинке без кода — ничего', async () => {
    assert.deepStrictEqual(await qr.read(PICS.photoqr), ['https://discord.com/ra/AbCdEf123_-xyz']);
    assert.deepStrictEqual(await qr.read(PICS.photo), []);
    assert.deepStrictEqual(await qr.read(Buffer.from('не картинка')), []);
  });

  await test('QR входа в Discord узнаётся в любом виде', () => {
    for (const t of ['https://discord.com/ra/abc', 'https://discordapp.com/ra/x-y_z', 'https://ptb.discord.com/ra/abc', 'discord.com/ra/abc']) assert.ok(qr.isLoginQr(t), t);
    for (const t of ['https://discord.com/channels/1/2', 'https://notdiscord.com/ra/abc', 'https://discord.com.evil/ra/x', 'ra/abc']) assert.ok(!qr.isLoginQr(t), t);
  });

  const msg = (pics, { ch = 'C1' } = {}) => {
    const log = { deleted: false };
    const attachments = new Map(pics.map((p, i) => [String(i), { name: `${p}.png`, contentType: 'image/png', size: 1000, url: `https://cdn.discordapp.com/attachments/1/2/${p}.png`, proxyURL: `https://media.discordapp.net/attachments/1/2/${p}.png` }]));
    const m = {
      id: String(Math.random()).slice(2), content: '', guildId: G, channelId: ch, attachments, embeds: [], author: { id: 'U1', bot: false },
      member: { permissions: { has: () => false }, roles: { cache: new Map() } },
      guild: { id: G, members: { fetch: async () => null }, channels: { cache: new Map() } }, client: { user: { id: 'BOT' } },
      channel: { nsfw: false, send: async () => ({ delete: async () => {} }) },
      delete: async () => { log.deleted = true; }
    };
    return { m, log };
  };
  const only = { sexual: false, suggestive: false, extremism: false, violence: false, selfHarm: false, text: false };
  const settingsWith = (cfg, extra = {}) => { const s = { automodEnabled: true, automodAction: 'delete', automodMuteMinutes: 10, automodRules: '{}', ...extra }; mc.write(s, 'images', { enabled: true, ...only, ...cfg }); return s; };

  await test('QR-коды включены по умолчанию и работают без скачанных моделей', () => {
    assert.strictEqual(mc.read({}, 'images').qr, true);
    const a = imageMod.activeFor(settingsWith({}));
    assert.ok(a?._qr && !a._clip, JSON.stringify(a));
    assert.strictEqual(imageMod.activeFor(settingsWith({ qr: false })), null, 'выключены QR и всё остальное — модуль не работает');
  });

  await test('QR входа в Discord удаляется, даже если ссылки разрешены', async () => {
    const { m, log } = msg(['login']);
    const v = await imageMod.scan(m, settingsWith({}));
    assert.strictEqual(v?.key, 'images'); assert.ok(v.qr); assert.ok(log.deleted);
    const c = await db.ModLog.findOne({ where: { guildId: G, action: 'automod' }, order: [['id', 'DESC']] });
    assert.ok(/QR-код входа в Discord/.test(c.reason), c.reason);
  });

  await test('приглашение в QR — по правилу приглашений; правило выключено — картинка остаётся', async () => {
    let r = msg(['invite']);
    assert.strictEqual(await imageMod.scan(r.m, settingsWith({})), null); assert.ok(!r.log.deleted);
    imageMod._test.cache.clear();
    r = msg(['invite']);
    const v = await imageMod.scan(r.m, settingsWith({}, { automodBlockInvites: true }));
    assert.strictEqual(v?.key, 'invites'); assert.ok(v.reason.includes('в QR-коде')); assert.ok(r.log.deleted);
  });

  await test('ссылка в QR — по правилу ссылок с белым списком и исключениями правила', async () => {
    let r = msg(['link']);
    assert.strictEqual((await imageMod.scan(r.m, settingsWith({}, { automodBlockLinks: true })))?.key, 'links');
    r = msg(['link']);
    assert.strictEqual(await imageMod.scan(r.m, settingsWith({}, { automodBlockLinks: true, automodLinkWhitelist: '["example.org"]' })), null, 'сайт из белого списка');
    r = msg(['link'], { ch: 'C9' });
    assert.strictEqual(await imageMod.scan(r.m, settingsWith({}, { automodBlockLinks: true, automodRules: '{"links":{"ch":["C9"]}}' })), null, 'канал-исключение правила');
  });

  await test('выключатель QR и IMAGE_MOD_QR=off', async () => {
    let r = msg(['login']);
    const off = await imageMod.scan(r.m, settingsWith({ qr: false })); assert.strictEqual(off, null, JSON.stringify(off));
    process.env.IMAGE_MOD_QR = 'off';
    r = msg(['login']);
    try { const v = await imageMod.scan(r.m, settingsWith({})); assert.strictEqual(v, null, JSON.stringify(v)); assert.ok(!r.log.deleted); } finally { delete process.env.IMAGE_MOD_QR; }
    assert.strictEqual(imageMod.status().qr.installed, true);
  });

  await test('«почему удалено»: в карточке нейросети — уверенность, порог и где она это увидела', () => {
    const learn = require('../bot/modules/imageLearn');
    const d = learn.view({ id: 1, userId: 'U1', channelId: 'C1', category: 'violence', score: 0.91, threshold: 0.8, place: 'правый нижний угол, кадр 3', flagged: true, done: '' }).embeds[0].data.description;
    assert.ok(d.includes('91%') && d.includes('80%') && d.includes('Где нейросеть это увидела: правый нижний угол, кадр 3'), d);
    assert.ok(!learn.view({ id: 2, userId: 'U1', category: 'violence', score: 0.9, threshold: 0.8, flagged: true, done: '' }).embeds[0].data.description.includes('Где'));
  });

  qr._test.stop();
  fs.rmSync(process.env.IMAGE_MOD_MODELS_DIR, { recursive: true, force: true });
  console.log(results.join('\n'));
  const total = results.length;
  console.log(`\n${total - failed}/${total} passed`);
  await db.sequelize.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
