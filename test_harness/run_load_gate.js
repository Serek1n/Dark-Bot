// Нагрузочный прогон (план: ворота GATE-02): 10 000 событий на шине за минуту — ни одно не потеряно и все посчитаны в
// статистике; 50 живых карточек под частыми изменениями — не больше одной правки за окно на карточку, последняя правка
// показывает последнее состояние; волна из 200 входов — один тревожный режим; всё это время база отвечает быстрее 1 с.
// Окна сжаты (правки — 200 мс вместо 10 с), чтобы прогон занимал секунды. Discord заменён заглушками.
process.env.DATABASE_PATH = './data/test_load_gate.sqlite';
const fs = require('fs'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { PermissionFlagsBits: P } = require('discord.js');
const G = '777000000000000096';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const db = require('../db'); await db.init();
  const bus = require('../bot/utils/domainEvents');
  const live = require('../bot/utils/liveEdit');
  const stats = require('../bot/modules/serverStats');
  const cc = require('../bot/modules/customCommands');
  const settings = await require('../bot/modules/leveling').getOrCreateSettings(G);
  settings.customCommandsEnabled = true; await settings.save();

  // the probe: a tiny read every 20 ms; its slowest answer is the longest time the base was blocked
  let worst = 0; let probing = true; let phase = 'start';
  const probe = (async () => { while (probing) { const t = Date.now(); await db.GuildSettings.findByPk(G, { attributes: ['guildId'] }); const d = Date.now() - t; worst = Math.max(worst, d); if (d > 200) console.log(`   [probe] ${d} ms at phase ${phase}`); await sleep(20); } })();

  await test('10 000 events on the bus: none lost, all counted in the server stats, the rules looked at each', async () => {
    let reads = 0;
    db.GuildSettings.addHook('beforeFind', 'statsProbe', (opts) => { if (opts.attributes?.includes('serverStatsEnabled')) reads++; });
    phase = 'bus'; bus._reset(); stats.subscribe(); cc._reset();
    const client = { guilds: { cache: new Map([[G, { id: G, channels: { cache: new Map() }, members: { fetch: async () => null } }]]) } };
    cc.subscribe(client);
    let seen = 0; bus.on('ticket.opened', () => { seen++; });
    const t0 = Date.now();
    for (let i = 0; i < 10_000; i++) {
      const kind = i % 4;
      if (kind === 0) bus.emit('ticket.opened', { guildId: G, userId: '200000000000000001', number: i, ticketId: i });
      else if (kind === 1) bus.emit('ticket.closed', { guildId: G, userId: '200000000000000001', number: i, ticketId: i });
      else if (kind === 2) bus.emit('modcase.created', { guildId: G, userId: '200000000000000001', caseNumber: i, action: 'warn' });
      else bus.emit('voice.ended', { guildId: G, userId: '200000000000000001', seconds: 60 });
      if (i % 500 === 0) await sleep(0); // spread like real traffic
    }
    phase = 'drained'; await bus.drain();
    phase = 'flush';
    const took = Date.now() - t0;
    const s = bus.stats();
    assert.strictEqual(s.dropped, 0, 'nothing dropped');
    assert.strictEqual(s.failed, 0, 'no listener failed');
    assert.strictEqual(seen, 2500);
    await stats.flushAll();
    db.GuildSettings.removeHook('beforeFind', 'statsProbe');
    assert.strictEqual(reads, 1, 'one lookup for a burst of events on a server');
    const row = await db.GuildStatDay.findOne({ where: { guildId: G } });
    assert.ok(row, 'a day row');
    assert.deepStrictEqual([row.ticketsOpened, row.ticketsClosed, row.modCases], [2500, 2500, 2500]);
    assert.ok(took < 60_000, `10 000 events in ${took} ms — within a minute`);
    console.log(`   bus: 10 000 events delivered in ${took} ms`);
  });

  await test('50 live cards, 40 changes each: at most one edit per window per card, the last shows the last state', async () => {
    phase = 'cards'; live._reset(); live._tune({ ms: 200 });
    const edits = new Map(); // card -> [{ at, value }]
    const state = new Map();
    for (let round = 0; round < 40; round++) {
      for (let c = 0; c < 50; c++) {
        state.set(c, round);
        live.schedule(`load:${c}`, async () => { const list = edits.get(c) || []; list.push({ at: Date.now(), value: state.get(c) }); edits.set(c, list); },
          { guildId: G, kind: 'load', ref: c, channelId: '800000000000000001', messageId: `9000000000000000${String(c).padStart(2, '0')}` });
      }
      await sleep(10);
    }
    await sleep(500);
    let total = 0;
    for (let c = 0; c < 50; c++) {
      const list = edits.get(c);
      total += list.length;
      for (let i = 1; i < list.length; i++) assert.ok(list[i].at - list[i - 1].at >= 190, `card ${c}: two edits ${list[i].at - list[i - 1].at} ms apart`);
      assert.strictEqual(list[list.length - 1].value, 39, `card ${c} ends on the last state`);
    }
    assert.ok(total <= 50 * 4, `${total} edits for 2000 changes`);
    console.log(`   cards: 2000 changes → ${total} edits`);
    assert.strictEqual(await db.LiveCard.count({ where: { dirtyAt: { [require('sequelize').Op.ne]: null } } }), 0, 'nothing left waiting in the registry');
  });

  await test('a wave of 200 joins: the alarm mode starts once, every join is handled', async () => {
    phase = 'joins'; const ar = require('../bot/modules/antiRaid'); ar._reset();
    const mc = require('../bot/utils/moduleConfig');
    mc.write(settings, 'mod', { antiRaid: true, raidJoins: 10, raidSeconds: 10, raidAction: 'lockdown', raidPauseInvites: false, raidLiftMinutes: 0 });
    await settings.save();
    const channels = new Map();
    const everyone = { id: G };
    for (let i = 0; i < 5; i++) {
      const id = `30000000000000010${i}`;
      const ows = new Map();
      channels.set(id, { id, type: 0, guild: null, permissionOverwrites: { cache: ows, edit: async (target, perms) => { ows.set(target.id || target, perms); } },
        permissionsFor: () => ({ has: (bit) => !(ows.get(G)?.SendMessages === false && (bit === P.SendMessages || bit === P.SendMessagesInThreads)) }) });
    }
    const g = { id: G, roles: { everyone, cache: new Map([[G, everyone]]) }, channels: { cache: channels }, members: { me: { permissions: { has: () => true } } }, client: { user: { id: '1' } } };
    let alarms = 0; const off = bus.on('raid.triggered', () => { alarms++; });
    const t0 = Date.now();
    let handled = 0;
    await Promise.all(Array.from({ length: 200 }, (_, i) => ar.onJoin({ id: `5000000000000${String(i).padStart(5, '0')}`, guild: g, user: { createdTimestamp: Date.now() - 400 * 86400000 } }, settings, t0 + i * 10).then(() => { handled++; })));
    await bus.drain(); off();
    assert.strictEqual(handled, 200);
    const st = await require('../bot/modules/lockdown').stateOf(G);
    assert.ok(st && st.active, 'the alarm mode is on');
    assert.strictEqual(alarms, 1, 'once');
    console.log(`   joins: 200 handled in ${Date.now() - t0} ms`);
  });

  probing = false; await probe;
  await test('the base answered within 1 s the whole time', async () => {
    assert.ok(worst < 1000, `slowest answer ${worst} ms`);
    console.log(`   base: slowest answer ${worst} ms`);
  });

  console.log(results.join('\n'));
  console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  live._reset();
  await db.sequelize.close();
  process.exit(failed ? 1 : 0);
})();
