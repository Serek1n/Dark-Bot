const { QueryTypes } = require('sequelize');
const { MemberProfile, EconomyTx, sequelize, inTransaction } = require('../../../db');
const records = require('../../utils/records');
const { day } = require('./ledger');

const KIND = 'economy_checkpoint';
const PERIOD = 30 * 86400000;
const currencyTotal = (rows, currency) => rows.filter((row) => row.currency === currency).reduce((sum, row) => sum + row.amount, 0);
const amountOf = (profile, currency) => Number(currency === 'coins' ? profile.balance : profile.crystals) || 0;

async function earned(guildId, userId, since, transaction) {
  return sequelize.query('SELECT currency, kind, SUM(amount) AS amount FROM economy_earn WHERE guildId=? AND userId=? AND day>=? GROUP BY currency, kind',
    { replacements: [guildId, userId, since], type: QueryTypes.SELECT, transaction });
}

function checkpoint(guildId, userId, actorId) {
  return inTransaction(async (transaction) => {
    const where = { guildId, userId };
    const profile = await MemberProfile.findOne({ where, transaction, raw: true });
    if (!profile) return false;
    const at = Date.now();
    const since = day(at);
    const lastId = Number(await EconomyTx.max('id', { where, transaction })) || 0;
    await records.set(guildId, KIND, userId, {
      at, since, lastId, actorId, profileId: profile.id, coins: amountOf(profile, 'coins'), crystals: amountOf(profile, 'crystals'),
      earned: await earned(guildId, userId, since, transaction)
    }, new Date(at + PERIOD), transaction);
    return true;
  });
}

function inspect(guildId, userId) {
  return inTransaction(async (transaction) => {
    const baseline = await records.get(guildId, KIND, userId, transaction);
    if (!baseline) return null;
    const profile = await MemberProfile.findOne({ where: { guildId, userId }, transaction, raw: true });
    if (!profile || profile.id !== baseline.profileId) return null;
    const journal = await sequelize.query('SELECT currency, kind, SUM(amount) AS amount FROM economy_tx WHERE guildId=? AND userId=? AND id>? GROUP BY currency, kind',
      { replacements: [guildId, userId, baseline.lastId], type: QueryTypes.SELECT, transaction });
    const amounts = new Map();
    function add(rows, sign) {
      for (const row of rows) {
        const key = row.currency + ':' + row.kind;
        amounts.set(key, { ...row, amount: (amounts.get(key)?.amount || 0) + sign * Number(row.amount) });
      }
    }
    add(journal, 1);
    add(await earned(guildId, userId, baseline.since, transaction), 1);
    add(baseline.earned, -1);
    const sources = [...amounts.values()].filter((row) => row.amount).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    const balances = ['coins', 'crystals'].map((currency) => {
      const expected = baseline[currency] + currencyTotal(sources, currency);
      const actual = amountOf(profile, currency);
      return { currency, expected, actual, difference: actual - expected };
    });
    return { at: baseline.at, balances, sources };
  });
}
module.exports = { checkpoint, inspect };
