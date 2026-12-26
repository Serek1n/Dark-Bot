// Giveaways: a button to enter, a timer, and a random pick of winners when the time is up.
const crypto = require('crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { Giveaway, GiveawayEntry, TempRole, inTransaction } = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { createScheduler, poke: pokeScheduler } = require('../utils/scheduler');
const { withLock } = require('../utils/lock');
const { isEnabled } = require('../utils/features');
const { getOrCreateSettings } = require('./leveling');

const { canSelfGive } = require('../utils/safeRole');
const { formatTerm } = require('../utils/duration');
const { fmtNum } = require('../../shared/time');
const { Op, literal } = require('sequelize');

const PREFIX = 'gw:';
const MAX_ACTIVE = 10;
const RETRY_MS = 60_000;
const monetary = (g) => ['coins', 'crystals'].includes(g.rewardType);
const { isGone } = require('../utils/discordErrors');
const nonOrphaned = { [Op.or]: [{ planKey: null }, { messageId: { [Op.ne]: null } }] };
const waiting = { ...nonOrphaned, ended: false };
const fmt = (n) => fmtNum(Math.trunc(Number(n) || 0)).replace(/\s/g, ' ');
const parseIds = (text) => { try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

/** "1 000 монет", "роль @VIP на 7 д" — what the bot gives each winner, or null. Names come from the server's settings. */
function rewardText(giveaway, settings = {}) {
  if (giveaway.rewardType === 'coins') return `${fmt(giveaway.rewardAmount)} ${settings.currencyName || 'монет'}`;
  if (giveaway.rewardType === 'crystals') return `${fmt(giveaway.rewardAmount)} ${settings.crystalName || 'кристаллов'}`;
  if (giveaway.rewardType === 'role') return `роль <@&${giveaway.rewardRoleId}>${giveaway.rewardSeconds ? ` на ${formatTerm(giveaway.rewardSeconds * 1000)}` : ''}`;
  return null;
}

/**
 * Hands the prize to the winners who have not got it yet. Returns { given: [ids], failed: [ids] }. Never throws.
 * Coins and crystals: the payment and the mark «this one is paid» are ONE transaction, and the list of who is paid is read
 * inside it — a crash in the middle, a second call at the same time or a restart can never pay a winner twice.
 * A role is checked at this moment again (it may have got admin rights since the start) and is given for a while when set;
 * the mark is saved right after each role, not once at the end.
 */
async function grantRewards(guild, giveaway, winnerIds) {
  const out = { given: [], failed: [] };
  if (!giveaway.rewardType || !winnerIds.length) return out;
  const role = giveaway.rewardType === 'role' ? guild?.roles?.cache?.get(giveaway.rewardRoleId) : null;
  for (const id of winnerIds) {
    try {
      if (giveaway.rewardType === 'coins' || giveaway.rewardType === 'crystals') {
        const paid = await inTransaction(async (t) => {
          const fresh = await Giveaway.findByPk(giveaway.id, { transaction: t });
          const done = new Set(parseIds(fresh?.rewarded));
          if (!fresh || done.has(id) || (fresh.payable != null && !parseIds(fresh.payable).includes(id))) return false;
          await require('./econ/ledger').give(giveaway.guildId, id, giveaway.rewardType === 'coins' ? 'balance' : 'crystals', giveaway.rewardAmount, 'giveaway', { note: `#${giveaway.id}` }, t);
          done.add(id);
          await fresh.update({ rewarded: JSON.stringify([...done]) }, { transaction: t });
          giveaway.rewarded = fresh.rewarded;
          return true;
        });
        if (paid) out.given.push(id);
      } else if (giveaway.rewardType === 'role') {
        if (parseIds(giveaway.rewarded).includes(id)) continue;
        if (!role || !canSelfGive(role, guild)) throw new Error('роль недоступна');
        const member = await guild.members.fetch(id);
        const reason = `Приз розыгрыша №${giveaway.id}`;
        if (giveaway.rewardSeconds > 0) {
          const givenBy = `giveaway:${giveaway.id}`;
          const alreadyGiven = member.roles.cache.has(role.id) && await TempRole.findOne({
            where: { guildId: giveaway.guildId, userId: id, roleId: role.id, givenBy }
          });
          if (!alreadyGiven) await require('./tempRoles').giveOrExtend(guild, member, role.id, giveaway.rewardSeconds * 1000, givenBy, reason);
        } else await member.roles.add(role, reason);
        giveaway.rewarded = JSON.stringify([...new Set([...parseIds(giveaway.rewarded), id])]);
        await giveaway.save();
        out.given.push(id);
      }
    } catch (err) {
      logger.warn(`Giveaway ${giveaway.id} prize for ${id}: ${err.message}`);
      out.failed.push(id);
    }
  }
  return out;
}

/**
 * A giveaway paid from the treasury took amount × places at the start. The places nobody won (too few entries) go back to
 * the treasury once, at the end. A winner whose payment failed keeps his place: it is paid on the next start (settleUnpaid).
 */
async function refundUnwon(giveaway, transaction) {
  if (giveaway.rewardSource !== 'treasury' || giveaway.rewardType !== 'coins' || giveaway.refunded) return 0;
  if (!transaction) {
    return inTransaction(async (t) => {
      const fresh = await Giveaway.findByPk(giveaway.id, { transaction: t });
      if (!fresh) return 0;
      const back = await refundUnwon(fresh, t);
      giveaway.refunded = fresh.refunded;
      return back;
    });
  }
  const empty = Math.max(0, giveaway.winnersCount - parseWinners(giveaway).length);
  const back = empty * Number(giveaway.rewardAmount || 0);
  if (back > 0) await require('./econ/ledger').treasuryAdd(giveaway.guildId, back, transaction);
  await giveaway.update({ refunded: true }, { transaction });
  return back;
}

/**
 * A re-draw of a giveaway with coins or crystals must not print money: the prize of a new winner is taken back from the
 * winner he replaces. Whoever has already spent it keeps it — and then that place stays without a new prize.
 * Returns how many prizes may be paid to new winners.
 */
async function reclaimForReroll(giveaway, oldWinners, count, transaction) {
  const ledger = require('./econ/ledger');
  const field = giveaway.rewardType === 'coins' ? 'balance' : 'crystals';
  const paid = parseIds(giveaway.rewarded);
  let freed = entitled(giveaway, oldWinners).filter((id) => !paid.includes(id)).length;
  const stillPaid = [];
  for (const id of paid) {
    if (freed >= count || await ledger.take(giveaway.guildId, id, field, giveaway.rewardAmount, 'giveaway', { note: `#${giveaway.id}: перевыбор` }, transaction) === null) {
      stillPaid.push(id);
    } else freed++;
  }
  return { freed, rewarded: JSON.stringify(stillPaid) };
}

const parseWinners = (g) => parseIds(g.winners);
function entitled(giveaway, winners = parseWinners(giveaway)) {
  if (giveaway.payable != null) return parseIds(giveaway.payable);
  // A legacy result with a previous winner still paid cannot prove which new places were funded.
  if (monetary(giveaway) && parseIds(giveaway.rewarded).some((id) => !winners.includes(id))) return [];
  return winners;
}
const unix = (d) => Math.floor(new Date(d).getTime() / 1000);

function joinRow(giveaway, count = 0, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${PREFIX}${giveaway.id}`)
      .setStyle(ButtonStyle.Success)
      .setEmoji(require('./appEmojis').forButton('🎉'))
      .setLabel(disabled ? 'Завершён' : count ? `Участвовать (${count})` : 'Участвовать')
      .setDisabled(disabled)
  );
}

function giveawayEmbed(giveaway, { count = 0, winnerIds = null, settings = {} } = {}) {
  const ended = Boolean(giveaway.ended);
  // the colour of a running giveaway: its own in «Оформление» → «Игры, медиа и события», else the bot's accent
  const own = settings && settings.appearance !== undefined ? require('./appearance').read(settings).targets.giveaways.color : null;
  const embed = embeds.baseEmbed(ended ? embeds.COLORS.neutral : own ? parseInt(own.slice(1), 16) : embeds.COLORS.primary).setTitle(String(giveaway.prize));
  const lines = [];
  if (ended) {
    lines.push(winnerIds?.length ? `${winnerIds.length > 1 ? '**Победители:**' : '**Победитель:**'} ${winnerIds.map((id) => `<@${id}>`).join(', ')}` : '**Победителя нет:** никто не участвовал.');
    lines.push(`Завершён <t:${unix(giveaway.endsAt)}:R>`);
  } else {
    lines.push('Нажмите на кнопку ниже, чтобы участвовать. Нажмите ещё раз, чтобы выйти.');
    lines.push(`Закончится: <t:${unix(giveaway.endsAt)}:R> (<t:${unix(giveaway.endsAt)}:f>)`);
  }
  lines.push(`Победителей: **${giveaway.winnersCount}**`);
  const reward = rewardText(giveaway, settings);
  if (reward) lines.push(`Приз выдаётся сразу: **${reward}** каждому победителю`);
  if (giveaway.requiredRoleId) lines.push(`Нужна роль: <@&${giveaway.requiredRoleId}>`);
  lines.push(`Организатор: <@${giveaway.hostId}>`);
  if (!ended && count) lines.push(`Участников: **${count}**`);
  return embed.setDescription(lines.join('\n')).setFooter({ text: `Розыгрыш №${giveaway.id}` });
}

/** Random pick without repeats (crypto, so nobody can predict it). */
function pickWinners(ids, n) {
  const pool = [...ids];
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
  return out;
}

async function startGiveaway(interaction, { prize, durationMs, winners, roleId, reward = null, channel = null, planKey = null }) {
  // reward.source 'treasury': the money was already taken from the treasury (bot/modules/econ/treasury.js)
  const target = channel || interaction.channel;
  const giveaway = await Giveaway.create({
    guildId: interaction.guild.id,
    channelId: target.id || interaction.channelId,
    hostId: interaction.user.id,
    planKey,
    prize,
    winnersCount: winners,
    requiredRoleId: roleId || null,
    endsAt: new Date(Date.now() + durationMs),
    rewardType: reward?.type || null,
    rewardAmount: reward?.amount || null,
    rewardRoleId: reward?.roleId || null,
    rewardSeconds: reward?.seconds || null,
    rewardSource: reward?.source || null
  });
  const settings = reward ? await getOrCreateSettings(interaction.guild.id).catch(() => ({})) : {};
  let message;
  try {
    message = await target.send({ nonce: `giveaway-${giveaway.id}`, enforceNonce: true, embeds: [giveawayEmbed(giveaway, { settings })], components: [joinRow(giveaway)], allowedMentions: { parse: [] } });
    await giveaway.update({ messageId: message.id });
  } catch (err) {
    // The send may have reached Discord. Retain the linked row so recovery can reconcile it.
    if (planKey && (message || !(err.status >= 400 && err.status < 500 && err.status !== 429))) throw err;
    await message?.delete?.().catch((cleanupError) => logger.warn(`Giveaway ${giveaway.id} message cleanup failed: ${cleanupError.name}`));
    await giveaway.destroy().catch((cleanupError) => logger.warn(`Giveaway ${giveaway.id} cleanup failed: ${cleanupError.name}`));
    throw err;
  }
  pokeScheduler('giveaways'); // wake the scheduler: this one may end sooner than anything it was waiting for
  return giveaway;
}

function publishGiveaway(interaction, options) {
  const guildId = interaction.guild.id;
  return withLock(`giveaway:create:${guildId}`, async () => {
    const active = await Giveaway.count({ where: { ...waiting, guildId, endsAt: { [Op.gt]: new Date() } } });
    return active >= MAX_ACTIVE ? null : startGiveaway(interaction, options);
  });
}

function messageLink(giveaway) {
  if (!giveaway.messageId) return null;
  return 'https://discord.com/channels/' + [giveaway.guildId, giveaway.channelId, giveaway.messageId].map(encodeURIComponent).join('/');
}

async function entryCounts(giveaways) {
  if (!giveaways.length) return new Map();
  const rows = await GiveawayEntry.findAll({
    where: { giveawayId: giveaways.map(({ id }) => id) },
    attributes: ['giveawayId', [GiveawayEntry.sequelize.fn('COUNT', '*'), 'n']],
    group: ['giveawayId'],
    raw: true
  });
  return new Map(rows.map((row) => [row.giveawayId, Number(row.n)]));
}

/** Ends a giveaway (or re-draws winners of an ended one) and announces the result. Safe to call twice. */
async function finishGiveaway(client, giveaway, { reroll = false } = {}) {
  return withLock(`giveaway:${giveaway.id}`, async () => {
    await giveaway.reload();
    if (Boolean(giveaway.ended) !== reroll || (giveaway.planKey && !giveaway.messageId)) return null;

    const entries = await GiveawayEntry.findAll({ where: { giveawayId: giveaway.id } });
    let ids = entries.map((e) => e.userId);
    const oldWinners = parseWinners(giveaway);
    if (reroll) ids = ids.filter((id) => !oldWinners.includes(id));

    // Only people who are still on the server (and still have the required role) can win. Entries are drawn in
    // random order and checked one by one until there are enough winners: with thousands of entries only a handful
    // of members are asked from Discord, not every one of them.
    const winnerIds = [];
    let guild;
    try {
      guild = client.guilds?.cache?.get(giveaway.guildId);
      if (ids.length && !guild) {
        if (!client.guilds?.fetch) throw new Error('Guild unavailable');
        try {
          guild = await client.guilds.fetch(giveaway.guildId);
          if (!guild) throw new Error('Guild unavailable');
        } catch (err) {
          if (!isGone(err)) throw err;
        }
      }
      for (const id of guild ? pickWinners(ids, ids.length) : []) {
        if (winnerIds.length >= giveaway.winnersCount) break;
        const fetch = () => guild.members.fetch({ user: id, force: true });
        const member = await fetch().catch((err) => isGone(err) ? null : fetch().catch((again) => {
          if (isGone(again)) return null;
          throw again;
        }));
        if (!member || (giveaway.requiredRoleId && !member.roles?.cache?.has?.(giveaway.requiredRoleId))) continue;
        winnerIds.push(id);
      }
    } catch (err) {
      if (!reroll) {
        await giveaway.update({ retryAt: new Date(Date.now() + RETRY_MS) });
        pokeScheduler('giveaways');
      }
      logger.warn(`Giveaway ${giveaway.id}: member check unavailable (${err.code || err.name})`);
      return null;
    }
    if (reroll && !winnerIds.length) return [];

    let payable = winnerIds;
    await inTransaction(async (transaction) => {
      let rewarded = giveaway.rewarded;
      if (reroll && monetary(giveaway)) {
        await refundUnwon(giveaway, transaction);
        const result = await reclaimForReroll(giveaway, oldWinners, winnerIds.length, transaction);
        rewarded = result.rewarded;
        payable = winnerIds.slice(0, result.freed);
      }
      await giveaway.update({ ended: true, winners: JSON.stringify(winnerIds), payable: JSON.stringify(payable),
        rewarded, retryAt: null }, { transaction });
      if (!reroll) await refundUnwon(giveaway, transaction);
    });
    require('../utils/liveEdit').forget(`giveaway:${giveaway.id}`);
    const settings = giveaway.rewardType ? await getOrCreateSettings(giveaway.guildId).catch(() => ({})) : {};
    const paid = await grantRewards(guild, giveaway, payable);
    paid.notPaid = winnerIds.filter((id) => !payable.includes(id));
    const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
    if (channel) {
      const original = giveaway.messageId ? await channel.messages?.fetch?.(giveaway.messageId).catch(() => null) : null;
      await original?.edit?.({ embeds: [giveawayEmbed(giveaway, { winnerIds, settings })], components: [joinRow(giveaway, 0, true)] }).catch(() => {});
      let text = winnerIds.length
        ? `🎉 Поздравляем, ${winnerIds.map((id) => `<@${id}>`).join(', ')}! Вы выиграли **${giveaway.prize}**.`
        : `Розыгрыш «${giveaway.prize}» закончился без победителя: подходящих участников нет.`;
      if (paid.given.length) text += `\n🎁 Уже начислено: ${rewardText(giveaway, settings)}${paid.given.length < winnerIds.length ? ` (${paid.given.map((id) => `<@${id}>`).join(', ')})` : ''}.`;
      if (paid.failed.length) text += `\n⚠️ Не удалось выдать приз: ${paid.failed.map((id) => `<@${id}>`).join(', ')} — администрация выдаст вручную.`;
      if (paid.notPaid.length) text += `\nℹ️ Без приза: ${paid.notPaid.map((id) => `<@${id}>`).join(', ')} — прежний победитель уже потратил его, а новых монет перевыбор не создаёт.`;
      await channel.send({ content: text, allowedMentions: { users: winnerIds }, reply: original ? { messageReference: original.id, failIfNotExists: false } : undefined }).catch(() => {});
    }
    return winnerIds;
  });
}

const isGiveawayButton = (i) => i.isButton?.() && i.customId?.startsWith(PREFIX);

async function handleGiveawayButton(interaction) {
  const id = Number(interaction.customId.slice(PREFIX.length));
  const reply = (embed) => interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  const giveaway = Number.isInteger(id) ? await Giveaway.findByPk(id) : null;
  if (giveaway?.planKey && !giveaway.messageId) return reply(embeds.info('Публикация розыгрыша ещё проверяется.'));
  if (!giveaway || giveaway.guildId !== interaction.guildId) return reply(embeds.error('Этот розыгрыш не найден.'));
  if (!isEnabled(await getOrCreateSettings(interaction.guildId), 'giveaways')) return reply(embeds.info('Розыгрыши на этом сервере отключены.'));
  if (giveaway.ended || new Date(giveaway.endsAt) <= new Date()) return reply(embeds.info('Этот розыгрыш уже закончился.'));
  if (giveaway.requiredRoleId && !interaction.member?.roles?.cache?.has?.(giveaway.requiredRoleId)) {
    return reply(embeds.error(`Чтобы участвовать, нужна роль <@&${giveaway.requiredRoleId}>.`));
  }

  const where = { giveawayId: giveaway.id, userId: interaction.user.id };
  const existing = await GiveawayEntry.findOne({ where });
  if (existing) await existing.destroy();
  else {
    await GiveawayEntry.findOrCreate({ where });
    require('./achievements').touch(interaction.guildId, interaction.user.id, { channel: interaction.channel }); // «Участник» — an event
  }

  await reply(existing ? embeds.info('Вы вышли из розыгрыша.') : embeds.success('Вы участвуете в розыгрыше. Удачи!'));
  scheduleCounterEdit(giveaway, interaction.message);
}

// The counter on the button is a «live» card (bot/utils/liveEdit.js): at most one edit in 10 s per giveaway, with the
// count read at the moment of the edit — hundreds of clicks must not mean hundreds of edits (Discord would refuse them).
function scheduleCounterEdit(giveaway, message) {
  if (!message?.edit) return;
  require('../utils/liveEdit').schedule(`giveaway:${giveaway.id}`, async () => {
    const count = await GiveawayEntry.count({ where: { giveawayId: giveaway.id } }).catch(() => null);
    const settings = giveaway.rewardType ? await getOrCreateSettings(giveaway.guildId).catch(() => ({})) : {};
    if (count !== null) await message.edit({ embeds: [giveawayEmbed(giveaway, { count, settings })], components: [joinRow(giveaway, count)] });
  }, { guildId: giveaway.guildId, kind: 'giveaway', ref: giveaway.id, channelId: message.channelId || giveaway.channelId, messageId: message.id || giveaway.messageId });
}

async function tick(client) {
  const now = new Date();
  const due = await Giveaway.findAll({ where: { ...waiting, endsAt: { [Op.lte]: now },
    [Op.and]: [{ [Op.or]: [{ retryAt: null }, { retryAt: { [Op.lte]: now } }] }] },
  order: [['endsAt', 'ASC']], limit: 50 });
  for (const g of due) {
    try {
      await finishGiveaway(client, g);
    } catch (err) {
      logger.error(`Giveaway ${g.id} could not be finished:`, err.message);
    }
  }
}

let scheduler = null;
function startGiveawayScheduler(client) {
  if (scheduler) scheduler.stop();
  scheduler = createScheduler({ name: 'giveaways', nextDue: async () => {
    const row = await Giveaway.findOne({ where: waiting, attributes: [[literal('MIN(MAX(endsAt, COALESCE(retryAt, endsAt)))'), 'due']], raw: true });
    return row?.due;
  }, run: () => tick(client) }).start();
}

/** Resume approved payouts after a restart. Old rows are checked only within the legacy recovery window. */
async function settleUnpaid(client) {
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000);
  const pending = literal(`EXISTS (
    SELECT 1 FROM json_each(payable) AS award
    WHERE award.value NOT IN (SELECT value FROM json_each(rewarded))
  )`);
  let cursor = 0;
  while (true) {
    const rows = await Giveaway.findAll({ where: { ended: true, rewardType: { [Op.ne]: null }, id: { [Op.gt]: cursor },
      [Op.or]: [{ payable: null, endsAt: { [Op.gte]: cutoff } }, { payable: { [Op.ne]: null }, [Op.and]: pending }] },
    order: [['id', 'ASC']], limit: 100 });
    if (!rows.length) return;
    for (const g of rows) {
      cursor = g.id;
      await withLock(`giveaway:${g.id}`, async () => {
        await g.reload();
        const winners = entitled(g);
        const paid = new Set(parseIds(g.rewarded));
        if (g.rewardSource === 'treasury' && !g.refunded) await refundUnwon(g).catch(() => {});
        if (winners.every((id) => paid.has(id))) return;
        const guild = client.guilds.cache.get(g.guildId);
        if (guild) await grantRewards(guild, g, winners);
      }).catch((err) => logger.warn(`Giveaway ${g.id}: recovery failed: ${err.message}`));
    }
  }
}

module.exports = { settleUnpaid, refundUnwon, startGiveaway, publishGiveaway, finishGiveaway, giveawayEmbed, joinRow, grantRewards, rewardText, pickWinners, isGiveawayButton, handleGiveawayButton, startGiveawayScheduler, tick, parseWinners, messageLink, entryCounts, MAX_ACTIVE, nonOrphaned };
