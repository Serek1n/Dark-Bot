// The task board (/bounty): a member offers server coins for a piece of work. The reward is held from the author's balance at
// once (economy_holds, toId «bty:<id>», status «bounty» → «paid» or «returned»), so the worker knows the money is there.
//   open → «Взять задачу» (anyone but the author) → taken: a thread under the card is the place to hand the result in
//   taken → «Сдать работу» (the worker) → review → «Принять» (the author): the reward goes to the worker (minus the treasury's
//     deal tax when the server keeps a treasury), a «thank you» of the kind «Выполненная задача» counts in the usefulness
//     rating with its fading (bot/modules/kudos.js), the event bounty.done goes out
//   review → «На доработку» (the author) → taken again · «Спор» (either side) → a moderator who is neither side decides
//   open → «Отменить» (the author): coins back · the worker may give a task up («Отказаться») → open again
//   an open task past its date goes back to the author; a taken one past its date may be freed by the author; a handed-in
//   task the author has not answered for REVIEW_DAYS counts as accepted (the worker is not left waiting forever).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');
const { fmtNum } = require('../../shared/time');

const PREFIX = 'bty:'; // bty:<action>:<id>
const REVIEW_DAYS = 3;
const KEEP_DAYS = 365; // finished tasks stay for the passport and the panel this long
const MAX_REWARD = 1_000_000_000;
const DAY = 86400000;
const LIVE = ['board', 'open', 'taken', 'review', 'disputed'];

class BountyError extends Error {}
const fail = (text) => { throw new BountyError(text); };
const holdKey = (id) => `bty:${id}`;
const fmt = (n) => fmtNum(Math.trunc(Number(n) || 0)).replace(/\s/g, ' ');
const ts = (d, f = 'R') => `<t:${Math.floor(new Date(d).getTime() / 1000)}:${f}>`;
const econ = () => require('./econ/config');
const ledger = () => require('./econ/ledger');
const settingsOf = (guildId) => require('./leveling').getOrCreateSettings(guildId);
const coinName = (settings) => settings?.currencyName || 'монет';
const isModerator = (member) => !!member?.permissions?.has?.(PermissionFlagsBits.ModerateMembers) || !!member?.permissions?.has?.(PermissionFlagsBits.ManageGuild);

const STATUS = {
  board: 'Доска',
  open: 'Ищет исполнителя', taken: 'В работе', review: 'Сдана — ждёт приёмки автора', disputed: 'Спор — решает модератор',
  done: 'Принята и оплачена', cancelled: 'Отменена автором — награда вернулась', expired: 'Срок вышел — награда вернулась'
};

// ---------------------------------------------------------------- the card
function card(b, settings = null, now = Date.now()) {
  const coins = coinName(settings);
  const color = b.status === 'done' ? 0x3ba55d : ['cancelled', 'expired'].includes(b.status) ? 0x5c5f66 : b.status === 'disputed' ? 0xed4245 : 0x9a93ff;
  const lines = [];
  if (b.description) lines.push(b.description, '');
  lines.push(`**Награда:** ${fmt(b.reward)} ${coins} — удержана у бота`, `**Автор:** <@${b.authorId}>`);
  if (LIVE.includes(b.status)) {
    const rate = rewardTaxRate(settings);
    if (rate > 0) {
      const tax = ledger().percent(b.reward, rate);
      lines.push(`По текущей ставке ${rate}%: налог ${fmt(tax)}, исполнителю ${fmt(b.reward - tax)} ${coins}.`);
    }
  }
  if (b.workerId) lines.push(`**Исполнитель:** <@${b.workerId}>`);
  lines.push(`**Статус:** ${STATUS[b.status] || b.status}`);
  if (LIVE.includes(b.status)) lines.push(`**Срок:** ${ts(b.dueAt, 'f')} (${ts(b.dueAt)})`);
  if (b.status === 'review' && b.submittedAt) lines.push(`Если автор не ответит ${ts(new Date(b.submittedAt).getTime() + REVIEW_DAYS * DAY)}, работа будет принята.`);
  if (b.outcome) lines.push('', b.outcome);
  const e = new EmbedBuilder().setColor(color).setTitle(`Задача №${b.id}: ${b.title}`).setDescription(lines.join('\n').slice(0, 4000))
    .setFooter({ text: 'Биржа задач · результат сдают в ветке под этим сообщением' });
  const btn = (act, label, style) => new ButtonBuilder().setCustomId(`${PREFIX}${act}:${b.id}`).setLabel(label).setStyle(style);
  const rows = [];
  if (b.status === 'open') rows.push(new ActionRowBuilder().addComponents(btn('take', 'Взять задачу', ButtonStyle.Primary), btn('cancel', 'Отменить (автор)', ButtonStyle.Secondary)));
  if (b.status === 'taken') {
    const r = new ActionRowBuilder().addComponents(btn('submit', 'Сдать работу', ButtonStyle.Success), btn('drop', 'Отказаться', ButtonStyle.Secondary));
    if (new Date(b.dueAt).getTime() <= now) r.addComponents(btn('release', 'Снять исполнителя (автор)', ButtonStyle.Secondary));
    rows.push(r);
  }
  if (b.status === 'review') rows.push(new ActionRowBuilder().addComponents(btn('accept', 'Принять', ButtonStyle.Success), btn('rework', 'На доработку', ButtonStyle.Secondary), btn('dispute', 'Спор', ButtonStyle.Danger)));
  if (b.status === 'disputed') rows.push(new ActionRowBuilder().addComponents(btn('toWorker', 'Награду исполнителю', ButtonStyle.Primary), btn('toAuthor', 'Вернуть автору', ButtonStyle.Secondary)));
  return { embeds: [e], components: rows, allowedMentions: { parse: [] } };
}

async function messageOf(client, b) {
  if (!client || !b.messageId) return null;
  const ch = client.channels?.cache?.get(b.channelId) || (await client.channels?.fetch?.(b.channelId).catch(() => null));
  return ch?.messages ? ch.messages.fetch(b.messageId).catch(() => null) : null;
}
/** The card after a change that did not come from a press on it (the clock, the panel). Never throws. */
async function refresh(client, b) {
  const msg = await messageOf(client, b);
  if (msg) await msg.edit(card(b, await settingsOf(b.guildId))).catch(() => {});
}
async function tellThread(client, b, text, users = []) {
  if (!client || !b.threadId) return;
  const th = client.channels?.cache?.get(b.threadId) || (await client.channels?.fetch?.(b.threadId).catch(() => null));
  await th?.send?.({ content: text, allowedMentions: { users } }).catch(() => {});
}

// ---------------------------------------------------------------- create
/** Checks the new task. Returns the clean fields or throws a BountyError. */
async function validate(guildId, settings, authorId, { title, description = '', reward, days }) {
  if (!econ().isOn(settings, 'bounties')) fail('Биржа задач на этом сервере выключена. Включить: панель → Экономика → «Биржа задач».');
  const cfg = econ().params(settings, 'bounties');
  const clean = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (clean.length < 3) fail('Название слишком короткое.');
  if (!Number.isInteger(reward) || reward < cfg.minReward || reward > MAX_REWARD) fail(`Награда — от ${fmt(cfg.minReward)} ${coinName(settings)}.`);
  if (!Number.isInteger(days) || days < 1 || days > cfg.maxDays) fail(`Срок — от 1 до ${cfg.maxDays} дн.`);
  const mine = await db.Bounty.count({ where: { guildId, authorId, status: { [Op.in]: LIVE } } });
  if (mine >= cfg.maxOpen) fail(`У вас уже ${mine} задач(и) в работе — это предел (${cfg.maxOpen}). Дождитесь, пока их закроют.`);
  return { title: clean, description: String(description || '').trim().slice(0, 1000), reward, days };
}

/** Saves the task and holds the reward. Returns the row, or throws a BountyError (not enough coins). */
async function open({ guildId, channelId, authorId, title, description, reward, days, board = null, now = Date.now() }) {
  class Short extends Error {}
  try {
    return await db.inTransaction(async (t) => {
      if (board && (board.guildId !== guildId || board.channelId !== channelId || board.createdBy !== authorId ||
          !board.assigneeId || board.assigneeId === authorId || ['done','declined'].includes(board.stage))) fail('Недостаточно прав.');
      const b = await db.Bounty.create({ guildId, channelId, authorId, title, description, reward,
        ...(board ? { status:'board', workerId:board.assigneeId } : {}), dueAt: new Date(now + days * DAY) }, { transaction: t });
      if (board) await db.GuildRecord.create({ guildId, kind:'boardReward', key:String(board.id), value:{ id:b.id } }, { transaction:t });
      if ((await ledger().take(guildId, authorId, 'balance', reward, 'bounty_hold', { note: `#${b.id} ${title}`.slice(0, 120) }, t)) === null) throw new Short();
      await db.EconomyHold.create({ guildId, fromId: authorId, toId: holdKey(b.id), currency: 'coins', amount: reward, releaseAt: b.dueAt, status: 'bounty' }, { transaction: t });
      return b;
    });
  } catch (err) {
    if (err instanceof Short) fail('Не хватает монет: награда удерживается сразу и вернётся, если задачу никто не выполнит.');
    throw err;
  }
}

async function create(interaction, opts) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const channel = interaction.channel;
  if (!channel?.send || channel.isThread?.()) return say('Задачу публикуют в обычном текстовом канале: под ней откроется ветка для сдачи работы.');
  const perms = channel.permissionsFor?.(interaction.user);
  if (perms && !perms.has(['ViewChannel', 'SendMessages'])) return say('В этом канале вы не можете писать — опубликуйте задачу там, где можно.');
  const settings = await settingsOf(interaction.guild.id);
  let b;
  try {
    const fields = await validate(interaction.guild.id, settings, interaction.user.id, opts);
    b = await open({ guildId: interaction.guild.id, channelId: channel.id, authorId: interaction.user.id, ...fields });
  } catch (err) { if (err instanceof BountyError) return say(err.message); throw err; }
  const msg = await channel.send(card(b, settings)).catch((err) => { logger.warn(`Bounty card in ${b.guildId}: ${err.message}`); return null; });
  if (!msg) {
    await finish(b.id, 'author', 'cancelled', 'Карточку не удалось отправить.');
    return say('Не удалось отправить карточку: проверьте права бота в этом канале. Награда вернулась.');
  }
  b.messageId = msg.id; await b.save();
  return say(`Задача №${b.id} опубликована, ${fmt(b.reward)} ${coinName(settings)} удержаны до её закрытия.`, true);
}

// ---------------------------------------------------------------- the end of a task
/**
 * Pays the reward to the worker (to: 'worker') or gives it back to the author (to: 'author'), exactly once. Under the task's
 * lock from the callers. Returns the row with its new status, or null when it was already closed.
 */
const rewardTaxRate = (settings) => econ().isOn(settings, 'treasury') ? Number(econ().params(settings, 'treasury').dealTax) || 0 : 0;

async function finish(id, to, status, outcome, now = Date.now()) {
  const b = await db.Bounty.findByPk(Number(id));
  if (!b || !LIVE.includes(b.status)) return null;
  const settings = await settingsOf(b.guildId);
  const rate = rewardTaxRate(settings);
  let paid = 0;
  let taxTotal = 0;
  await db.inTransaction(async (t) => {
    const [changed] = await db.Bounty.update({ status, outcome: outcome ? String(outcome).slice(0, 200) : null, endedAt: new Date(now) }, { where: { id: b.id, status: { [Op.in]: LIVE } }, transaction: t });
    if (!changed) return;
    const holds = await db.EconomyHold.findAll({ where: { toId: holdKey(b.id), status: 'bounty' }, transaction: t });
    for (const h of holds) {
      const [ok] = await db.EconomyHold.update({ status: to === 'worker' ? 'paid' : 'returned' }, { where: { id: h.id, status: 'bounty' }, transaction: t });
      if (!ok) continue;
      if (to === 'worker') {
        const tax = ledger().percent(h.amount, rate);
        const net = h.amount - tax;
        paid += net;
        taxTotal += tax;
        if (net > 0) await ledger().give(b.guildId, b.workerId, 'balance', net, 'bounty_in', { otherId: b.authorId, note: `#${b.id}${tax ? ` tax:${tax}` : ''}` }, t);
        if (tax > 0) await ledger().treasuryAdd(b.guildId, tax, t);
      } else await ledger().give(b.guildId, b.authorId, 'balance', h.amount, 'bounty_refund', { note: `#${b.id}` }, t);
    }
    if (to === 'worker') {
      const summary = `Награда ${fmt(paid + taxTotal)}, налог ${rate}%: ${fmt(taxTotal)}. Исполнителю начислено ${fmt(paid)} ${coinName(settings)}.`;
      await b.update({ outcome: [summary, outcome].filter(Boolean).join(' ').slice(0, 200) }, { transaction: t });
      // the accepted work counts in the usefulness rating (with its fading) and the passport's skills
      await db.Kudos.findOrCreate({ where: { messageId: holdKey(b.id), fromId: b.authorId }, defaults: { guildId: b.guildId, toId: b.workerId, channelId: null, category: 'task', createdAt: new Date(now) }, transaction: t });
    }
  });
  await b.reload();
  if (b.status === 'done') require('../utils/domainEvents').emit('bounty.done', { guildId: b.guildId, userId: b.workerId, bountyId: b.id, title: b.title, reward: b.reward, authorId: b.authorId });
  return Object.assign(b, { paid });
}

/** From the panel: the task is cancelled and the reward goes back to its author. */
async function cancelByAdmin(client, guildId, id) {
  return withLock(`bounty:${id}`, async () => {
    const b = await db.Bounty.findOne({ where: { guildId, id: Number(id) } });
    if (!b || !LIVE.includes(b.status)) return false;
    const done = await finish(b.id, 'author', 'cancelled', 'Отменена администратором в панели: награда вернулась автору.');
    if (done) await refresh(client, done);
    return Boolean(done);
  });
}

// ---------------------------------------------------------------- buttons
const isBountyComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);

async function handleComponent(interaction) {
  const [, act, id] = interaction.customId.split(':');
  const say = (text) => interaction.reply({ embeds: [embeds.error(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const me = interaction.user.id;
  const client = interaction.client;
  try {
    return await withLock(`bounty:${id}`, async () => {
      const b = await db.Bounty.findOne({ where: { id: Number(id), guildId: interaction.guildId } });
      if (!b) fail('Этой задачи уже нет.');
      const settings = await settingsOf(b.guildId);
      const isAuthor = me === b.authorId; const isWorker = me === b.workerId;
      const show = async (row) => interaction.update(card(row, settings));
      const set = async (fields, from) => {
        const [n] = await db.Bounty.update(fields, { where: { id: b.id, status: from } });
        if (!n) fail('Задача уже в другом состоянии — обновите карточку.');
        Object.assign(b, fields);
      };
      switch (act) {
        case 'take': {
          if (b.status !== 'open') fail('Задачу уже взяли.');
          if (isAuthor) fail('Свою задачу брать нельзя.');
          if (interaction.user.bot) fail('Боты задачи не берут.');
          if (new Date(b.dueAt).getTime() <= Date.now()) fail('Срок задачи уже вышел.');
          await set({ status: 'taken', workerId: me, takenAt: new Date() }, 'open');
          await show(b);
          // the place to hand the result in: a thread under the card (made once, reused by the next worker)
          if (!b.threadId && interaction.message?.startThread) {
            const th = await interaction.message.startThread({ name: `Задача №${b.id}: ${b.title}`.slice(0, 100), autoArchiveDuration: 10080 }).catch(() => null);
            if (th) { b.threadId = th.id; await db.Bounty.update({ threadId: th.id }, { where: { id: b.id } }); }
          }
          await tellThread(client, b, `<@${me}> взял(а) задачу. Сдайте результат здесь и нажмите «Сдать работу» на карточке. <@${b.authorId}>, вопросы — тоже сюда.`, [me, b.authorId]);
          return null;
        }
        case 'cancel':
          if (!isAuthor) fail('Отменить задачу может только её автор.');
          if (b.status !== 'open') fail('Задачу уже взяли — теперь её можно закрыть только приёмкой или спором.');
          return show(await finish(b.id, 'author', 'cancelled', 'Автор отменил задачу.') || b);
        case 'drop':
          if (!isWorker) fail('Отказаться может только исполнитель.');
          if (b.status !== 'taken') fail('Задача не в работе.');
          await set({ status: 'open', workerId: null, takenAt: null }, 'taken');
          await tellThread(client, b, `<@${me}> отказался(-ась) от задачи — она снова свободна.`, []);
          return show(b);
        case 'release':
          if (!isAuthor) fail('Снять исполнителя может только автор.');
          if (b.status !== 'taken' || new Date(b.dueAt).getTime() > Date.now()) fail('Снять исполнителя можно только после срока задачи.');
          await set({ status: 'open', workerId: null, takenAt: null }, 'taken');
          return show(b); // an open task past its date goes back to the author on the next round of the clock
        case 'submit':
          if (!isWorker) fail('Сдать работу может только исполнитель.');
          if (b.status !== 'taken') fail('Задача не в работе.');
          await set({ status: 'review', submittedAt: new Date() }, 'taken');
          await tellThread(client, b, `<@${b.authorId}>, работа сдана. Примите её на карточке или верните на доработку. Если не ответить за ${REVIEW_DAYS} дн., она будет принята.`, [b.authorId]);
          return show(b);
        case 'accept':
          if (!isAuthor) fail('Принять работу может только автор.');
          if (b.status !== 'review') fail('Работу ещё не сдали.');
          return show(await finish(b.id, 'worker', 'done', 'Автор принял работу.') || b);
        case 'rework':
          if (!isAuthor) fail('Вернуть на доработку может только автор.');
          if (b.status !== 'review') fail('Работу ещё не сдали.');
          await set({ status: 'taken', submittedAt: null }, 'review');
          await tellThread(client, b, `<@${b.workerId}>, автор вернул работу на доработку.`, [b.workerId]);
          return show(b);
        case 'dispute':
          if (!isAuthor && !isWorker) fail('Это задача других участников.');
          if (b.status !== 'review') fail('Спор открывают, когда работа сдана.');
          await set({ status: 'disputed' }, 'review');
          await show(b);
          await tellThread(client, b, `Спор по задаче №${b.id}: нужен модератор. Решение — кнопками на карточке.`, []);
          return null;
        case 'toWorker': case 'toAuthor':
          if (!isModerator(interaction.member)) fail('Спор решает модератор.');
          if (isAuthor || isWorker) fail('Нельзя решать спор в своей задаче.');
          if (b.status !== 'disputed') fail('Спора по этой задаче нет.');
          return show(await finish(b.id, act === 'toWorker' ? 'worker' : 'author', act === 'toWorker' ? 'done' : 'cancelled', `Спор решил модератор <@${me}>: ${act === 'toWorker' ? 'награда исполнителю' : 'награда вернулась автору'}.`) || b);
        default: fail('Неизвестная кнопка.');
      }
      return null;
    });
  } catch (err) {
    if (err instanceof BountyError) return say(err.message);
    throw err;
  }
}

// ---------------------------------------------------------------- lists, the clock, cleanup
async function listText(guildId) {
  const rows = await db.Bounty.findAll({ where: { guildId, status: 'open' }, order: [['reward', 'DESC']], limit: 10 });
  if (!rows.length) return 'Свободных задач сейчас нет. Опубликовать: `/bounty create`.';
  const settings = await settingsOf(guildId);
  return rows.map((b) => `**№${b.id} · ${b.title}** — ${fmt(b.reward)} ${coinName(settings)}, до ${ts(b.dueAt)}${b.messageId ? ` · https://discord.com/channels/${b.guildId}/${b.channelId}/${b.messageId}` : ''}`).join('\n');
}

/** A member's finished tasks (for the passport): { done, earned }. */
async function portfolio(guildId, userId) {
  const rows = await db.Bounty.findAll({ where: { guildId, workerId: userId, status: 'done' }, attributes: ['reward'], raw: true });
  return { done: rows.length, earned: rows.reduce((s, r) => s + Number(r.reward || 0), 0) };
}

/** Open tasks past their date go back to the author; handed-in tasks unanswered for REVIEW_DAYS are accepted. */
async function tick(client, now = Date.now()) {
  const expired = await db.Bounty.findAll({ where: { status: ['open','board'], dueAt: { [Op.lte]: new Date(now) } }, attributes: ['id'], limit: 50 });
  for (const { id } of expired) {
    await withLock(`bounty:${id}`, async () => { const b = await finish(id, 'author', 'expired', 'Никто не выполнил задачу в срок.', now); if (b) await refresh(client, b); })
      .catch((err) => logger.warn(`Bounty ${id} expiry: ${err.message}`));
  }
  const silent = await db.Bounty.findAll({ where: { status: 'review', submittedAt: { [Op.lte]: new Date(now - REVIEW_DAYS * DAY) } }, attributes: ['id'], limit: 50 });
  for (const { id } of silent) {
    await withLock(`bounty:${id}`, async () => { const b = await finish(id, 'worker', 'done', `Автор не ответил за ${REVIEW_DAYS} дн. — работа принята.`, now); if (b) await refresh(client, b); })
      .catch((err) => logger.warn(`Bounty ${id} auto-accept: ${err.message}`));
  }
  return expired.length + silent.length;
}

async function prune(now = Date.now()) {
  return db.Bounty.destroy({ where: { status: { [Op.in]: ['done', 'cancelled', 'expired'] }, endedAt: { [Op.lt]: new Date(now - KEEP_DAYS * DAY) } } });
}

let timer = null;
function start(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  let lastPrune = 0;
  const run = oneAtATime(async () => {
    await tick(client);
    if (Date.now() - lastPrune > 6 * 3600 * 1000) { lastPrune = Date.now(); await prune(); }
  }, (err) => logger.warn(`bounties: ${err.message}`));
  clearInterval(timer);
  timer = setInterval(run, 60_000);
  timer.unref?.();
  registerStopHook('bounties', () => { clearInterval(timer); timer = null; });
}

module.exports = { PREFIX, REVIEW_DAYS, KEEP_DAYS, STATUS, BountyError, card, validate, open, create, finish, cancelByAdmin, isBountyComponent, handleComponent, listText, portfolio, tick, prune, start };
