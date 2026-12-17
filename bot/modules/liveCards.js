// Реестр «живых» карточек после перезапуска (bot/utils/liveEdit.js, таблица live_cards). Как каждый вид карточки
// приводится в порядок, если бот остановился (или упал), не успев её поправить:
//   · goal — карточка общей цели: перерисовывается с суммой из базы;
//   · giveaway — счётчик розыгрыша: перерисовывается с числом участников из базы (закончившийся не трогается);
//   · player — панель музыки: очередь жила в памяти бота, после перезапуска её кнопки ничего не делают — панель
//     закрывается с пояснением, как включить музыку снова.
// Голосования — встроенные опросы Discord, бот их не правит; им реестр не нужен.
const live = require('../utils/liveEdit');

async function messageOf(client, row) {
  const ch = client.channels?.cache?.get(row.channelId) || (await client.channels?.fetch?.(row.channelId).catch(() => null));
  const msg = ch?.messages ? await ch.messages.fetch(row.messageId).catch(() => null) : null;
  if (!msg) throw Object.assign(new Error('the card is gone'), { code: 10008 });
  return msg;
}

function registerKinds() {
  live.register('goal', async (row, client) => {
    const { EconomyGoal } = require('../../db');
    const goal = await EconomyGoal.findByPk(Number(row.ref));
    if (!goal || !goal.messageId) return false;
    const settings = await require('./leveling').getOrCreateSettings(goal.guildId);
    const msg = await messageOf(client, row);
    await msg.edit(await require('./econ/goals').card(goal, settings));
    return goal.status === 'open'; // an open goal stays in the registry, an ended one is done
  });
  live.register('giveaway', async (row, client) => {
    const { Giveaway, GiveawayEntry } = require('../../db');
    const g = await Giveaway.findByPk(Number(row.ref));
    if (!g || g.ended) return false; // the end has its own card
    const count = await GiveawayEntry.count({ where: { giveawayId: g.id } });
    const settings = g.rewardType ? await require('./leveling').getOrCreateSettings(g.guildId).catch(() => ({})) : {};
    const gw = require('./giveaways');
    const msg = await messageOf(client, row);
    await msg.edit({ embeds: [gw.giveawayEmbed(g, { count, settings })], components: [gw.joinRow(g, count)] });
    return true;
  });
  live.register('lfg', async (row, client) => {
    const { LfgGroup } = require('../../db');
    const lfg = require('./lfg');
    const g = await LfgGroup.findByPk(Number(row.ref));
    if (!g) return false;
    const msg = await messageOf(client, row);
    await msg.edit(lfg.card(g, await lfg.membersOf(g)));
    return ['open', 'checkin'].includes(g.status);
  });
  live.register('queue', async (row, client) => {
    const q = await require('../../db').HelpQueue.findByPk(Number(row.ref));
    if (!q) return false;
    const msg = await messageOf(client, row);
    await msg.edit(await require('./helpQueues').card(q));
    return true;
  });
  live.register('tournament', async (row, client) => {
    const t = await require('../../db').Tournament.findByPk(Number(row.ref));
    if (!t) return false;
    const msg = await messageOf(client, row);
    await msg.edit(await require('./tournaments').card(t));
    return ['registration', 'checkin', 'running'].includes(t.status);
  });
  live.register('meet', async (row, client) => {
    const p = await require('../../db').MeetPoll.findByPk(Number(row.ref));
    if (!p) return false;
    const msg = await messageOf(client, row);
    await msg.edit(await require('./meetPlanner').card(p));
    return p.status === 'open';
  });
  live.register('auction', async (row, client) => {
    const a = await require('../../db').Auction.findByPk(Number(row.ref));
    if (!a) return false;
    const msg = await messageOf(client, row);
    await msg.edit(await require('./auctions').card(a));
    return a.status === 'open';
  });
  live.register('player', async (row, client) => {
    const msg = await messageOf(client, row);
    const { renderEnded } = require('./music/panelView');
    await msg.edit(renderEnded('Бот перезапускался — эта панель больше не работает. Включите музыку снова: /play.'));
    return false;
  });
}

/** At the start: the kinds, then the cards left behind. */
async function startLiveCards(client) {
  registerKinds();
  return live.resume(client);
}

module.exports = { registerKinds, startLiveCards };
