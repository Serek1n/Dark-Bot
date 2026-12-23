// Security and failure recovery, with local SQLite and fake providers. No Discord login or real payments.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');
process.env.DATABASE_PATH = './data/test_audit_regressions.sqlite';
process.env.BOT_OWNER_IDS = '';
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(process.env.DATABASE_PATH + suffix, { force: true });
const db = require('../db');
const coins = require('../bot/modules/darkCoins');
const U = '100000000000000223';
const G = '200000000000000223';
const R = '300000000000000223';
const C = '400000000000000223';

async function failing(obj, key, work) {
  const original = obj[key];
  try {
    obj[key] = async () => { throw new Error('injected failure'); };
    await work();
  } finally { obj[key] = original; }
}

async function telegram() {
  const shop = require('../bot/modules/telegramShop');
  const token = 'a'.repeat(32);
  await db.DarkCoinOrder.create({ userId: U, token, packageKey: 's', stars: 50, coins: 100 });
  const update = { update_id: 81, message: { from: { id: 21 }, chat: { id: 21 },
    successful_payment: { telegram_payment_charge_id: 'charge-81', invoice_payload: token, currency: 'XTR', total_amount: 50 } } };
  let updates = [update, { update_id: 82, message: { text: '/terms' } }];
  shop._setFetch(async (url, opts) => {
    assert(opts.signal instanceof AbortSignal);
    return { json: async () => ({ ok: true, result: url.endsWith('getUpdates') ? updates : {} }) };
  });
  await failing(db.TelegramPayment, 'create', () => assert.rejects(shop.pollOnce(), /injected/));
  assert.equal(await db.PlatformSetting.count({ where: { key: 'tg_offset' } }), 0);
  await failing(coins, 'move', () => shop.pollOnce());
  assert.equal((await db.PlatformSetting.findOne({ where: { key: 'tg_offset' } })).value, '83');
  assert.equal(await db.TelegramPayment.count(), 1);
  assert.equal(await coins.balanceOf(U), 0);
  updates = [];
  await shop.pollOnce();
  assert.equal(await db.TelegramPayment.count(), 0);
  assert.equal(await coins.balanceOf(U), 100);
  updates = [{ ...update, update_id: 83 }];
  await shop.pollOnce();
  assert.equal(await coins.balanceOf(U), 100);

  const other = '100000000000000224';
  for (const suffix of ['b', 'c']) {
    const invoice = suffix.repeat(32);
    await db.DarkCoinOrder.create({ userId: other, token: invoice, packageKey: 's', stars: 50, coins: 100 });
    const credited = await shop.creditPurchase({ ...update.message.successful_payment, invoice_payload: invoice,
      telegram_payment_charge_id: 'p'.repeat(80) + '/' + suffix }, 22);
    assert(credited.credited);
  }
  assert.equal(await coins.balanceOf(other), 200);
}

async function platega() {
  const rub = require('../bot/modules/rubShop');
  const sp = require('../bot/modules/supportPack');
  const refund = { status: 'CHARGEBACKED' };
  const make = (packageKey) => db.RubOrder.create({ userId: U, packageKey, coins: 40, amount: 99, status: 'paid' });
  const order = await make('s');
  await failing(coins, 'move', () => assert.rejects(rub.applyStatus(order, refund), /injected/));
  assert.equal((await order.reload()).status, 'paid');
  assert.equal(await coins.balanceOf(U), 100);
  await Promise.all([rub.applyStatus(order, refund), rub.applyStatus(order, refund)]);
  assert.equal((await order.reload()).status, 'chargeback');
  assert.equal(await coins.balanceOf(U), 60);
  await sp.extend(U, 2, 'rub');
  const pack = await make('sp_month');
  await failing(sp, 'extend', () => assert.rejects(rub.applyStatus(pack, refund), /injected/));
  assert.equal((await pack.reload()).status, 'paid');
  await rub.applyStatus(pack, refund);
  await rub.applyStatus(pack, refund);
  assert.equal((await sp.status(U)).rubMonths, 1);

  process.env.PLATEGA_MERCHANT_ID = 'mock';
  process.env.PLATEGA_SECRET = 'mock';
  process.env.WEB_BASE_URL = 'https://dark.example';
  await rub.setEmail(U, 'buyer@example.com');
  const timeout = AbortSignal.timeout;
  let calls = 0;
  try {
    AbortSignal.timeout = (ms) => { assert.equal(ms, 15000); calls++; return timeout(5); };
    rub._setFetch(async (url, { signal }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no timeout')), 300);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
    }));
    await assert.rejects(rub.createPayment(U, { pkg: 's' }), { name: 'TimeoutError' });
    assert.equal((await rub.ping()).ok, false);
    assert.equal(calls, 2);
  } finally { AbortSignal.timeout = timeout; }
}

async function automation() {
  const bridge = require('../web/botBridge');
  const cc = require('../bot/modules/customCommands');
  const scripts = require('../bot/modules/scripts');
  const role = { id: R, position: 2, permissions: new PermissionsBitField() };
  const actions = [];
  const member = { id: U, user: { id: U }, roles: { highest: { position: 4 }, cache: new Map(),
    add: async () => actions.push('give'), remove: async () => actions.push('take') }, permissions: new PermissionsBitField() };
  const me = { permissions: new PermissionsBitField(P.ManageRoles), roles: { highest: { position: 10 } } };
  const channel = { id: C, guildId: G, isTextBased: () => true, send: async () => actions.push('send'),
    permissionsFor: (m) => new PermissionsBitField(m === me ? P.Administrator : 0n) };
  const guild = { id: G, ownerId: 'owner', channels: { cache: new Map([[C, channel]]) }, roles: { cache: new Map([[R, role]]) },
    members: { me, cache: new Map([[U, member]]), fetch: async (id) => id === U ? member : null } };
  bridge.setClient({ guilds: { cache: new Map([[G, guild]]) } });
  const rule = { updatedBy: U, actions: { giveRole: R } };
  const run = (r) => cc.runActionsDetailed(r, { guild, member });
  await run({ ...rule, updatedBy: null });
  assert.deepEqual(actions, []);
  await run(rule);
  assert.deepEqual(actions, ['give']);
  for (const perm of [P.ModerateMembers, P.ManageMessages, P.MentionEveryone]) {
    role.permissions = new PermissionsBitField(perm);
    await run(rule);
    member.roles.cache.set(R, role);
    await run({ ...rule, actions: { takeRole: R } });
    member.roles.cache.clear();
  }
  assert.deepEqual(actions, ['give']);
  role.permissions = new PermissionsBitField();
  role.position = 5;
  await run(rule);
  const guard = await require('../web/utils/automationGuard').automationGuard(G, U, true);
  assert(guard.checkScript({ code: 'addRole("' + R + '")' }));
  assert(guard.checkScript({ code: 'send("' + C + '", "x")' }));
  const script = { id: 1, updatedBy: U, name: 'check' };
  const ctx = { guild, member, script };
  const result = await scripts._test.applyEffects([{ type: 'addRole', roleId: R }, { type: 'removeRole', roleId: R },
    { type: 'send', channelId: C, message: 'x' }], ctx);
  assert.deepEqual(result.errors.map((e) => e.code), ['role', 'role', 'no_access']);
  assert.equal((await scripts.run(script, { guild, channel }, {})).skipped, 'no_access');
  assert.equal((await scripts.run({ ...script, updatedBy: null }, { guild }, {})).skipped, 'no_access');
  assert.deepEqual(actions, ['give']);
  role.position = 2;
  const goals = require('../bot/modules/econ/goals');
  for (const perm of [P.Administrator, 0n]) {
    const goal = await db.EconomyGoal.create({ guildId: G, title: 'goal', target: 1, raised: 1, action: 'role', roleId: R, endsAt: new Date() });
    await db.EconomyGoalContrib.create({ goalId: goal.id, userId: U, amount: 1 });
    role.permissions = new PermissionsBitField(perm);
    await goals.complete(goal, { guildId: G });
    assert.equal(actions.length, perm ? 1 : 2);
  }
  bridge.setClient(null);
}

async function nativeInstallers() {
  const tar = require('tar');
  const path = require('node:path');
  const { pipeline } = require('node:stream/promises');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dark-install-'));
  try {
    const file = path.join(root, 'test.tgz');
    fs.mkdirSync(path.join(root, 'binary'));
    fs.writeFileSync(path.join(root, 'binary', 'test'), 'ok');
    tar.createSync({ file, cwd: root, gzip: true }, ['binary/test']);
    const cwd = fs.mkdtempSync(path.join(root, 'sqlite-'));
    tar.extract({ file, cwd, strip: 1, sync: true });
    assert.equal(fs.readFileSync(path.join(cwd, 'test'), 'utf8'), 'ok');
    const opus = fs.mkdtempSync(path.join(root, 'opus-'));
    await pipeline(fs.createReadStream(file), tar.extract({ cwd: opus, strip: 1 }));
    assert.equal(fs.readFileSync(path.join(opus, 'test'), 'utf8'), 'ok');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

async function downloads() {
  const safe = require('../bot/utils/safeImage');
  for (const ip of ['2002:1234::1', '64:ff9b:1:abcd::1', '::c000:201', '::127.0.0.1']) assert(safe.isPrivateIp(ip), ip);
  for (const ip of ['2606:4700:4700::1111', '8.8.8.8']) assert(!safe.isPrivateIp(ip), ip);
  const axios = require('axios');
  const get = axios.get;
  let options;
  try {
    axios.get = async (url, opts) => { options = opts; return { data: 'a', headers: { 'content-type': 'image/png' } }; };
    await safe.fetchAvatar('https://example.com/image.png');
    assert.equal(options.proxy, false);
    assert.equal(options.maxRedirects, 0);
  } finally { axios.get = get; }
  const docker = fs.readFileSync('Dockerfile', 'utf8');
  assert.match(docker, /releases\/download\/\d{4}\.\d{2}\.\d{2}\/yt-dlp/);
  assert.match(docker, /[a-f0-9]{64} {2}\/usr\/local\/bin\/yt-dlp' \| sha256sum -c -/);
  assert(docker.includes("node -e \"require('sqlite3')\""));
  assert(docker.indexOf('sha256sum') < docker.indexOf('chmod'));
}

(async () => {
  await db.init();
  for (const check of [telegram, platega, automation, downloads, nativeInstallers]) {
    await check();
    console.log('✅ ' + check.name);
  }
  await db.sequelize.close();
})().catch((err) => { console.error(err); process.exit(1); });
