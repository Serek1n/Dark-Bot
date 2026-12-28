// Master TZ, stage 5: mini-games against a member — the judges, the invitation (only the opponent accepts), the bets held
// from both players at once (escrow), the tax to the treasury, the refund on a draw, a decline or a timeout, the lock on
// two clicks at once, the return of held bets after a restart, the duel card, the statistics and the routing of /fun.
process.env.DATABASE_PATH = './data/test_minigames_pvp.sqlite';
const fs = require('fs'); const path = require('path');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));

const PNG = (b) => Buffer.isBuffer(b) && b.slice(1, 4).toString() === 'PNG';
const G = '777000000000000042';
const A = '100000000000000001'; const B = '100000000000000002'; const C = '100000000000000003';
const user = (id, name) => ({ id, username: name, globalName: name, bot: false, displayAvatarURL: () => null });

/** A slash command or a button press: remembers what the bot answered. */
function fakeInteraction({ userId, customId = null, options = {} }) {
  const out = { replies: [], updates: [], edits: [], deferred: false };
  const i = {
    out, guildId: G, channelId: '200000000000000001', guild: { name: 'Тест' },
    user: user(userId, `u${userId.slice(-1)}`), member: { displayName: `u${userId.slice(-1)}` }, customId,
    isButton: () => Boolean(customId),
    options: {
      getSubcommand: () => options.sub, getUser: (k) => options[k] || null, getInteger: (k) => options[k] ?? null, getString: (k) => options[k] ?? null
    },
    reply: async (p) => { out.replies.push(p); return p; },
    update: async (p) => { out.updates.push(p); return p; },
    editReply: async (p) => { out.edits.push(p); return p; },
    deferUpdate: async () => { out.deferred = true; },
    deferReply: async () => { out.deferred = true; }
  };
  return i;
}
const textOf = (p) => JSON.stringify(p || {});
const lastSaid = (i) => textOf(i.out.replies.at(-1));

(async () => {
  const db = require('../db'); await db.init();
  const { MemberProfile, EconomyHold, GuildSettings, MiniGameStats } = db;
  const pvp = require('../bot/modules/funPvp');
  const ledger = require('../bot/modules/econ/ledger');
  const mc = require('../bot/utils/moduleConfig');
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.stack.split('\n').slice(0, 3).join(' | ') }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };

  const settings = await GuildSettings.create({ guildId: G, currencyName: 'монет', questConfig: JSON.stringify({ enabled: false }) }); // quests pay for duels: off, the bets are checked to the coin
  const cfg = { ...mc.read(settings, 'fun'), bets: true, betMin: 1, betMax: 1000, dailyWinCap: 0, taxPct: 10 };
  mc.write(settings, 'fun', cfg); await settings.save();
  const setBalance = async (id, n) => { const [p] = await MemberProfile.findOrCreate({ where: { guildId: G, userId: id }, defaults: { guildId: G, userId: id } }); await p.update({ balance: n }); };
  const bal = async (id) => Number((await MemberProfile.findOne({ where: { guildId: G, userId: id } }))?.balance || 0);
  const idOf = (payload, action) => { const all = JSON.stringify(payload); const m = new RegExp(`pvp:${action}:([0-9a-f]+)`).exec(all); return m && m[1]; };
  /** Starts a duel from A to B and returns its id. */
  const duel = async (game, bet, extra = {}) => {
    const i = fakeInteraction({ userId: A });
    await pvp.challenge({ interaction: i, game, opponent: user(B, 'Боб'), bet, opts: {}, cfg: { ...cfg, ...extra }, settings, look: null });
    const id = idOf(i.out.replies[0], 'accept');
    assert(id, `no invitation: ${lastSaid(i)}`);
    return id;
  };
  const press = async (userId, customId) => { const i = fakeInteraction({ userId, customId }); await pvp.handle(i); return i; };

  // ---- the judges ----
  await test('rock-paper-scissors: every pair is judged right', async () => {
    assert(pvp.judgeRps('rock', 'scissors') === 'a' && pvp.judgeRps('scissors', 'paper') === 'a' && pvp.judgeRps('paper', 'rock') === 'a', 'a wins');
    assert(pvp.judgeRps('rock', 'paper') === 'b' && pvp.judgeRps('paper', 'paper') === 'draw', 'b / draw');
  });
  await test('tic-tac-toe: lines, a full board, a game going on; the bot blocks a line and takes a win', async () => {
    assert(pvp.judgeBoard(['X', 'X', 'X', null, 'O', 'O', null, null, null]) === 'X', 'row');
    assert(pvp.judgeBoard(['O', 'X', null, 'X', 'O', null, null, null, 'O']) === 'O', 'diagonal');
    assert(pvp.judgeBoard(['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']) === 'draw', 'full');
    assert(pvp.judgeBoard(Array(9).fill(null)) === null, 'empty');
    assert(pvp.aiMove(['X', 'X', null, null, 'O', null, null, null, null], 'O', 0) === 2, 'blocks');
    assert(pvp.aiMove(['O', 'O', null, 'X', 'X', null, 'X', null, null], 'O', 0) === 2, 'wins');
    assert(pvp.aiMove(['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X'], 'O', 0) === null, 'no move on a full board');
  });
  await test('blackjack: aces count 11 or 1, the deck has 52 different cards', async () => {
    assert(pvp.handValue(['A♠', 'K♥']) === 21 && pvp.handValue(['A♠', 'A♥', '9♦']) === 21 && pvp.handValue(['K♠', 'Q♥', '5♦']) === 25, 'values');
    const d = pvp.newDeck(); assert(d.length === 52 && new Set(d).size === 52, 'deck');
  });

  // ---- the invitation ----
  await test('a challenge: not oneself, not a bot, not when duels are off; the opponent is pinged', async () => {
    let i = fakeInteraction({ userId: A });
    await pvp.challenge({ interaction: i, game: 'rps', opponent: user(A, 'я'), cfg, settings }); assert(/самого себя/.test(lastSaid(i)), 'self');
    i = fakeInteraction({ userId: A });
    await pvp.challenge({ interaction: i, game: 'rps', opponent: { ...user(C, 'бот'), bot: true }, cfg, settings }); assert(/Боты не играют/.test(lastSaid(i)), 'bot');
    i = fakeInteraction({ userId: A });
    await pvp.challenge({ interaction: i, game: 'rps', opponent: user(B, 'Боб'), cfg: { ...cfg, pvp: false }, settings }); assert(/выключены/.test(lastSaid(i)), 'off');
    const id = await duel('rps', 0);
    const inv = pvp.matches.get(id);
    assert(inv.state === 'invite', 'invite');
  });
  await test('only the opponent accepts or declines, only the challenger cancels; a third member is refused', async () => {
    const id = await duel('rps', 0);
    let i = await press(C, `pvp:accept:${id}`); assert(/не вам/.test(lastSaid(i)) && pvp.matches.get(id).state === 'invite', 'third accept');
    i = await press(A, `pvp:accept:${id}`); assert(/Ждём ответа/.test(lastSaid(i)), 'challenger accept');
    i = await press(A, `pvp:decline:${id}`); assert(/только соперник/.test(lastSaid(i)), 'challenger decline');
    i = await press(B, `pvp:cancel:${id}`); assert(/только тот, кто его сделал/.test(lastSaid(i)), 'opponent cancel');
    i = await press(C, `pvp:decline:${id}`); assert(pvp.matches.get(id).state === 'invite', 'third decline');
    i = await press(B, `pvp:decline:${id}`); assert(pvp.matches.get(id).state === 'done' && /отклонил/.test(textOf(i.out.updates[0])), 'declined');
  });

  // ---- the money ----
  await test('accepting holds both bets at once; one who cannot pay — nothing is held from anyone', async () => {
    await setBalance(A, 100); await setBalance(B, 100);
    const id = await duel('rps', 40);
    await setBalance(B, 10); // spent it meanwhile
    const i = await press(B, `pvp:accept:${id}`);
    assert(/не хватает/.test(textOf(i.out.updates[0])), textOf(i.out.updates[0]));
    assert(await bal(A) === 100 && await bal(B) === 10, `${await bal(A)} / ${await bal(B)}`);
    assert(await EconomyHold.count({ where: { toId: `pvp:${id}` } }) === 0, 'no holds');
  });
  await test('rps duel with a bet: hidden moves, a winner gets 2 × bet − tax, the tax goes to the treasury', async () => {
    await setBalance(A, 100); await setBalance(B, 100);
    const before = await ledger.treasuryOf(G);
    const id = await duel('rps', 40);
    await press(B, `pvp:accept:${id}`);
    assert(await bal(A) === 60 && await bal(B) === 60, 'held from both');
    assert(await EconomyHold.count({ where: { toId: `pvp:${id}`, status: 'escrow' } }) === 2, 'two escrow rows');
    const later = new Date(Date.now() + 31 * 60_000);
    assert(await pvp.recoverEscrows({ now: later, expiredOnly: true }) === 0, 'live game keeps both expired bets');
    const extended = await EconomyHold.findAll({ where: { toId: `pvp:${id}`, status: 'escrow' } });
    assert(extended.length === 2 && extended.every((h) => +h.releaseAt > +later), 'live bets get a fresh deadline');
    const m1 = await press(A, `pvp:move:${id}:paper`);
    assert(m1.out.replies[0].flags && /зафиксирован/.test(lastSaid(m1)), 'ephemeral confirmation');
    const third = await press(C, `pvp:move:${id}:rock`); assert(/не участвуете/.test(lastSaid(third)), 'a third member cannot move');
    await press(A, `pvp:move:${id}:scissors`); // changed before B moved
    await press(B, `pvp:move:${id}:paper`);
    assert(await bal(A) === 60 + 80 - 4 && await bal(B) === 60, `${await bal(A)} / ${await bal(B)}`);
    assert(await ledger.treasuryOf(G) === before + 4, 'tax');
    assert(await EconomyHold.count({ where: { toId: `pvp:${id}`, status: 'paid' } }) === 2, 'paid');
    const m = pvp.matches.get(id);
    assert(m.state === 'done' && !m.held, 'done');
    const again = await pvp.payout({ ...m, held: true }, A);
    assert(!again.prize && await bal(A) === 136, 'a second payout pays nothing');
    await settings.update({ economyEnabled: false });
    try { assert(/Ставки в мини-играх/.test(lastSaid(await press(A, `pvp:again:${id}`))), 'rematch checks current economy settings'); }
    finally { await settings.update({ economyEnabled: true }); }
    const rematch = await press(A, `pvp:again:${id}`);
    const newId = idOf(rematch.out.replies[0], 'accept');
    assert(newId && newId !== id, 'an eligible rematch gets its own invitation');
    await press(B, `pvp:decline:${newId}`);
  });
  await test('a draw returns both bets', async () => {
    await setBalance(A, 50); await setBalance(B, 50);
    const id = await duel('rps', 20);
    await press(B, `pvp:accept:${id}`);
    await press(A, `pvp:move:${id}:rock`); await press(B, `pvp:move:${id}:rock`);
    assert(await bal(A) === 50 && await bal(B) === 50, 'refunded');
    assert(await EconomyHold.count({ where: { toId: `pvp:${id}`, status: 'returned' } }) === 2, 'returned');
  });
  await test('a move timeout: «refund» returns the bets, «forfeit» gives the win to the one who moved', async () => {
    await setBalance(A, 50); await setBalance(B, 50);
    let id = await duel('rps', 10);
    await press(B, `pvp:accept:${id}`);
    await press(A, `pvp:move:${id}:rock`);
    let m = pvp.matches.get(id); clearTimeout(m.timer);
    await pvp.withLock(id, () => pvp._moveTimeout(m));
    assert(await bal(A) === 50 && await bal(B) === 50, 'refund');
    id = await duel('rps', 10, { pvpTimeout: 'forfeit' });
    await press(B, `pvp:accept:${id}`);
    await press(A, `pvp:move:${id}:rock`);
    m = pvp.matches.get(id); clearTimeout(m.timer);
    await pvp.withLock(id, () => pvp._moveTimeout(m));
    assert(await bal(A) === 59 && await bal(B) === 40, `forfeit ${await bal(A)} / ${await bal(B)}`);
  });
  await test('two clicks at the same moment: one move is judged once, the money moves once', async () => {
    await setBalance(A, 100); await setBalance(B, 100);
    const id = await duel('rps', 30);
    await press(B, `pvp:accept:${id}`);
    await press(A, `pvp:move:${id}:rock`);
    await Promise.all([press(B, `pvp:move:${id}:scissors`), press(B, `pvp:move:${id}:scissors`), press(A, `pvp:move:${id}:paper`)]);
    const total = (await bal(A)) + (await bal(B));
    assert(total === 200 - 3, `money appeared or vanished: ${total}`);
    assert(await EconomyHold.count({ where: { toId: `pvp:${id}`, status: 'escrow' } }) === 0, 'nothing left held');
    let order = ''; await Promise.all([pvp.withLock('x', async () => { await new Promise((r) => setTimeout(r, 20)); order += '1'; }), pvp.withLock('x', async () => { order += '2'; })]);
    assert(order === '12', order);
  });
  await test('coinflip and dice duels are played at once on acceptance', async () => {
    await setBalance(A, 100); await setBalance(B, 100);
    pvp._setRandom(() => 0); // heads: A wins
    let id = await duel('coinflip', 10);
    const i = await press(B, `pvp:accept:${id}`);
    assert(/Орёл/.test(textOf(i.out.edits.at(-1))), textOf(i.out.edits.at(-1)).slice(0, 200));
    assert(await bal(A) === 109 && await bal(B) === 90, `${await bal(A)} / ${await bal(B)}`);
    id = await duel('dice', 0);
    await press(B, `pvp:accept:${id}`);
    assert(pvp.matches.get(id).state === 'done', 'dice played');
    pvp._setRandom(null);
  });
  await test('tic-tac-toe duel: turns are kept, a taken cell is refused, a line wins', async () => {
    const id = await duel('tictactoe', 0);
    await press(B, `pvp:accept:${id}`);
    let i = await press(B, `pvp:cell:${id}:0`); assert(/ход соперника/.test(lastSaid(i)), 'not B\'s turn');
    await press(A, `pvp:cell:${id}:0`);
    i = await press(B, `pvp:cell:${id}:0`); assert(/занята/.test(lastSaid(i)), 'taken');
    await press(B, `pvp:cell:${id}:3`); await press(A, `pvp:cell:${id}:1`); await press(B, `pvp:cell:${id}:4`);
    await press(A, `pvp:cell:${id}:2`);
    const m = pvp.matches.get(id); assert(m.state === 'done' && m.result === 'X', m.result);
  });
  await test('tic-tac-toe against the bot and blackjack against the dealer start and end', async () => {
    let i = fakeInteraction({ userId: A });
    await pvp.startTicTacToeAI({ interaction: i, cfg, settings, look: null });
    const id = idOf(i.out.replies[0], 'cell'); assert(id, 'board');
    await press(A, `pvp:cell:${id}:4`);
    assert(pvp.matches.get(id).board.filter(Boolean).length === 2, 'the bot answered');
    const g = await press(A, `pvp:give:${id}`); assert(/сдаётся/.test(textOf(g.out.updates[0])), 'give up');
    await setBalance(A, 100);
    i = fakeInteraction({ userId: A });
    await pvp.startBlackjack({ interaction: i, cfg: { ...cfg, blackjackPayout: 200 }, settings, bet: 10, look: null });
    const bj = idOf(i.out.replies[0] || i.out.edits[0], 'stand');
    if (bj) { const o = await press(C, `pvp:stand:${bj}`); assert(/не ваша/.test(lastSaid(o)), 'someone else'); await press(A, `pvp:stand:${bj}`); }
    assert([90, 100, 109].includes(await bal(A)), `blackjack balance ${await bal(A)}`);
  });

  // ---- restart, card, statistics ----
  await test('after a restart every held bet goes back; an expired one goes back on the economy tick', async () => {
    await setBalance(A, 100); await setBalance(B, 100);
    await EconomyHold.create({ guildId: G, fromId: A, toId: 'pvp:deadbeef00', currency: 'coins', amount: 25, releaseAt: new Date(Date.now() - 1000), status: 'escrow' });
    await EconomyHold.create({ guildId: G, fromId: B, toId: 'pvp:deadbeef01', currency: 'coins', amount: 15, releaseAt: new Date(Date.now() + 3600e3), status: 'escrow' });
    assert(await pvp.recoverEscrows({ expiredOnly: true }) === 1 && await bal(A) === 125 && await bal(B) === 100, 'expired only');
    assert(await pvp.recoverEscrows() === 1 && await bal(B) === 115, 'all on start');
    assert(await pvp.recoverEscrows() === 0, 'nothing twice');
  });
  await test('a duel with a missing escrow leaves the leaderboard untouched', async () => {
    await setBalance(A, 100); await setBalance(B, 100);
    const id = await duel('rps', 20);
    await press(B, `pvp:accept:${id}`);
    await EconomyHold.update({ status: 'returned' }, { where: { guildId: G, toId: `pvp:${id}`, fromId: A } });
    const stats = () => MiniGameStats.findAll({ where: { guildId: G, game: 'rps' }, raw: true, order: [['id', 'ASC']] });
    const before = JSON.stringify(await stats());
    await press(A, `pvp:move:${id}:rock`);
    const result = await press(B, `pvp:move:${id}:scissors`);
    assert(/Ставка не рассчитана/.test(textOf(result.out.edits[0])), 'settlement failure is shown');
    assert(JSON.stringify(await stats()) === before, 'a missing bet does not become a recorded loss');
    await pvp.recoverEscrows();
  });
  await test('the duel card: a PNG with both players, with and without avatars', async () => {
    const lc = require('../bot/modules/lookCards');
    const ap = require('../bot/modules/appearance');
    for (const [game, av, bv, winner] of [['rps', 'rock', 'paper', 'b'], ['coinflip', 'Орёл', 'Решка', 'a'], ['dice', '7', '7', null]]) {
      const png = await lc.renderDuelCard({ game, a: { name: 'Очень длинное имя участника сервера', avatar: null, value: av }, b: { name: 'Б', avatar: null, value: bv }, winner, colors: ap.palette(ap.read(null)), avatars: game !== 'rps' });
      assert(PNG(png), game);
    }
  });
  await test('statistics: wins, PvP wins and the server\'s leaderboard', async () => {
    const s = await pvp.statsOf(G, A);
    assert(s.played > 3 && s.pvpWins >= 2 && s.winrate !== null, JSON.stringify(s).slice(0, 200));
    const top = await pvp.leaderboard(G, 10);
    assert(top.length >= 2 && top[0].pvpWins >= top[1].pvpWins && 'winrate' in top[0], JSON.stringify(top[0]));
    assert(await MiniGameStats.count({ where: { guildId: G, game: 'rps' } }) >= 2, 'rows');
  });

  // ---- the command ----
  await test('solo slash games record the paid amount after tax and the full lost bet', async () => {
    const crypto = require('node:crypto');
    const randomInt = crypto.randomInt;
    const fun = require('../bot/commands/fun/fun');
    const player = '100000000000000009';
    await setBalance(player, 200);
    try {
      crypto.randomInt = () => 0;
      await fun.execute(fakeInteraction({ userId: player, options: { sub: 'coinflip', bet: 100, side: 'heads' } }));
      await fun.execute(fakeInteraction({ userId: player, options: { sub: 'rps', bet: 100, choice: 'scissors' } }));
      const byGame = (await pvp.statsOf(G, player)).byGame;
      assert(byGame.find((row) => row.game === 'coinflip')?.netCoins === 81, 'win accounts for the treasury tax');
      assert(byGame.find((row) => row.game === 'rps')?.netCoins === -100 && await bal(player) === 181, 'loss matches the balance');
    } finally { crypto.randomInt = randomInt; }
  });

  await test('/rps with an opponent starts a duel; without a move — three buttons; /dice with a bet alone is refused', async () => {
    const fun = require('../bot/commands/fun/fun');
    let i = fakeInteraction({ userId: C, options: { sub: 'rps', opponent: user(B, 'Боб') } });
    await fun.execute(i); assert(idOf(i.out.replies[0], 'accept'), `duel: ${lastSaid(i).slice(0, 200)}`);
    i = fakeInteraction({ userId: C, options: { sub: 'rps' } });
    await fun.execute(i); assert(idOf(i.out.replies[0], 'solo'), 'solo buttons');
    i = fakeInteraction({ userId: C, options: { sub: 'dice', bet: 5 } });
    await fun.execute(i); assert(/только в дуэли/.test(lastSaid(i)), 'dice bet');
    i = fakeInteraction({ userId: C, options: { sub: 'stats', user: user(A, 'А') } });
    await fun.execute(i); assert(/Мини-игры|винрейт|Винрейт/i.test(lastSaid(i)), lastSaid(i).slice(0, 200));
  });

  for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.l}${r.ok ? '' : `\n   ${r.e}`}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  ['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
  process.exit(failed ? 1 : 0);
})();
