// Perk auctions for server coins (/auction): the server's team puts up a role (for some days or for good) or another perk
// the team hands out itself (a slot on the showcase, a personal review…); members bid with coins on the public card.
//   · Never a moderation right: a role that gives management, punishments or deleting messages is refused when the auction
//     is created and again when it is given (bot/utils/safeRole.js, COL-06).
//   · Only the leading bid is held (economy_holds, toId «auc:<id>», status «bid»). A higher bid returns the coins of the one
//     it beat in the same transaction, and that member gets a private message with a button for a quick answer bid.
//   · A bid in the last snipeSec seconds moves the end to «now + extendSec» (anti-snipe).
//   · At the end the winner's held coins become «paid» (to the treasury when the server keeps one), the role is given; if the
//     role cannot be given (left the server, the role is gone or too high) the coins go back and the outcome is «failed».
//   · The card is edited at most once in 10 s (bot/utils/liveEdit.js, COL-04); every change of one auction runs under its lock.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const live = require('../utils/liveEdit');
const { withLock } = require('../utils/lock');
const { selfGiveRefusal, DANGEROUS } = require('../utils/safeRole');
const { fmtNum } = require('../../shared/time');

const PREFIX = 'auc:'; // auc:<ask|custom|modal|place>:<id>[:<amount>]
const KEEP_DAYS = 90;
const MAX_PRICE = 1_000_000_000;

class AuctionError extends Error {}
const fail = (text) => { throw new AuctionError(text); };
const holdKey = (id) => `auc:${id}`;
const fmt = (n) => fmtNum(Math.trunc(Number(n) || 0)).replace(/\s/g, ' ');
const ts = (d, f = 'R') => `<t:${Math.floor(new Date(d).getTime() / 1000)}:${f}>`;
const econ = () => require('./econ/config');
const ledger = () => require('./econ/ledger');

async function settingsOf(guildId) { return require('./leveling').getOrCreateSettings(guildId); }
const cfgOf = (settings) => econ().params(settings, 'auctions');
const coinName = (settings) => settings?.currencyName || 'монет';

/** The smallest bid accepted now. */
const minNext = (a) => (a.leaderId ? a.price + a.step : a.startPrice);

/** Why this role cannot be a perk (text), or null. Management, punishments, deleting messages, @everyone — never. */
function roleRefusal(role, guild) {
  const why = selfGiveRefusal(role, guild);
  if (why) return `Роль не подходит: ${why}.`;
  let bits = 0n;
  try { bits = BigInt(role.permissions?.bitfield ?? role.permissions ?? 0); } catch { bits = 0n; }
  if ((bits & DANGEROUS) !== 0n) return 'Роль даёт права модерации — их не продают, ни за какие монеты.';
  return null;
}

function perkLine(a) {
  if (a.roleId) return `Роль <@&${a.roleId}> ${a.termDays > 0 ? `на ${a.termDays} дн.` : 'навсегда'}`;
  return 'Перк выдаёт команда сервера — победителю придёт сообщение';
}

// ---------------------------------------------------------------- the card
async function card(a, settings = null) {
  const s = settings || (await settingsOf(a.guildId));
  const cfg = cfgOf(s);
  const coins = coinName(s);
  const open = a.status === 'open';
  const e = new EmbedBuilder().setColor(open ? 0x9a93ff : a.outcome === 'won' ? 0x3ba55d : 0x5c5f66).setTitle(`Аукцион: ${a.title}`)
    .setFooter({ text: `Аукцион №${a.id} · ставки — монетами сервера` });
  const lines = [];
  if (a.description) lines.push(a.description, '');
  lines.push(`**Лот:** ${perkLine(a)}`);
  if (open) {
    lines.push(a.leaderId ? `**Ведущая ставка:** ${fmt(a.price)} ${coins} — <@${a.leaderId}>` : `**Стартовая цена:** ${fmt(a.startPrice)} ${coins}`);
    lines.push(`**Шаг:** ${fmt(a.step)} · **ставок:** ${a.bids} · **окончание:** ${ts(a.endsAt)} (${ts(a.endsAt, 't')})`);
    lines.push(`Ставка в последние ${cfg.snipeSec} с продлевает торги на ${cfg.extendSec} с. Держится только ведущая ставка: если вас перебьют, монеты сразу вернутся.`);
    if (a.extended) lines.push(`Торги продлевались: ${a.extended} раз.`);
  } else if (a.status === 'cancelled') {
    lines.push('**Аукцион отменён.** Ставка возвращена.');
  } else if (a.outcome === 'won') {
    lines.push(`**Победитель:** <@${a.winnerId}> — ${fmt(a.price)} ${coins} · ставок: ${a.bids}`);
  } else if (a.outcome === 'failed') {
    lines.push(`**Перк выдать не удалось** — ставка <@${a.winnerId}> возвращена.`);
  } else {
    lines.push('**Торги окончены без ставок.**');
  }
  e.setDescription(lines.join('\n').slice(0, 4000));
  const components = open ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}ask:${a.id}`).setLabel('Сделать ставку').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`${PREFIX}custom:${a.id}`).setLabel('Своя сумма').setStyle(ButtonStyle.Secondary))] : [];
  return { embeds: [e], components, allowedMentions: { parse: [] } };
}

async function channelOf(client, a) { return client?.channels?.cache?.get(a.channelId) || (await client?.channels?.fetch?.(a.channelId).catch(() => null)); }
function refresh(client, a, final = false) {
  if (!client || !a.messageId) return Promise.resolve();
  const key = `auction:${a.id}`;
  const edit = async () => {
    const fresh = await db.Auction.findByPk(a.id);
    if (!fresh) return;
    const ch = await channelOf(client, fresh);
    const msg = ch?.messages && fresh.messageId ? await ch.messages.fetch(fresh.messageId).catch(() => null) : null;
    if (!msg) throw Object.assign(new Error('the card is gone'), { code: 10008 });
    await msg.edit(await card(fresh));
  };
  if (final) return live.now(key, edit).catch(() => {});
  live.schedule(key, edit, { guildId: a.guildId, kind: 'auction', ref: a.id, channelId: a.channelId, messageId: a.messageId });
  return Promise.resolve();
}

// ---------------------------------------------------------------- create
/** Checks and saves a new auction (without its message). Throws an AuctionError with the reason. */
async function validate(guild, settings, { title, description = '', role = null, termDays = 0, note = '', startPrice, step, hours, now = Date.now() }) {
  if (!econ().isOn(settings, 'auctions')) fail('Аукционы на этом сервере выключены. Включить: панель → Экономика → «Аукционы перков».');
  const cfg = cfgOf(settings);
  const clean = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (clean.length < 2) fail('Название слишком короткое.');
  if (!Number.isInteger(startPrice) || startPrice < 1 || startPrice > MAX_PRICE) fail('Стартовая цена — от 1 монеты.');
  if (!Number.isInteger(step) || step < 1 || step > MAX_PRICE) fail('Шаг ставки — от 1 монеты.');
  if (!Number.isInteger(hours) || hours < 1 || hours > cfg.maxHours) fail(`Торги длятся от 1 до ${cfg.maxHours} ч.`);
  if (!Number.isInteger(termDays) || termDays < 0 || termDays > 365) fail('Срок роли — от 0 (навсегда) до 365 дней.');
  if (role) { const why = roleRefusal(role, guild); if (why) fail(why); }
  if (!role && !String(note || '').trim()) fail('Без роли укажите, что получит победитель и как (поле «что получит»): это сообщение придёт ему в личку.');
  const open = await db.Auction.count({ where: { guildId: guild.id, status: 'open' } });
  if (open >= cfg.maxOpen) fail(`На сервере уже идёт ${open} аукцион(а) — это предел (${cfg.maxOpen}). Дождитесь окончания или поднимите предел в панели.`);
  return { title: clean, description: String(description || '').trim().slice(0, 500), roleId: role?.id || null, termDays: role ? termDays : 0,
    note: String(note || '').trim().slice(0, 500), startPrice, step, endsAt: new Date(now + hours * 3600000) };
}

async function create(interaction, opts) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageGuild)) return say('Создавать аукционы может только участник с правом «Управлять сервером».');
  const channel = interaction.channel;
  if (!channel?.send) return say('В этот канал бот не может написать.');
  const settings = await settingsOf(interaction.guild.id);
  let fields;
  try { fields = await validate(interaction.guild, settings, opts); } catch (err) { if (err instanceof AuctionError) return say(err.message); throw err; }
  const a = await db.Auction.create({ guildId: interaction.guild.id, channelId: channel.id, createdBy: interaction.user.id, ...fields });
  const msg = await channel.send(await card(a, settings)).catch((err) => { logger.warn(`Auction card in ${a.guildId}: ${err.message}`); return null; });
  if (!msg) { await a.destroy(); return say('Не удалось отправить карточку: проверьте права бота в этом канале.'); }
  a.messageId = msg.id; await a.save();
  return say(`Аукцион №${a.id} открыт до ${ts(a.endsAt, 'f')}. Отменить: \`/auction cancel id:${a.id}\` или в панели.`, true);
}

// ---------------------------------------------------------------- bids
class Short extends Error {}

/**
 * A bid of `amount` coins. Under the auction's lock: the bid must be at least the minimum; the bidder's coins are taken (a
 * leader raising their own bid pays only the difference), the beaten leader gets theirs back, a late bid moves the end.
 * Returns { a, beaten: userId|null, extended: bool, min }.
 */
async function bid({ guildId, id, userId, amount, now = Date.now() }) {
  return withLock(`auction:${id}`, async () => {
    const a = await db.Auction.findByPk(Number(id));
    if (!a || a.guildId !== guildId) fail('Этого аукциона уже нет.');
    if (a.status !== 'open' || new Date(a.endsAt).getTime() <= now) fail('Торги уже окончены.');
    const settings = await settingsOf(guildId);
    if (!econ().isOn(settings, 'auctions')) fail('Аукционы на этом сервере выключены.');
    const min = minNext(a);
    const n = Math.trunc(Number(amount));
    if (!Number.isFinite(n) || n < min) fail(`Ставка должна быть не меньше ${fmt(min)} ${coinName(settings)}.`);
    if (n > MAX_PRICE) fail('Слишком большая ставка.');
    if (userId === a.createdBy) fail('Автор аукциона не делает ставок на свой лот.');
    const cfg = cfgOf(settings);
    const { inTransaction, EconomyHold } = db;
    let beaten = null; let extended = false;
    try {
      await inTransaction(async (t) => {
        const mine = await EconomyHold.findOne({ where: { toId: holdKey(a.id), fromId: userId, status: 'bid' }, transaction: t });
        const need = n - Number(mine?.amount || 0);
        if (need > 0 && (await ledger().take(guildId, userId, 'balance', need, 'auction_bid', { note: a.title }, t)) === null) throw new Short();
        if (mine) await mine.update({ amount: n, releaseAt: a.endsAt }, { transaction: t });
        else await EconomyHold.create({ guildId, fromId: userId, toId: holdKey(a.id), currency: 'coins', amount: n, releaseAt: a.endsAt, status: 'bid' }, { transaction: t });
        // the beaten leader's coins go back in the same transaction
        const others = await EconomyHold.findAll({ where: { toId: holdKey(a.id), status: 'bid', fromId: { [Op.ne]: userId } }, transaction: t });
        for (const h of others) {
          const [changed] = await EconomyHold.update({ status: 'returned' }, { where: { id: h.id, status: 'bid' }, transaction: t });
          if (changed) { await ledger().give(guildId, h.fromId, 'balance', h.amount, 'auction_refund', { note: a.title }, t); beaten = h.fromId; }
        }
        const left = new Date(a.endsAt).getTime() - now;
        const update = { leaderId: userId, price: n, bids: a.bids + 1 };
        if (left <= cfg.snipeSec * 1000) { update.endsAt = new Date(now + cfg.extendSec * 1000); update.extended = a.extended + 1; extended = true; }
        await a.update(update, { transaction: t });
      });
    } catch (err) {
      if (err instanceof Short) fail(`Не хватает монет: ставка ${fmt(n)} ${coinName(settings)} списывается сразу (и вернётся, если вас перебьют).`);
      throw err;
    }
    return { a, beaten, extended, min: minNext(a), settings };
  });
}

/** Tells the beaten leader, with a button for the next bid. Never throws. */
async function tellBeaten(client, a, userId, settings) {
  if (!client?.users || !userId) return;
  try {
    const user = await client.users.fetch(userId);
    const guildName = client.guilds?.cache?.get(a.guildId)?.name || 'сервере';
    const next = minNext(a);
    await user.send({
      embeds: [embeds.info(`Вашу ставку на аукционе **${a.title}** (${guildName}) перебили: теперь ${fmt(a.price)} ${coinName(settings)}. Ваши монеты уже вернулись. Торги закончатся ${ts(a.endsAt)}.`)],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${PREFIX}place:${a.id}:${next}`).setLabel(`Ставка ${fmt(next)}`).setStyle(ButtonStyle.Primary))],
      allowedMentions: { parse: [] }
    });
  } catch (err) { logger.info(`Auction outbid DM to ${userId} not sent: ${err.message}`); }
}

// ---------------------------------------------------------------- the end
/** Ends an auction whose time is up: pays and gives the perk, or returns the coins. Under the auction's lock. */
async function finish(client, id, now = Date.now()) {
  return withLock(`auction:${id}`, async () => {
    const a = await db.Auction.findByPk(Number(id));
    if (!a || a.status !== 'open' || new Date(a.endsAt).getTime() > now) return null;
    const { inTransaction, EconomyHold } = db;
    if (!a.leaderId) {
      await a.update({ status: 'ended', outcome: 'none', endedAt: new Date(now) });
      await refresh(client, a, true);
      return 'none';
    }
    const guild = client?.guilds?.cache?.get(a.guildId);
    let outcome = 'won';
    if (a.roleId) {
      if (!guild) return null; // the bot does not see the server right now — try on the next tick
      const role = guild.roles.cache.get(a.roleId);
      let member = null;
      try { member = await guild.members.fetch(a.leaderId); } catch (err) { if (!require('../utils/discordErrors').isGone(err)) return null; }
      if (!member || !role || roleRefusal(role, guild)) outcome = 'failed';
      else {
        try {
          if (a.termDays > 0) await require('./tempRoles').giveOrExtend(guild, member, a.roleId, a.termDays * 86400000, `auction:${a.id}`, `Аукцион: ${a.title}`);
          else await member.roles.add(a.roleId, `Аукцион: ${a.title}`);
        } catch (err) { logger.warn(`Auction ${a.id}: the role was not given: ${err.message}`); outcome = 'failed'; }
      }
    }
    const settings = await settingsOf(a.guildId);
    await inTransaction(async (t) => {
      const holds = await EconomyHold.findAll({ where: { toId: holdKey(a.id), status: 'bid' }, transaction: t });
      for (const h of holds) {
        const won = outcome === 'won' && h.fromId === a.leaderId;
        const [changed] = await EconomyHold.update({ status: won ? 'paid' : 'returned' }, { where: { id: h.id, status: 'bid' }, transaction: t });
        if (!changed) continue;
        if (won) { if (econ().isOn(settings, 'treasury')) await ledger().treasuryAdd(a.guildId, h.amount, t); } else await ledger().give(a.guildId, h.fromId, 'balance', h.amount, 'auction_refund', { note: a.title }, t);
      }
      await a.update({ status: 'ended', outcome, winnerId: a.leaderId, endedAt: new Date(now) }, { transaction: t });
    });
    await refresh(client, a, true);
    const coins = coinName(settings);
    if (outcome === 'won') {
      require('../utils/domainEvents').emit('auction.won', { guildId: a.guildId, userId: a.winnerId, auctionId: a.id, title: a.title, price: a.price });
      const ch = await channelOf(client, a);
      await ch?.send?.({ content: `Аукцион **${a.title}** окончен: побеждает <@${a.winnerId}> со ставкой ${fmt(a.price)} ${coins}.`, allowedMentions: { users: [a.winnerId] } }).catch(() => {});
      const text = a.roleId ? `Вы выиграли аукцион **${a.title}**: роль выдана${a.termDays > 0 ? ` на ${a.termDays} дн.` : ''}.` : `Вы выиграли аукцион **${a.title}**.`;
      await client?.users?.fetch?.(a.winnerId).then((u) => u.send({ embeds: [embeds.success(`${text}${a.note ? `\n\n${a.note}` : ''}`)], allowedMentions: { parse: [] } })).catch(() => {});
    } else {
      await client?.users?.fetch?.(a.leaderId).then((u) => u.send({ embeds: [embeds.info(`Аукцион **${a.title}**: перк выдать не удалось, ваши ${fmt(a.price)} ${coins} вернулись.`)], allowedMentions: { parse: [] } })).catch(() => {});
    }
    return outcome;
  });
}

/** Cancels an open auction: the held bid goes back. Returns true when it was open. */
async function cancel(client, guildId, id) {
  return withLock(`auction:${id}`, async () => {
    const a = await db.Auction.findOne({ where: { guildId, id: Number(id) } });
    if (!a || a.status !== 'open') return false;
    const { inTransaction, EconomyHold } = db;
    await inTransaction(async (t) => {
      const holds = await EconomyHold.findAll({ where: { toId: holdKey(a.id), status: 'bid' }, transaction: t });
      for (const h of holds) {
        const [changed] = await EconomyHold.update({ status: 'returned' }, { where: { id: h.id, status: 'bid' }, transaction: t });
        if (changed) await ledger().give(guildId, h.fromId, 'balance', h.amount, 'auction_refund', { note: a.title }, t);
      }
      await a.update({ status: 'cancelled', endedAt: new Date() }, { transaction: t });
    });
    await refresh(client, a, true);
    return true;
  });
}

// ---------------------------------------------------------------- buttons
const isAuctionComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);

function askView(a, settings) {
  const min = minNext(a);
  return {
    embeds: [embeds.info(`**${a.title}** — минимальная ставка сейчас ${fmt(min)} ${coinName(settings)}. Монеты спишутся сразу и вернутся, если вас перебьют. Торги закончатся ${ts(a.endsAt)}.`)],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}place:${a.id}:${min}`).setLabel(`Ставка ${fmt(min)}`).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`${PREFIX}custom:${a.id}`).setLabel('Своя сумма').setStyle(ButtonStyle.Secondary))],
    allowedMentions: { parse: [] }
  };
}

async function handleComponent(interaction) {
  const [, act, id, amount] = interaction.customId.split(':');
  const say = (text, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(text) : embeds.error(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const client = interaction.client;
  try {
    const a = await db.Auction.findByPk(Number(id));
    if (!a || (interaction.guild && a.guildId !== interaction.guild.id)) fail('Этого аукциона уже нет.');
    if (a.status !== 'open') fail('Торги уже окончены.');
    if (interaction.user.bot) fail('Боты не делают ставок.');
    // a button from a private message: the member must still be on the server
    if (!interaction.guild) {
      const guild = client.guilds?.cache?.get(a.guildId);
      const member = guild ? await guild.members.fetch(interaction.user.id).catch(() => null) : null;
      if (!member) fail('Вы больше не на этом сервере.');
    }
    const settings = await settingsOf(a.guildId);
    if (act === 'ask') return interaction.reply({ ...askView(a, settings), flags: MessageFlags.Ephemeral });
    if (act === 'custom') {
      const modal = new ModalBuilder().setCustomId(`${PREFIX}modal:${a.id}`).setTitle(`Ставка: ${a.title}`.slice(0, 45));
      modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount').setLabel(`Сумма, не меньше ${fmt(minNext(a))}`.slice(0, 45))
        .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(12).setValue(String(minNext(a)))));
      return interaction.showModal(modal);
    }
    let value;
    if (act === 'place') {
      value = Number(amount);
      // the price moved since the button was drawn: show the new minimum instead of bidding more than was clicked
      if (minNext(a) > value) return interaction.reply({ ...askView(a, settings), content: 'Пока вы решали, ставку подняли.', flags: MessageFlags.Ephemeral });
    } else if (act === 'modal') {
      value = Number(String(interaction.fields.getTextInputValue('amount') || '').replace(/[\s_.,]/g, ''));
      if (!Number.isInteger(value)) fail('Сумма — целое число монет.');
    } else fail('Неизвестная кнопка.');
    const r = await bid({ guildId: a.guildId, id: a.id, userId: interaction.user.id, amount: value });
    await refresh(client, r.a);
    if (r.beaten && r.beaten !== interaction.user.id) tellBeaten(client, r.a, r.beaten, r.settings);
    return say(`Ваша ставка ${fmt(value)} ${coinName(r.settings)} ведёт.${r.extended ? ` Ставка в последние секунды — торги продлены до ${ts(r.a.endsAt, 'T')}.` : ''}`, true);
  } catch (err) {
    if (err instanceof AuctionError) return say(err.message);
    throw err;
  }
}

// ---------------------------------------------------------------- lists, time, cleanup
async function listText(guildId) {
  const rows = await db.Auction.findAll({ where: { guildId, status: 'open' }, order: [['endsAt', 'ASC']], limit: 10 });
  if (!rows.length) return 'Сейчас аукционов нет.';
  const settings = await settingsOf(guildId);
  return rows.map((a) => `**№${a.id} · ${a.title}** — ${a.leaderId ? `${fmt(a.price)} ${coinName(settings)} (<@${a.leaderId}>)` : `от ${fmt(a.startPrice)} ${coinName(settings)}`}, до ${ts(a.endsAt)}${a.messageId ? ` · https://discord.com/channels/${a.guildId}/${a.channelId}/${a.messageId}` : ''}`).join('\n');
}

/** Ends the auctions whose time is up. */
async function tick(client, now = Date.now()) {
  const due = await db.Auction.findAll({ where: { status: 'open', endsAt: { [Op.lte]: new Date(now) } }, attributes: ['id'], limit: 50 });
  for (const a of due) await finish(client, a.id, now).catch((err) => logger.warn(`Auction ${a.id} end: ${err.message}`));
}

/** Held bids whose auction is no longer open (the process stopped in between) go back to their owners. */
async function recoverHolds() {
  const rows = await db.EconomyHold.findAll({ where: { status: 'bid', toId: { [Op.like]: 'auc:%' } }, limit: 500 });
  let n = 0;
  for (const h of rows) {
    const a = await db.Auction.findByPk(Number(String(h.toId).slice(4)));
    if (a && a.status === 'open') continue;
    await withLock(`auction:${String(h.toId).slice(4)}`, () => db.inTransaction(async (t) => {
      const [changed] = await db.EconomyHold.update({ status: 'returned' }, { where: { id: h.id, status: 'bid' }, transaction: t });
      if (changed) { await ledger().give(h.guildId, h.fromId, 'balance', h.amount, 'auction_refund', { note: a?.title || 'аукцион' }, t); n++; }
    })).catch((err) => logger.warn(`Auction hold ${h.id}: ${err.message}`));
  }
  return n;
}

async function prune(now = Date.now()) {
  return db.Auction.destroy({ where: { status: { [Op.in]: ['ended', 'cancelled'] }, endedAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } } });
}

let timer = null;
function start(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  let lastPrune = 0;
  recoverHolds().catch((err) => logger.warn(`Auction holds: ${err.message}`));
  const run = oneAtATime(async () => {
    await tick(client);
    if (Date.now() - lastPrune > 6 * 3600 * 1000) { lastPrune = Date.now(); await prune(); }
  }, (err) => logger.warn(`auctions: ${err.message}`));
  clearInterval(timer);
  timer = setInterval(run, 5_000); // the end of a bid fight should not wait long
  timer.unref?.();
  registerStopHook('auctions', () => { clearInterval(timer); timer = null; });
}

module.exports = { PREFIX, KEEP_DAYS, AuctionError, minNext, roleRefusal, card, refresh, validate, create, bid, tellBeaten, finish, cancel, isAuctionComponent, handleComponent, listText, tick, recoverHolds, prune, start };
