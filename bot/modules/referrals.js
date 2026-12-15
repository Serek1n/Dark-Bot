// The referral program of the DARK platform. A person shares his link (…/?ref=<his Discord ID>, shown in the wallet); a
// NEW person who opens it and signs in with Discord becomes «invited» by him (once, for good). The inviter gets DARK Coins:
//   - for a server: REWARD.server coins when the invited person adds the bot to a server he owns with at least
//     REWARD.minMembers members — paid after REWARD.serverHoldDays days if the bot is still there (once per invited person);
//   - for a purchase: REWARD.buyPercent % (in coins, 1 coin per ruble) of the invited person's first paid order — paid after
//     the usual waiting time of rewards, unless the payment was returned (once per invited person).
// Not more than REWARD.perMonth server rewards a month per inviter. Not counted: oneself, a person who already used the
// platform before the link (a wallet, an order, Support Pack, settings), Discord accounts younger than REWARD.minAccountDays,
// a server the bot was already on before the invitation, and a server the inviter owns himself.
const { Op } = require('sequelize');
const db = () => require('../../db');
const coins = () => require('./darkCoins');
const logger = require('../utils/logger');

const REWARD = { server: 100, minMembers: 20, serverHoldDays: 7, buyPercent: 10, perMonth: 20, minAccountDays: 30 };
const DAY = 86400000;
const isId = (v) => /^\d{17,20}$/.test(String(v || ''));
const accountAge = (id) => { try { return Date.now() - Number((BigInt(id) >> 22n) + 1420070400000n); } catch { return 0; } };

/** Has this person used the platform before (then a link does not make him «invited»)? */
async function knownBefore(userId) {
  const { DarkWallet, RubOrder, SupportPack, UserPref, DarkCoinTx } = db();
  const id = String(userId);
  const found = await Promise.all([
    DarkWallet.findOne({ where: { userId: id } }),
    RubOrder.findOne({ where: { userId: id } }),
    SupportPack.findOne({ where: { userId: id } }),
    UserPref.findOne({ where: { userId: id } }),
    DarkCoinTx.findOne({ where: { userId: id } })
  ]);
  return found.some(Boolean);
}

/**
 * The first sign-in after an invitation link: writes who invited whom. Returns the row, or null (with no error) when the
 * invitation does not count. Never throws for a bad link — signing in must not fail because of it.
 */
async function bind(invitedId, inviterId) {
  if (!isId(invitedId) || !isId(inviterId) || String(invitedId) === String(inviterId)) return null;
  const { Referral } = db();
  if (await Referral.findOne({ where: { invitedId: String(invitedId) } })) return null;
  if (accountAge(invitedId) < REWARD.minAccountDays * DAY || accountAge(inviterId) < REWARD.minAccountDays * DAY) return null;
  if (await knownBefore(invitedId)) return null;
  if (await coins().isFrozen(inviterId)) return null;
  const [row, created] = await Referral.findOrCreate({ where: { invitedId: String(invitedId) }, defaults: { inviterId: String(inviterId) } });
  return created ? row : null;
}

/** How many server rewards the inviter got (or waits for) in the last 30 days. */
async function serverRewardsThisMonth(inviterId, now = new Date()) {
  return db().Referral.count({ where: { inviterId: String(inviterId), serverAt: { [Op.gte]: new Date(now - 30 * DAY) } } });
}

/**
 * The bot joined a server (Events.GuildCreate): if its owner was invited and has not earned his inviter a server reward yet,
 * the reward waits REWARD.serverHoldDays days. A server the bot was on before the invitation does not count.
 */
async function onBotJoined(guild, { wasBefore = false } = {}) {
  if (!guild || wasBefore) return null;
  const ownerId = String(guild.ownerId || '');
  if (!isId(ownerId)) return null;
  const { Referral } = db();
  const ref = await Referral.findOne({ where: { invitedId: ownerId, serverAt: null } });
  if (!ref || ref.inviterId === ownerId) return null;
  if (Number(guild.memberCount || 0) < REWARD.minMembers) return null;
  // a server the bot already served before the invitation is not a new one
  const had = await db().GuildSettings.findOne({ where: { guildId: String(guild.id) }, attributes: ['createdAt'] }).catch(() => null);
  if (had && had.createdAt && new Date(had.createdAt) < new Date(ref.createdAt)) return null;
  if (await serverRewardsThisMonth(ref.inviterId) >= REWARD.perMonth) return null;
  const [n] = await Referral.update({ serverGuildId: String(guild.id), serverAt: new Date() }, { where: { id: ref.id, serverAt: null } });
  if (!n) return null; // a second event for the same person
  const pending = await coins().queueReward(ref.inviterId, REWARD.server, {
    kind: 'ref', opKey: `ref:server:${ownerId}`, note: `Приглашение: сервер ${String(guild.name || '').slice(0, 60)}`,
    guildId: String(guild.id), userId: ownerId, holdMs: REWARD.serverHoldDays * DAY
  });
  logger.info(`Referral: server ${guild.id} of ${ownerId} → reward for ${ref.inviterId} waits ${REWARD.serverHoldDays} days`);
  return pending;
}

/** A paid order (bot/modules/rubShop.js credit): the inviter's share of the invited person's FIRST purchase. */
async function onPurchase(order) {
  if (!order || !isId(order.userId)) return null;
  const { Referral } = db();
  const ref = await Referral.findOne({ where: { invitedId: String(order.userId), purchaseAt: null } });
  if (!ref) return null;
  const amount = Math.floor(Number(order.amount || 0) * REWARD.buyPercent / 100);
  const [n] = await Referral.update({ purchaseAt: new Date() }, { where: { id: ref.id, purchaseAt: null } });
  if (!n || amount < 1) return null;
  return coins().queueReward(ref.inviterId, amount, { kind: 'refbuy', opKey: `ref:buy:${order.userId}`, note: `Приглашение: покупка приглашённого (заказ №${order.id})`, userId: String(order.userId) });
}

/** Is a waiting referral reward still deserved? A reason to cancel it, or null. */
async function stillValid(p) {
  if (p.kind === 'ref' && p.guildId) {
    const client = require('../../web/botBridge').getClient?.();
    const guild = client?.guilds?.cache?.get(p.guildId);
    if (client?.isReady?.() && !guild) return 'бота убрали с сервера';
    if (guild && Number(guild.memberCount || 0) < REWARD.minMembers) return `на сервере меньше ${REWARD.minMembers} участников`;
  }
  if (p.kind === 'refbuy' && p.userId) {
    const back = await db().RubOrder.findOne({ where: { userId: String(p.userId), status: 'chargeback' } });
    if (back) return 'оплату вернули';
  }
  return null;
}

/** The wallet's block: the link's code and what the person's invitations brought. */
async function summary(inviterId) {
  const { Referral, DarkCoinPending } = db();
  const id = String(inviterId);
  const [invited, servers, rewards] = await Promise.all([
    Referral.count({ where: { inviterId: id } }),
    Referral.count({ where: { inviterId: id, serverAt: { [Op.ne]: null } } }),
    DarkCoinPending.findAll({ where: { wallet: id, kind: ['ref', 'refbuy'] }, attributes: ['amount', 'status'] })
  ]);
  const earned = rewards.filter((r) => r.status === 'paid').reduce((x, r) => x + r.amount, 0);
  const waiting = rewards.filter((r) => r.status === 'pending' || r.status === 'held').reduce((x, r) => x + r.amount, 0);
  return { invited, servers, earned, waiting, leftThisMonth: Math.max(0, REWARD.perMonth - await serverRewardsThisMonth(id)) };
}

module.exports = { REWARD, bind, onBotJoined, onPurchase, stillValid, summary, knownBefore };
