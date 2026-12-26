const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dark-followups-'));
process.env.DATABASE_PATH = path.join(directory, 'release.sqlite');
process.env.BACKUP_COPY_DIR = '';
process.env.DISCORD_CLIENT_ID = '123456789012345678';
process.env.DISCORD_CLIENT_SECRET = 'fixture-local-only';
process.env.SESSION_SECRET = 'local-test-only-abcde987654321';

const db = require('../db');
const records = require('../bot/utils/records');
const plans = require('../bot/modules/giveawayPlans');
const { checkpoint, inspect } = require('../bot/modules/econ/reconcile');
const ledger = require('../bot/modules/econ/ledger');
const { observationStatus, observe } = require('../bot/modules/operations');
const { makeGuild, makeMember, makeChannel } = require('./mock');
const G = '777000000000000001', U = '100000000000000001', C = '200000000000000001';

async function main() {
  await db.init();
  const bridge = require('../web/botBridge');
  const server = require('../web').app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${server.address().port}/healthz`;
    for (const [client, status, bot] of [[null, 200, null], [{ isReady: () => true }, 200, true], [{ isReady: () => false }, 503, false]]) {
      bridge.setClient(client);
      const response = await fetch(url);
      assert.equal(response.status, status);
      assert.equal((await response.json()).bot, bot);
    }
    console.log('Health check distinguishes panel-only, ready and disconnected');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const now = Date.now();
  await records.set(G, 'observation', 'config', { until: now + 60_000 });
  assert.equal((await observationStatus(G, now)).endingSoon, true);
  assert.equal((await observationStatus(G, now + 120_000)).expired, true);
  await records.remove(G, 'observation', 'config');
  assert.equal(await observe(G, 'test', 'test', U), false);
  console.log('Observation deadline and manual reactivation');

  await db.MemberProfile.create({ guildId: G, userId: U, balance: 100, crystals: 5 });
  await ledger.earn(G, U, 'voice', 'coins', 8);
  assert.equal(await checkpoint(G, U, U), true);
  await ledger.give(G, U, 'balance', 12, 'admin');
  await db.inTransaction(async (transaction) => {
    await require('../bot/modules/wallet').credit(G, U, 'balance', 7, transaction);
    await ledger.earn(G, U, 'voice', 'coins', 7, transaction);
  });
  assert.equal((await inspect(G, U)).balances[0].difference, 0);
  await db.MemberProfile.update({ balance: 120 }, { where: { guildId: G, userId: U } });
  const result = await inspect(G, U);
  assert.deepEqual(result.balances[0], { currency: 'coins', expected: 119, actual: 120, difference: 1 });
  assert.deepEqual(result.sources.map(({ kind, amount }) => [kind, amount]), [['admin', 12], ['voice', 7]]);
  assert.equal(await inspect('other', U), null);
  console.log('Checkpoint reconciles journal and same-day income, detects drift');

  let posts = 0;
  let allowed = true;
  const member = makeMember(U);
  member.permissions.has = () => allowed;
  const channel = makeChannel(C, {
    permissionsFor: () => ({ has: () => true }),
    send: async () => ({ id: String(++posts) })
  });
  const guild = makeGuild({ id: G, channels: { cache: new Map([[C, channel]]) }, members: { me: makeMember('bot'), fetch: async () => member } });
  const client = { guilds: { cache: new Map([[G, guild]]) } };
  const form = plans.readForm({ channelId: C, prize: 'Test prize', winners: '1', duration: '1h' });
  assert.ok(await plans.save(G, U, form));
  const key = await plans.save(G, U, form, { at: now + 1000 });
  await plans.tick(client, now);
  assert.equal(posts, 0);
  await Promise.all([plans.tick(client, now + 1200), plans.tick(client, now + 1200)]);
  assert.equal(posts, 1);
  assert.equal((await records.get(G, 'giveaway_plan', key)).state, 'published');
  const denied = await plans.save(G, U, form, { at: now + 2000 });
  allowed = false;
  await plans.tick(client, now + 2500);
  assert.equal(posts, 1);
  assert.equal((await records.get(G, 'giveaway_plan', denied)).state, 'failed');
  console.log('Scheduled giveaways publish once and recheck organizer permissions');

  await records.set(G, 'log_delivery', 'messages', { webhookId: 'w1', threadId: 't1', at: now, ok: true, lastSuccess: now }, new Date(now + 60000));
  const logs = require('../bot/modules/serverLog');
  assert.equal((await logs.storedDeliveryStatus(G, 'w1', { messages: 't1' })).messages.lastSuccess, now);
  assert.deepEqual(await logs.storedDeliveryStatus(G, 'w2', { messages: 't1' }), {});
  console.log('Persistent log status is bound to the active webhook and thread');

  execFileSync(process.execPath, ['scripts/backup-db.js', 'restore-test'], { env: process.env, stdio: 'pipe' });
  const backupDirectory = path.join(directory, 'backups');
  const backup = fs.readdirSync(backupDirectory).find((name) => name.endsWith('-restore-test.sqlite'));
  const restored = path.join(directory, 'restored.sqlite');
  fs.copyFileSync(path.join(backupDirectory, backup), restored);
  const reopened = new DatabaseSync(restored);
  try {
    assert.equal(reopened.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(reopened.prepare('SELECT balance FROM member_profiles WHERE guildId=? AND userId=?').get(G, U).balance, 120);
    assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM giveaways WHERE guildId=?').get(G).n, 1);
  } finally { reopened.close(); }
  console.log('Backup restores economy and giveaways into an independent SQLite database');
  const older = Date.now() - 120000;
  const interrupted = await plans.save(G, U, form, { at: older });
  await records.set(G, 'giveaway_plan', interrupted, { form, userId: U, at: older, state: 'publishing', startedAt: older, linked: true });
  const linked = await db.Giveaway.create({ guildId: G, channelId: C, hostId: U, prize: form.prize,
    endsAt: new Date(), planKey: interrupted });
  client.user = { id: 'bot' };
  client.channels = { fetch: async () => ({ messages: { fetch: async () => [
    { author: { id: U }, id: 'wrong', components: [{ components: [{ customId: `gw:${linked.id}` }] }] },
    { author: { id: 'bot' }, id: 'posted', components: [{ components: [{ customId: `gw:${linked.id}` }] }] }
  ] } }) };
  await plans.tick(client);
  assert.equal((await records.get(G, 'giveaway_plan', interrupted)).state, 'published');
  assert.equal((await linked.reload()).messageId, 'posted');
  assert.equal(posts, 1, 'recovery does not post an already published card');

  const other = path.join(backupDirectory, 'foreign-project-2020-01-01-00-00-00-000-daily.sqlite');
  fs.copyFileSync(restored, other);
  for (let i = 0; i < 8; i++) {
    fs.copyFileSync(restored, path.join(backupDirectory, `${path.basename(process.env.DATABASE_PATH)}--2020-01-01-00-00-00-00${i}-daily.sqlite`));
  }
  execFileSync(process.execPath, ['scripts/backup-db.js', 'daily'], { env: process.env, stdio: 'pipe' });
  assert(fs.existsSync(other), 'rotating one database leaves other snapshots alone');
  assert.equal(fs.readdirSync(backupDirectory).filter((name) => name.startsWith(`${path.basename(process.env.DATABASE_PATH)}--`) && name.endsWith('-daily.sqlite')).length, 7);
  const secondary = path.join(directory, 'secondary');
  fs.mkdirSync(secondary);
  const unrelated = path.join(secondary, 'another-service-2020-01-01-00-00-00-000-daily.sqlite');
  fs.copyFileSync(restored, unrelated);
  execFileSync(process.execPath, ['scripts/backup-db.js', 'daily'], {
    env: { ...process.env, BACKUP_COPY_DIR: secondary }, stdio: 'pipe'
  });
  assert(fs.existsSync(unrelated));
  assert.equal(fs.readdirSync(secondary).length, 2);
  console.log('Interrupted publication is reconciled and both backup destinations are isolated');

}

main().catch((err) => { console.error(err); process.exitCode = 1; }).finally(async () => {
  await db.sequelize.close();
  fs.rmSync(directory, { force: true, recursive: true });
});
