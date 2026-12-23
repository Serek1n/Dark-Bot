// A separate practice balance. No access to wallets, purchases or real currency.
const { inTransaction } = require('../../db');
const records = require('../utils/records');
const { randomUUID } = require('node:crypto');
async function open(guildId, title, closes, now = Date.now()) {
  if (typeof title !== 'string' || !title.trim() || title.length > 120 || !Number.isSafeInteger(closes) || closes <= now || closes > now + 30 * 86400000) throw new RangeError();
  const id = randomUUID();
  await records.set(guildId, 'prediction', id, { title, closes, bets: [], result: null });
  return id;
}
async function change(guildId, userId, delta, t) {
  const balance = (await records.get(guildId, 'practice', userId, t) ?? 1000) + delta;
  if (balance < 0 || !Number.isSafeInteger(balance)) throw new RangeError();
  await records.set(guildId, 'practice', userId, balance, null, t);
}
async function bet(guildId, id, userId, side, stake, now = Date.now()) {
  return inTransaction(async (t) => {
    const p = await records.get(guildId, 'prediction', id, t);
    if (!p || p.result || now >= p.closes || !['yes','no'].includes(side) || !Number.isSafeInteger(stake) || stake < 1 ||
        p.bets.length >= 100 || p.bets.some((b) => b.userId === userId)) throw new RangeError();
    await change(guildId, userId, -stake, t);
    p.bets.push({ userId, side, stake });
    await records.set(guildId, 'prediction', id, p, null, t);
  });
}
async function settle(guildId, id, result, now = Date.now()) {
  return inTransaction(async (t) => {
    const p = await records.get(guildId, 'prediction', id, t);
    if (!p || !['yes','no','cancel'].includes(result) || (now < p.closes && result !== 'cancel')) throw new RangeError();
    if (p.result) return false;
    const winners = p.bets.filter((b) => b.side === result);
    const pay = winners.length ? winners : p.bets;
    const sum = (bets) => bets.reduce((n, b) => n + b.stake, 0);
    const total = sum(p.bets);
    let remaining = total;
    for (const b of pay) {
      const amount = b === pay.at(-1) ? remaining : Math.floor(total * b.stake / sum(pay));
      await change(guildId, b.userId, amount, t);
      remaining -= amount;
    }
    await records.set(guildId, 'prediction', id, { ...p, result }, null, t);
    return true;
  });
}
module.exports = { open, bet, settle };
