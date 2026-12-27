// Mini-games against another member (and the new games): /rps, /coinflip and /dice with an opponent, /tictactoe (against the bot
// or a member) and /blackjack (against the dealer).
//   · A duel starts with an invitation (only the opponent accepts; the challenger can cancel), it waits funConfig.pvpInviteSec.
//   · A bet in a duel is held from both players at once when the opponent accepts (EconomyHold, status «escrow»): both or none.
//     The winner gets 2 × bet minus the server's tax (to the treasury); a draw gives both bets back. A held bet never stays held:
//     a match that ended any way pays or returns it, and after a restart every held bet goes back (recoverEscrows).
//   · Moves of rock-paper-scissors are hidden: each player clicks a button, the bot answers only them, the move can be changed
//     until the other one has moved. Every change of a match runs under its own lock: two clicks at once are taken one by one.
//   · A move not made in funConfig.pvpMoveSec: «refund» (default) ends the match with the bets returned; «forfeit» gives the
//     win to the player who did move (in rock-paper-scissors: who chose; in tic-tac-toe: the one who was waiting).
// Results go to MiniGameStats (games, wins, PvP wins, coins, streaks).
const crypto = require('crypto');
const { ButtonStyle, MessageFlags } = require('discord.js');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');

const db = () => require('../../db');
const ledger = () => require('./econ/ledger');

const RPS = { rock: ['🪨', 'Камень'], scissors: ['✂️', 'Ножницы'], paper: ['📄', 'Бумага'] };
const BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };
const TITLES = { rps: 'Камень, ножницы, бумага', coinflip: 'Монетка', dice: 'Кубики', tictactoe: 'Крестики-нолики', blackjack: 'Блэкджек' };
const PREFIX = 'pvp';
const MATCH_TTL_MS = 30 * 60 * 1000; // time before the recovery job checks a held bet

let rand = (n) => crypto.randomInt(n); // tests make it predictable
const matches = new Map(); // id -> match
const locks = new Map(); // id -> the tail of its queue

/** Runs fn after everything already running for this match: two clicks at the same moment are handled one by one. */
function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
  return run;
}

// ---- judges ----
const judgeRps = (a, b) => (a === b ? 'draw' : BEATS[a] === b ? 'a' : 'b');
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
/** Tic-tac-toe: 'X' | 'O' when one has a line, 'draw' when the board is full, null while it goes on. */
function judgeBoard(board) {
  for (const [p, q, r] of LINES) if (board[p] && board[p] === board[q] && board[p] === board[r]) return board[p];
  return board.every(Boolean) ? 'draw' : null;
}
/** The bot's move in tic-tac-toe: the best one (minimax), but now and then a random one — it can be beaten. */
function aiMove(board, me = 'O', mistakes = 0.2) {
  const free = board.map((v, i) => (v ? null : i)).filter((i) => i !== null);
  if (!free.length) return null;
  if (rand(1000) < mistakes * 1000) return free[rand(free.length)];
  const other = me === 'O' ? 'X' : 'O';
  const score = (b, turn, depth) => {
    const w = judgeBoard(b);
    if (w === me) return 10 - depth; if (w === other) return depth - 10; if (w === 'draw') return 0;
    const scores = b.map((v, i) => (v ? null : i)).filter((i) => i !== null).map((i) => { const n = b.slice(); n[i] = turn; return score(n, turn === 'X' ? 'O' : 'X', depth + 1); });
    return turn === me ? Math.max(...scores) : Math.min(...scores);
  };
  let best = free[0]; let bestScore = -Infinity;
  for (const i of free) { const n = board.slice(); n[i] = me; const s = score(n, other, 1); if (s > bestScore) { bestScore = s; best = i; } }
  return best;
}
// blackjack
const SUITS = ['♠', '♥', '♦', '♣']; const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const newDeck = () => { const d = SUITS.flatMap((s) => RANKS.map((r) => `${r}${s}`)); for (let i = d.length - 1; i > 0; i--) { const j = rand(i + 1); [d[i], d[j]] = [d[j], d[i]]; } return d; };
function handValue(cards) {
  let total = 0; let aces = 0;
  for (const c of cards) { const r = c.slice(0, -1); if (r === 'A') { aces++; total += 11; } else total += ['J', 'Q', 'K'].includes(r) ? 10 : Number(r); }
  while (total > 21 && aces) { total -= 10; aces--; }
  return total;
}

// ---- money ----
class Short extends Error { constructor(userId) { super('short'); this.userId = userId; } }
const holdKey = (m) => `pvp:${m.id}`;
async function balanceOf(guildId, userId) {
  const p = await db().MemberProfile.findOne({ where: { guildId, userId }, attributes: ['balance'] }).catch(() => null);
  return Number(p?.balance || 0);
}
/** Holds the bet of both players at once; { ok } or { ok: false, short: userId }. */
async function reserve(m) {
  if (!m.bet) return { ok: true };
  const { inTransaction, EconomyHold } = db();
  try {
    await inTransaction(async (t) => {
      for (const p of [m.a, m.b]) {
        const after = await ledger().take(m.guildId, p.id, 'balance', m.bet, 'pvp_bet', { note: m.game }, t);
        if (after === null) throw new Short(p.id);
        await EconomyHold.create({ guildId: m.guildId, fromId: p.id, toId: holdKey(m), currency: 'coins', amount: m.bet, releaseAt: new Date(Date.now() + MATCH_TTL_MS), status: 'escrow' }, { transaction: t });
      }
    });
    m.held = true;
    return { ok: true };
  } catch (err) {
    if (err instanceof Short) return { ok: false, short: err.userId };
    throw err;
  }
}
/**
 * Pays the held bets out: the winner gets 2 × bet − tax (the tax to the treasury); no winner — each gets the bet back.
 * Only bets still held move (a second call does nothing). Returns { prize, tax } | { refunded } | {}.
 */
async function payout(m, winnerId) {
  if (!m.bet || !m.held) return {};
  const { inTransaction, EconomyHold } = db();
  const r = await inTransaction(async (t) => {
    const where = { guildId: m.guildId, toId: holdKey(m), status: 'escrow' };
    const holds = await EconomyHold.findAll({ where, transaction: t });
    if (holds.length !== 2 || ![m.a, m.b].every((player) => holds.some((h) => h.fromId === player.id && Number(h.amount) === m.bet))) return {};
    const [n] = await EconomyHold.update({ status: winnerId ? 'paid' : 'returned' }, { where, transaction: t });
    if (n !== holds.length) throw new Error('escrow changed meanwhile');
    if (!winnerId) {
      for (const h of holds) await ledger().give(m.guildId, h.fromId, 'balance', h.amount, 'pvp_refund', { note: m.game }, t);
      return { refunded: m.bet };
    }
    const pot = holds.reduce((s, h) => s + h.amount, 0);
    const tax = Math.floor((pot / 2) * (m.cfg.taxPct || 0) / 100); // the tax is taken from the winner's profit (the other's bet)
    await ledger().give(m.guildId, winnerId, 'balance', pot - tax, 'pvp_win', { note: m.game }, t);
    if (tax) await ledger().treasuryAdd(m.guildId, tax, t);
    return { prize: pot - tax, tax };
  });
  m.held = false;
  return r;
}
/** Bets held for matches that no longer exist (the bot restarted, a timer was lost) go back to their players. */
async function recoverEscrows({ now = new Date(), expiredOnly = false } = {}) {
  const { EconomyHold, inTransaction } = db();
  const { Op } = require('sequelize');
  const where = { status: 'escrow', toId: { [Op.like]: 'pvp:%' }, ...(expiredOnly ? { releaseAt: { [Op.lte]: now } } : {}) };
  const rows = await EconomyHold.findAll({ where, limit: 500 });
  let n = 0;
  const groups = new Map(rows.map((h) => [`${h.guildId}:${h.toId}`, h]));
  for (const { guildId, toId } of groups.values()) {
    const id = toId.slice(4);
    n += await withLock(id, () => inTransaction(async (t) => {
      const current = matches.get(id);
      const held = { guildId, toId, status: 'escrow' };
      if (current?.guildId === guildId && current.state === 'play') {
        if (expiredOnly) await EconomyHold.update({ releaseAt: new Date(now.getTime() + MATCH_TTL_MS) }, { where: held, transaction: t });
        return 0;
      }
      if (expiredOnly && !(await EconomyHold.count({ where: { ...held, releaseAt: { [Op.lte]: now } }, transaction: t }))) return 0;
      const bets = await EconomyHold.findAll({ where: held, transaction: t });
      await EconomyHold.update({ status: 'returned' }, { where: held, transaction: t });
      for (const bet of bets) await ledger().give(guildId, bet.fromId, 'balance', bet.amount, 'pvp_refund', { note: 'restart' }, t);
      return bets.length;
    })).catch((err) => { logger.warn(`PvP escrow return ${id}: ${err.message}`); return 0; });
  }
  return n;
}

// ---- statistics ----
/** One game for a member: outcome 'win' | 'lose' | 'draw' | null (just played); pvp: against a member; net: coins won or lost. */
async function record(guildId, userId, game, outcome, { pvp = false, net = 0 } = {}) {
  if (!guildId || !userId) return;
  const { MiniGameStats } = db();
  if (!MiniGameStats.GAMES.includes(game)) return;
  try {
    const [row] = await MiniGameStats.findOrCreate({ where: { guildId, userId, game }, defaults: { guildId, userId, game } });
    const streak = outcome === 'win' ? row.winStreak + 1 : outcome ? 0 : row.winStreak;
    await row.update({
      played: row.played + 1, wins: row.wins + (outcome === 'win' ? 1 : 0), losses: row.losses + (outcome === 'lose' ? 1 : 0), draws: row.draws + (outcome === 'draw' ? 1 : 0),
      pvpWins: row.pvpWins + (pvp && outcome === 'win' ? 1 : 0), pvpLosses: row.pvpLosses + (pvp && outcome === 'lose' ? 1 : 0),
      netCoins: row.netCoins + Math.trunc(net || 0), winStreak: streak, bestStreak: Math.max(row.bestStreak, streak)
    });
  } catch (err) { logger.warn(`MiniGameStats: ${err.message}`); }
}
/** A member's results: { played, wins, losses, draws, pvpWins, pvpLosses, netCoins, bestStreak, winrate, byGame }. */
async function statsOf(guildId, userId) {
  const rows = await db().MiniGameStats.findAll({ where: { guildId, userId }, raw: true }).catch(() => []);
  const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const decided = sum('wins') + sum('losses');
  return { played: sum('played'), wins: sum('wins'), losses: sum('losses'), draws: sum('draws'), pvpWins: sum('pvpWins'), pvpLosses: sum('pvpLosses'), netCoins: sum('netCoins'),
    bestStreak: Math.max(0, ...rows.map((r) => r.bestStreak || 0)), winrate: decided ? Math.round((sum('wins') / decided) * 100) : null, byGame: rows };
}
/** The server's best players: by wins (PvP wins first), then winrate. */
async function leaderboard(guildId, limit = 10) {
  const rows = await db().MiniGameStats.findAll({ where: { guildId }, raw: true }).catch(() => []);
  const by = new Map();
  for (const r of rows) {
    const o = by.get(r.userId) || { userId: r.userId, played: 0, wins: 0, losses: 0, pvpWins: 0, pvpLosses: 0, netCoins: 0, bestStreak: 0 };
    for (const k of ['played', 'wins', 'losses', 'pvpWins', 'pvpLosses', 'netCoins']) o[k] += Number(r[k]) || 0;
    o.bestStreak = Math.max(o.bestStreak, r.bestStreak || 0);
    by.set(r.userId, o);
  }
  return [...by.values()].map((o) => ({ ...o, winrate: o.wins + o.losses ? Math.round((o.wins / (o.wins + o.losses)) * 100) : 0 }))
    .sort((x, y) => y.pvpWins - x.pvpWins || y.wins - x.wins || y.winrate - x.winrate).slice(0, limit);
}

// ---- the messages ----
const btn = (action, m, label, style = ButtonStyle.Secondary, { emoji = null, arg = null, disabled = false } = {}) => {
  const b = { type: 2, style, custom_id: [PREFIX, action, m.id, arg].filter((x) => x !== null).join(':'), disabled };
  if (label) b.label = label;
  if (emoji) b.emoji = require('./appEmojis').forButton(emoji);
  return b;
};
const row = (...components) => ({ type: 1, components });
const who = (p) => (p ? `<@${p.id}>` : 'Бот');
const betLine = (m) => (m.bet ? ` на **${m.bet}** ${m.cur}` : '');
const colorOf = (m) => m.accent ?? embeds.COLORS?.info;

function invitePayload(m) {
  const e = embeds.baseEmbed(colorOf(m)).setTitle(`Вызов: ${TITLES[m.game]}`)
    .setDescription(`${who(m.a)} вызывает ${who(m.b)} на дуэль${betLine(m)}.\n-# Принять вызов может только ${who(m.b)} — ${m.cfg.pvpInviteSec} сек.`);
  return { content: `<@${m.b.id}>`, embeds: [e], components: [row(btn('accept', m, 'Принять вызов', ButtonStyle.Success), btn('decline', m, 'Отклонить', ButtonStyle.Danger), btn('cancel', m, 'Отменить'))], allowedMentions: { users: [m.b.id] } };
}
function rpsPayload(m) {
  const st = (p) => `${who(p)} — ${m.moves[p.id] ? '✅ готов' : '⏳ выбирает…'}`;
  const e = embeds.baseEmbed(colorOf(m)).setTitle(`${TITLES.rps}${m.bet ? ` · ставка ${m.bet}` : ''}`)
    .setDescription(`${st(m.a)}\n${st(m.b)}\n-# Ходы скрыты. Ход можно изменить, пока соперник не походил — ${m.cfg.pvpMoveSec} сек.`);
  return { content: '', embeds: [e], components: [row(...Object.entries(RPS).map(([k, [emoji, label]]) => btn('move', m, label, ButtonStyle.Primary, { emoji, arg: k })))], allowedMentions: { parse: [] } };
}
const MARK = { X: '❌', O: '⭕' };
function boardPayload(m, note = null) {
  const done = Boolean(m.result);
  const rows = [0, 1, 2].map((r) => row(...[0, 1, 2].map((c) => { const i = r * 3 + c; const v = m.board[i]; return btn('cell', m, v ? null : '·', v ? ButtonStyle.Secondary : ButtonStyle.Primary, { emoji: v ? MARK[v] : null, arg: i, disabled: done || Boolean(v) }); })));
  if (!done) rows.push(row(btn('give', m, 'Сдаться', ButtonStyle.Danger)));
  const turn = m.turn === 'X' ? m.a : m.b;
  const head = `${MARK.X} ${who(m.a)} против ${MARK.O} ${who(m.b)}${betLine(m)}`;
  const status = note || (done ? '' : `Ходит ${turn ? who(turn) : 'бот'} (${MARK[m.turn]})${m.b ? ` — ${m.cfg.pvpMoveSec} сек.` : ''}`);
  const e = embeds.baseEmbed(colorOf(m)).setTitle(`#️⃣ ${TITLES.tictactoe}`).setDescription(`${head}\n${status}`);
  if (done && m.b) rows.push(row(btn('again', m, 'Реванш', ButtonStyle.Success, { emoji: '🔁' })));
  return { content: '', embeds: [e], components: rows, allowedMentions: { parse: [] } };
}
const cardsText = (cards, hide = false) => (hide ? `${cards[0]} 🂠` : `${cards.join(' ')} (**${handValue(cards)}**)`);
function blackjackPayload(m, note = null) {
  const done = Boolean(m.result);
  const e = embeds.baseEmbed(colorOf(m)).setTitle(`${TITLES.blackjack}${m.bet ? ` · ставка ${m.bet}` : ''}`)
    .setDescription(`**Дилер:** ${cardsText(m.dealer, !done)}\n**${m.a.name}:** ${cardsText(m.hand)}${note ? `\n\n${note}` : ''}`);
  const components = done ? [] : [row(btn('hit', m, 'Взять', ButtonStyle.Primary), btn('stand', m, 'Хватит', ButtonStyle.Secondary))];
  return { content: '', embeds: [e], components, allowedMentions: { parse: [] } };
}

/** The money line of a finished duel. */
function moneyLine(m, money, winner) {
  if (!m.bet) return '';
  if (money.refunded) return `\n↩️ Ставки по ${m.bet} ${m.cur} вернулись обоим.`;
  if (money.prize) return `\n💰 ${who(winner)} получает **${money.prize}** ${m.cur}${money.tax ? ` (налог в казну ${money.tax})` : ''}.`;
  return '\nСтавка не рассчитана. Результат не записан в статистику.';
}

/** The result of a duel: the text, the picture of both players (when «Оформление» asks for it) and «Реванш». */
async function resultPayload(m, text, card) {
  const e = embeds.baseEmbed(colorOf(m)).setTitle(`${TITLES[m.game]} — итог`).setDescription(text);
  const files = [];
  if (card && m.look?.targets?.fun?.card) {
    const ap = require('./appearance');
    const png = await require('./lookCards').renderDuelCard({ ...card, colors: ap.palette(m.look, { watermark: m.guildName }), avatars: Boolean(m.look.targets.fun.pvpAvatars) }).catch(() => null);
    if (png) { const name = require('./cardMotion').fileName(png, 'duel'); files.push({ attachment: png, name }); e.setImage(`attachment://${name}`); }
  }
  return { content: '', embeds: [e], files, components: [row(btn('again', m, 'Реванш', ButtonStyle.Success, { emoji: '🔁' }))], allowedMentions: { parse: [] } };
}

// ---- the life of a match ----
function newMatch(o) {
  const m = { id: crypto.randomBytes(5).toString('hex'), moves: {}, state: 'invite', createdAt: Date.now(), held: false, ...o };
  matches.set(m.id, m);
  if (matches.size > 2000) matches.delete(matches.keys().next().value);
  return m;
}
function arm(m, sec, fn) {
  clearTimeout(m.timer);
  m.timer = setTimeout(() => withLock(m.id, fn).catch((err) => logger.warn(`PvP timer ${m.id}: ${err.message}`)), sec * 1000);
  m.timer.unref?.();
}
function finish(m) { clearTimeout(m.timer); m.state = 'done'; setTimeout(() => matches.delete(m.id), 10 * 60 * 1000).unref?.(); }
const editOf = (interaction) => (p) => interaction.editReply(p).catch(() => {});

/**
 * Starts a duel: the checks, then the invitation in the channel. o: { interaction, game, opponent (a User), bet, opts, cfg, settings, look }.
 * Returns the reply.
 */
async function challenge({ interaction, game, opponent, bet = 0, opts = {}, cfg, settings, look }) {
  const quiet = (t) => interaction.reply({ embeds: [embeds.error(t)], flags: MessageFlags.Ephemeral });
  if (cfg.pvp === false) return quiet('Дуэли на этом сервере выключены.');
  if (opponent.id === interaction.user.id) return quiet('Нельзя вызвать на дуэль самого себя.');
  if (opponent.bot) return quiet('Боты не играют в дуэли. Чтобы сыграть с ботом, не указывайте соперника.');
  if (bet) {
    const why = await moneyRefusal(interaction.guildId, [interaction.user.id, opponent.id], cfg, bet, settings);
    if (why) return quiet(why);
  }
  const m = newMatch({ game, guildId: interaction.guildId, guildName: interaction.guild?.name, channelId: interaction.channelId, bet: bet || 0, opts, cfg, look,
    cur: settings?.currencyName || 'монет', accent: look ? require('./appearance').embedColor(look) : undefined,
    a: { id: interaction.user.id, name: interaction.member?.displayName || interaction.user.username, avatar: avatarOf(interaction.user) },
    b: { id: opponent.id, name: opponent.globalName || opponent.username, avatar: avatarOf(opponent) } });
  m.edit = editOf(interaction);
  arm(m, cfg.pvpInviteSec || 60, async () => {
    if (m.state !== 'invite') return;
    finish(m);
    await m.edit({ content: '', embeds: [embeds.info(`⌛ ${who(m.b)} не ответил(а) на вызов.`)], components: [], allowedMentions: { parse: [] } });
  });
  return interaction.reply(invitePayload(m));
}
const avatarOf = (u) => (u && typeof u.displayAvatarURL === 'function' ? u.displayAvatarURL({ extension: 'png', size: 128 }) : null);

/** Why these players cannot bet this much, or null: the server's rules and the balance of each. */
async function moneyRefusal(guildId, ids, cfg, bet, settings) {
  const bets = require('./funBets');
  const { isEnabled } = require('../utils/features');
  for (const id of ids) {
    const why = await bets.refusal(guildId, id, cfg, bet, isEnabled(settings, 'economy'));
    if (why) return ids.length > 1 && id !== ids[0] ? `<@${id}>: ${why}` : why;
  }
  for (const id of ids) {
    if ((await balanceOf(guildId, id)) < bet) return id === ids[0] ? `Не хватает ${settings?.currencyName || 'монет'} на ставку ${bet}.` : `У <@${id}> не хватает ${settings?.currencyName || 'монет'} на ставку ${bet}.`;
  }
  return null;
}

/** Tic-tac-toe against the bot: no invitation, the board at once (the member plays ❌ and starts). */
async function startTicTacToeAI({ interaction, cfg, settings, look }) {
  const m = newMatch({ game: 'tictactoe', guildId: interaction.guildId, channelId: interaction.channelId, bet: 0, cfg, look, cur: settings?.currencyName || 'монет',
    accent: look ? require('./appearance').embedColor(look) : undefined, a: { id: interaction.user.id, name: interaction.member?.displayName || interaction.user.username }, b: null,
    state: 'play', board: Array(9).fill(null), turn: 'X' });
  m.edit = editOf(interaction);
  arm(m, (cfg.pvpMoveSec || 60) * 3, async () => { if (m.state === 'play') { m.result = 'timeout'; finish(m); await m.edit(boardPayload(m, '⌛ Игра остановлена: долго не было хода.')); } });
  return interaction.reply(boardPayload(m));
}

/** Rock-paper-scissors against the bot without a move given: three buttons; the bot's move is chosen at the click. */
async function startRpsSolo({ interaction, cfg, settings, look, bet = 0 }) {
  const m = newMatch({ game: 'rps', guildId: interaction.guildId, guildName: interaction.guild?.name, channelId: interaction.channelId, bet: bet || 0, cfg, look, cur: settings?.currencyName || 'монет',
    accent: look ? require('./appearance').embedColor(look) : undefined, a: { id: interaction.user.id, name: interaction.member?.displayName || interaction.user.username }, b: null, state: 'play' });
  m.edit = editOf(interaction);
  arm(m, (cfg.pvpMoveSec || 60) * 2, async () => { if (m.state === 'play') { finish(m); await m.edit({ content: '', embeds: [embeds.info('⌛ Ход так и не сделан — игра закрыта.')], components: [], allowedMentions: { parse: [] } }); } });
  const e = embeds.baseEmbed(colorOf(m)).setTitle(TITLES.rps).setDescription(`${who(m.a)}, ваш ход${betLine(m)}:`);
  return interaction.reply({ embeds: [e], components: [row(...Object.entries(RPS).map(([k, [emoji, label]]) => btn('solo', m, label, ButtonStyle.Primary, { emoji, arg: k })))], allowedMentions: { parse: [] } });
}
async function playRpsSolo(m, move) {
  finish(m);
  const botMove = Object.keys(RPS)[rand(3)];
  const r = judgeRps(move, botMove);
  const outcome = r === 'draw' ? 'draw' : r === 'a' ? 'win' : 'lose';
  let money = ''; let net = 0;
  if (m.bet) {
    const res = await require('./funBets').settle(m.guildId, m.a.id, m.cfg, m.bet, outcome, 'rps');
    if (!res.ok) money = `\n\n💸 Ставка не сыграла: не хватает ${m.cur} (нужно ${m.bet}).`;
    else if (outcome === 'lose') { money = `\n\n💸 Ставка ${m.bet} ${m.cur} проиграна. Баланс: ${res.balance}.`; net = -m.bet; } else if (outcome === 'draw') money = `\n\n↩️ Ставка ${m.bet} ${m.cur} вернулась.`;
    else { money = `\n\n💰 Выигрыш: +${res.paid - m.bet} ${m.cur}${res.tax ? ` (налог в казну ${res.tax})` : ''}. Баланс: ${res.balance}.`; net = res.paid - m.bet; }
  }
  await record(m.guildId, m.a.id, 'rps', outcome, { net });
  const verdict = { win: 'Вы победили! 🎉', lose: 'Бот победил.', draw: 'Ничья.' }[outcome];
  const e = embeds.baseEmbed(colorOf(m)).setTitle(TITLES.rps).setDescription(`Вы: ${RPS[move].join(' ')}\nБот: ${RPS[botMove].join(' ')}\n\n**${verdict}**${money}`);
  const files = [];
  if (m.look?.targets?.fun?.card) {
    const ap = require('./appearance');
    const png = await require('./lookCards').renderGameCard({ game: 'rps', you: move, bot: botMove, result: outcome, player: m.a.name, colors: ap.palette(m.look, { watermark: m.guildName }) }).catch(() => null);
    if (png) { const name = require('./cardMotion').fileName(png, 'game'); files.push({ attachment: png, name }); e.setImage(`attachment://${name}`); }
  }
  return { content: '', embeds: [e], files, components: [], allowedMentions: { parse: [] } };
}

/** Blackjack against the dealer. A bet is checked now and played at the end (funBets: win × payout − tax, draw returns it). */
async function startBlackjack({ interaction, cfg, settings, look, bet = 0 }) {
  const m = newMatch({ game: 'blackjack', guildId: interaction.guildId, channelId: interaction.channelId, bet: bet || 0, cfg, look, cur: settings?.currencyName || 'монет',
    accent: look ? require('./appearance').embedColor(look) : undefined, a: { id: interaction.user.id, name: interaction.member?.displayName || interaction.user.username }, b: null, state: 'play' });
  m.deck = newDeck(); m.hand = [m.deck.pop(), m.deck.pop()]; m.dealer = [m.deck.pop(), m.deck.pop()];
  m.edit = editOf(interaction);
  if (handValue(m.hand) === 21) { await interaction.deferReply(); return m.edit(await standBlackjack(m)); }
  arm(m, (cfg.pvpMoveSec || 60) * 2, async () => { if (m.state === 'play') await m.edit(await standBlackjack(m, '⌛ Время вышло — карты открыты.')); });
  return interaction.reply(blackjackPayload(m));
}
async function standBlackjack(m, pre = '') {
  while (handValue(m.dealer) < 17) m.dealer.push(m.deck.pop());
  const me = handValue(m.hand); const dealer = handValue(m.dealer);
  const outcome = me > 21 ? 'lose' : dealer > 21 || me > dealer ? 'win' : me === dealer ? 'draw' : 'lose';
  return endBlackjack(m, outcome, pre);
}
async function endBlackjack(m, outcome, pre = '') {
  m.result = outcome; finish(m);
  let money = '';
  let net = 0;
  if (m.bet) {
    const r = await require('./funBets').settle(m.guildId, m.a.id, m.cfg, m.bet, outcome, 'blackjack');
    if (!r.ok) money = `\n💸 Ставка не сыграла: не хватает ${m.cur} (нужно ${m.bet}).`;
    else if (outcome === 'lose') { money = `\n💸 Ставка ${m.bet} ${m.cur} проиграна.`; net = -m.bet; } else if (outcome === 'draw') money = `\n↩️ Ставка ${m.bet} ${m.cur} вернулась.`;
    else { money = `\n💰 Выигрыш: +${r.paid - m.bet} ${m.cur}${r.tax ? ` (налог в казну ${r.tax})` : ''}.`; net = r.paid - m.bet; }
  }
  await record(m.guildId, m.a.id, 'blackjack', outcome, { net });
  const word = { win: '🏆 Вы выиграли!', lose: handValue(m.hand) > 21 ? '💥 Перебор — дилер выиграл.' : 'Дилер выиграл.', draw: 'Ничья.' }[outcome];
  return blackjackPayload(m, `${pre ? `${pre}\n` : ''}**${word}**${money}`);
}

/** The end of a duel with a winner (a user object of the match) or none: the money, the statistics, the result. */
async function settleDuel(m, winner, text, card) {
  finish(m);
  const money = await payout(m, winner ? winner.id : null).catch((err) => { logger.error(`PvP payout ${m.id}:`, err); return {}; });
  if (m.bet && !money.prize && !money.refunded) return resultPayload(m, `${text}${moneyLine(m, money, winner)}`, card);
  for (const p of [m.a, m.b]) {
    const outcome = !winner ? 'draw' : p.id === winner.id ? 'win' : 'lose';
    const net = !m.bet ? 0 : outcome === 'draw' ? 0 : outcome === 'win' ? (money.prize || 0) - m.bet : -m.bet;
    await record(m.guildId, p.id, m.game, outcome, { pvp: true, net });
  }
  await require('./quests').progress(m.guildId, [m.a.id, m.b.id], 'pvp', 1).catch(() => {}); // quests: a duel played
  return resultPayload(m, `${text}${moneyLine(m, money, winner)}`, card);
}

/** A move timed out: by the server's rule — bets back (default), or the win to the one who did move. */
async function moveTimeout(m) {
  if (m.state !== 'play') return;
  const policy = m.cfg.pvpTimeout === 'forfeit' ? 'forfeit' : 'refund';
  let winner = null;
  if (policy === 'forfeit') {
    if (m.game === 'rps') { const moved = [m.a, m.b].filter((p) => m.moves[p.id]); if (moved.length === 1) winner = moved[0]; } else if (m.game === 'tictactoe') winner = m.turn === 'X' ? m.b : m.a;
  }
  const text = winner ? `⌛ Время на ход вышло. Победа присуждена ${who(winner)}.` : '⌛ Время на ход вышло — партия не состоялась.';
  m.result = 'timeout';
  const payload = await settleDuel(m, winner, text, null);
  await m.edit(m.game === 'tictactoe' ? boardPayload(m, payload.embeds[0].data.description) : payload);
}

/** Plays out a duel whose moves are not secret (coin, dice) right after it is accepted. */
async function playInstant(m) {
  if (m.game === 'coinflip') {
    const heads = rand(2) === 0;
    const winner = heads ? m.a : m.b;
    const text = heads ? `🪙 Выпал **Орёл**.\n${who(m.a)} — Орёл, ${who(m.b)} — Решка.\n\n🏆 Победил(а) ${who(winner)}!`
      : `🪙 Выпала **Решка**.\n${who(m.a)} — Орёл, ${who(m.b)} — Решка.\n\n🏆 Победил(а) ${who(winner)}!`;
    return settleDuel(m, winner, text, { game: 'coinflip', a: { ...m.a, value: 'Орёл' }, b: { ...m.b, value: 'Решка' }, winner: heads ? 'a' : 'b' });
  }
  const sides = m.opts.sides || 6; const count = m.opts.count || 1;
  const roll = () => Array.from({ length: count }, () => rand(sides) + 1);
  const ra = roll(); const rb = roll();
  const sa = ra.reduce((s, x) => s + x, 0); const sb = rb.reduce((s, x) => s + x, 0);
  const winner = sa === sb ? null : sa > sb ? m.a : m.b;
  const text = `🎲 ${who(m.a)}: ${ra.join(' + ')} = **${sa}**\n🎲 ${who(m.b)}: ${rb.join(' + ')} = **${sb}**\n\n${winner ? `🏆 Победил(а) ${who(winner)}!` : 'Ничья.'}`;
  return settleDuel(m, winner, text, { game: 'dice', a: { ...m.a, value: String(sa) }, b: { ...m.b, value: String(sb) }, winner: winner ? (winner === m.a ? 'a' : 'b') : null, sub: `${count}d${sides}` });
}

// ---- buttons ----
const isPvp = (interaction) => interaction.isButton?.() && String(interaction.customId).startsWith(`${PREFIX}:`);

async function handle(interaction) {
  const [, action, id, arg] = String(interaction.customId).split(':');
  const m = matches.get(id);
  const say = (t) => interaction.reply({ embeds: [embeds.info(t)], flags: MessageFlags.Ephemeral });
  if (!m) return interaction.update({ components: [] }).catch(() => say('Эта игра уже закончилась.'));
  return withLock(id, async () => {
    const me = interaction.user.id;
    const isA = me === m.a.id; const isB = Boolean(m.b) && me === m.b.id;
    if (action === 'again') {
      if (!isA && !isB) return say('Реванш могут начать только игроки этой партии.');
      if (m.state !== 'done' || !m.b) return say('Эта игра ещё не закончилась.');
      const settings = await require('./leveling').getOrCreateSettings(m.guildId);
      const cfg = require('../utils/moduleConfig').read(settings, 'fun');
      if (!cfg.pvp || !require('../utils/features').isEnabled(settings, 'fun')) return say('Дуэли на этом сервере выключены.');
      const other = isA ? m.b : m.a;
      if (m.bet) { const why = await moneyRefusal(m.guildId, [me, other.id], cfg, m.bet, settings); if (why) return say(`Реванш не начать: ${why}`); }
      const n = newMatch({ game: m.game, guildId: m.guildId, guildName: m.guildName, channelId: m.channelId, bet: m.bet, opts: m.opts, cfg, look: m.look, cur: settings.currencyName || m.cur, accent: m.accent, a: isA ? m.a : m.b, b: other });
      n.edit = editOf(interaction);
      arm(n, cfg.pvpInviteSec || 60, async () => { if (n.state !== 'invite') return; finish(n); await n.edit({ content: '', embeds: [embeds.info(`⌛ ${who(n.b)} не ответил(а) на реванш.`)], components: [], allowedMentions: { parse: [] } }); });
      return interaction.reply(invitePayload(n));
    }
    if (m.state === 'done') return interaction.update({ components: [] }).catch(() => {});

    if (m.state === 'invite') {
      if (action === 'cancel') {
        if (!isA) return say('Отменить вызов может только тот, кто его сделал.');
        finish(m);
        return interaction.update({ content: '', embeds: [embeds.info(`Вызов отменён.`)], components: [], allowedMentions: { parse: [] } });
      }
      if (action === 'decline') {
        if (!isB) return say('Отклонить вызов может только соперник.');
        finish(m);
        return interaction.update({ content: '', embeds: [embeds.info(`${who(m.b)} отклонил(а) вызов.`)], components: [], allowedMentions: { parse: [] } });
      }
      if (action !== 'accept') return say('Игра ещё не началась.');
      if (!isB) return say(isA ? 'Ждём ответа соперника.' : 'Этот вызов не вам.');
      const held = await reserve(m);
      if (!held.ok) {
        finish(m);
        return interaction.update({ content: '', embeds: [embeds.error(`Дуэль не началась: у <@${held.short}> не хватает ${m.cur} на ставку ${m.bet}.`)], components: [], allowedMentions: { parse: [] } });
      }
      m.state = 'play';
      m.edit = editOf(interaction);
      if (m.game === 'coinflip' || m.game === 'dice') { await interaction.deferUpdate(); return m.edit(await playInstant(m)); }
      if (m.game === 'tictactoe') { m.board = Array(9).fill(null); m.turn = 'X'; arm(m, m.cfg.pvpMoveSec || 60, () => moveTimeout(m)); return interaction.update(boardPayload(m)); }
      arm(m, m.cfg.pvpMoveSec || 60, () => moveTimeout(m));
      return interaction.update(rpsPayload(m));
    }

    // the game itself
    if (m.game === 'blackjack') {
      if (!isA) return say('Это не ваша партия. Начните свою: /blackjack');
      m.edit = editOf(interaction);
      if (action === 'hit') {
        m.hand.push(m.deck.pop());
        if (handValue(m.hand) > 21) return interaction.update(await endBlackjack(m, 'lose'));
        if (handValue(m.hand) === 21) return interaction.update(await standBlackjack(m));
        arm(m, (m.cfg.pvpMoveSec || 60) * 2, async () => { if (m.state === 'play') await m.edit(await standBlackjack(m, '⌛ Время вышло — карты открыты.')); });
        return interaction.update(blackjackPayload(m));
      }
      if (action === 'stand') return interaction.update(await standBlackjack(m));
      return say('Неизвестная кнопка.');
    }
    if (m.game === 'rps' && !m.b) {
      if (!isA) return say('Это не ваша игра. Начните свою: /rps');
      if (action !== 'solo' || !RPS[arg]) return say('Неизвестный ход.');
      await interaction.deferUpdate(); // the result card may be an animated GIF: drawn and sent after the 3 s Discord waits
      return interaction.editReply(await playRpsSolo(m, arg));
    }
    if (!isA && !isB) return say('Вы не участвуете в этой партии.');
    if (m.game === 'rps' && action === 'move') {
      if (!RPS[arg]) return say('Неизвестный ход.');
      m.moves[me] = arg;
      const other = isA ? m.b : m.a;
      if (!m.moves[other.id]) {
        await interaction.reply({ embeds: [embeds.success(`Ваш ход зафиксирован: ${RPS[arg].join(' ')}. Ожидаем соперника — ход можно изменить, пока он не походил.`)], flags: MessageFlags.Ephemeral });
        return m.edit(rpsPayload(m));
      }
      const r = judgeRps(m.moves[m.a.id], m.moves[m.b.id]);
      const winner = r === 'draw' ? null : r === 'a' ? m.a : m.b;
      const text = `${who(m.a)}: ${RPS[m.moves[m.a.id]].join(' ')}\n${who(m.b)}: ${RPS[m.moves[m.b.id]].join(' ')}\n\n${winner ? `🏆 Победил(а) ${who(winner)}!` : 'Ничья.'}`;
      m.edit = editOf(interaction);
      await interaction.deferUpdate();
      return m.edit(await settleDuel(m, winner, text, { game: 'rps', a: { ...m.a, value: m.moves[m.a.id] }, b: { ...m.b, value: m.moves[m.b.id] }, winner: r === 'draw' ? null : r }));
    }
    if (m.game === 'tictactoe') {
      m.edit = editOf(interaction);
      const mine = isA ? 'X' : 'O';
      if (action === 'give') {
        if (!m.b) { m.result = 'lose'; finish(m); await record(m.guildId, m.a.id, 'tictactoe', 'lose'); return interaction.update(boardPayload(m, `🏳️ ${who(m.a)} сдаётся. Победил бот.`)); }
        const winner = isA ? m.b : m.a;
        m.result = 'give';
        await interaction.deferUpdate();
        const text = `🏳️ ${who(isA ? m.a : m.b)} сдаётся. Победил(а) ${who(winner)}!`;
        const res = await settleDuel(m, winner, text, null);
        return m.edit(boardPayload(m, res.embeds[0].data.description));
      }
      if (action !== 'cell') return say('Неизвестная кнопка.');
      if (m.turn !== mine) return say('Сейчас ход соперника.');
      const i = Number(arg);
      if (!(i >= 0 && i < 9) || m.board[i]) return say('Эта клетка занята.');
      m.board[i] = mine;
      let w = judgeBoard(m.board);
      if (!w && !m.b) { const j = aiMove(m.board, 'O'); if (j !== null) m.board[j] = 'O'; w = judgeBoard(m.board); }
      else if (!w) m.turn = mine === 'X' ? 'O' : 'X';
      if (!w) {
        arm(m, m.b ? m.cfg.pvpMoveSec || 60 : (m.cfg.pvpMoveSec || 60) * 3, m.b ? () => moveTimeout(m) : async () => { if (m.state === 'play') { m.result = 'timeout'; finish(m); await m.edit(boardPayload(m, '⌛ Игра остановлена: долго не было хода.')); } });
        return interaction.update(boardPayload(m));
      }
      m.result = w;
      if (!m.b) {
        finish(m);
        const outcome = w === 'X' ? 'win' : w === 'O' ? 'lose' : 'draw';
        await record(m.guildId, m.a.id, 'tictactoe', outcome);
        return interaction.update(boardPayload(m, { win: '🏆 Вы победили!', lose: 'Победил бот.', draw: 'Ничья.' }[outcome]));
      }
      const winner = w === 'X' ? m.a : w === 'O' ? m.b : null;
      const text = winner ? `🏆 Победил(а) ${who(winner)}!` : 'Ничья.';
      await interaction.deferUpdate();
      const res = await settleDuel(m, winner, text, null);
      return m.edit(boardPayload(m, res.embeds[0].data.description));
    }
    return say('Неизвестная кнопка.');
  });
}

module.exports = {
  challenge, startTicTacToeAI, startBlackjack, startRpsSolo, handle, isPvp, recoverEscrows, record, statsOf, leaderboard, reserve, payout, withLock,
  judgeRps, judgeBoard, aiMove, handValue, newDeck, matches, RPS, TITLES, PREFIX,
  _moveTimeout: (m) => moveTimeout(m),
  _setRandom: (fn) => { rand = fn || ((n) => crypto.randomInt(n)); }
};
