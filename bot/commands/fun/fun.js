const crypto = require('crypto');
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const embeds = require('../../utils/embeds');
const mc = require('../../utils/moduleConfig');

// «Мини-игры» in the panel: each game on or off, a pause between games of one member, a private answer, the server's own
// answers of the ball and bets of the server's coins on /coinflip and /rps (bot/modules/funBets.js)
const lastGame = new Map(); // `${guild}:${game}:${user}` → time
/** The answers of the ball: the server's own lists when it has any, else the standard twenty. */
function answersOf(cfg) {
  const own = [...cfg.answersGood.map((a) => [a, 'good']), ...cfg.answersMaybe.map((a) => [a, 'maybe']), ...cfg.answersBad.map((a) => [a, 'bad'])];
  return own.length ? own : ANSWERS;
}

const ANSWERS = [
  ['Бесспорно.', 'good'], ['Предрешено.', 'good'], ['Никаких сомнений.', 'good'], ['Определённо да.', 'good'], ['Можешь быть уверен в этом.', 'good'],
  ['Мне кажется, да.', 'good'], ['Вероятнее всего.', 'good'], ['Хорошие перспективы.', 'good'], ['Знаки говорят: да.', 'good'], ['Да.', 'good'],
  ['Пока не ясно, попробуй снова.', 'maybe'], ['Спроси позже.', 'maybe'], ['Лучше не рассказывать.', 'maybe'], ['Сейчас нельзя предсказать.', 'maybe'], ['Сконцентрируйся и спроси опять.', 'maybe'],
  ['Даже не думай.', 'bad'], ['Мой ответ — нет.', 'bad'], ['По моим данным — нет.', 'bad'], ['Перспективы не очень хорошие.', 'bad'], ['Весьма сомнительно.', 'bad']
];
const RPS = { rock: ['🪨', 'Камень'], scissors: ['✂️', 'Ножницы'], paper: ['📄', 'Бумага'] };
const BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };
const pick = (arr) => arr[crypto.randomInt(arr.length)];

function rollDice(sides, count) {
  return Array.from({ length: count }, () => crypto.randomInt(sides) + 1);
}

/** Rock-paper-scissors against the bot: 'win' | 'lose' | 'draw' from the player's side. */
function judge(player, bot) {
  if (player === bot) return 'draw';
  return BEATS[player] === bot ? 'win' : 'lose';
}

/** /gamestats: a member's results in the mini-games — games, winrate, duels, the best streak — and the server's top. */
async function statsReply(interaction, pvp) {
  if (!interaction.guildId) return interaction.reply({ embeds: [embeds.error('Статистика — только на сервере.')], flags: MessageFlags.Ephemeral });
  const user = interaction.options.getUser?.('user') || interaction.user;
  const st = await pvp.statsOf(interaction.guildId, user.id);
  const TITLES = { rps: 'Камень, ножницы, бумага', coinflip: 'Монетка', dice: 'Кубики', tictactoe: 'Крестики-нолики', blackjack: 'Блэкджек', duel: 'Дуэли' };
  const e = embeds.baseEmbed().setTitle(`Мини-игры: ${user.globalName || user.username}`);
  if (!st.played) e.setDescription('Пока ни одной игры. Начните: /rps, /coinflip, /tictactoe, /blackjack');
  else {
    e.setDescription(`Игр: **${st.played}** · побед: **${st.wins}** · поражений: **${st.losses}** · ничьих: **${st.draws}**\nВинрейт: **${st.winrate ?? 0}%** · лучшая серия: **${st.bestStreak}**\nДуэли: **${st.pvpWins}** побед, **${st.pvpLosses}** поражений · монеты: **${st.netCoins > 0 ? '+' : ''}${st.netCoins}**`);
    const lines = st.byGame.filter((r) => r.played).map((r) => `**${TITLES[r.game] || r.game}** — ${r.played} игр, ${r.wins} побед${r.pvpWins || r.pvpLosses ? ` (дуэли ${r.pvpWins}–${r.pvpLosses})` : ''}`);
    if (lines.length) e.addFields({ name: 'По играм', value: lines.join('\n').slice(0, 1024) });
  }
  const top = await pvp.leaderboard(interaction.guildId, 5);
  if (top.length) e.addFields({ name: 'Лучшие на сервере', value: top.map((r, i) => `\`${i + 1}.\` <@${r.userId}> — ${r.pvpWins} побед в дуэлях, ${r.wins} всего · ${r.winrate}%`).join('\n').slice(0, 1024) });
  return interaction.reply({ embeds: [e], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

module.exports = {
  ANSWERS, judge, rollDice, answersOf, lastGame,
  variants: [
    {
      sub: 'dice',
      data: new SlashCommandBuilder().setName('dice').setDescription('Бросить кубик')
        .addIntegerOption((o) => o.setName('sides').setDescription('Граней у кубика (по умолчанию 6)').setMinValue(2).setMaxValue(1000))
        .addIntegerOption((o) => o.setName('count').setDescription('Сколько кубиков (по умолчанию 1)').setMinValue(1).setMaxValue(10))
        .addUserOption((o) => o.setName('opponent').setDescription('Соперник для дуэли (без него — игра с ботом)'))
        .addIntegerOption((o) => o.setName('bet').setDescription('Ставка в дуэли монетами сервера, если ставки включены').setMinValue(1))
    },
    { sub: 'coinflip', data: new SlashCommandBuilder().setName('coinflip').setDescription('Подбросить монетку')
      .addStringOption((o) => o.setName('side').setDescription('На что ставите (для ставки)').addChoices({ name: 'Орёл', value: 'heads' }, { name: 'Решка', value: 'tails' }))
      .addIntegerOption((o) => o.setName('bet').setDescription('Ставка монетами сервера, если ставки включены').setMinValue(1))
      .addUserOption((o) => o.setName('opponent').setDescription('Соперник для дуэли (без него — игра с ботом)')) },
    {
      sub: '8ball',
      data: new SlashCommandBuilder().setName('8ball').setDescription('Шар предсказаний: задайте вопрос, на который можно ответить «да» или «нет»')
        .addStringOption((o) => o.setName('question').setDescription('Ваш вопрос').setRequired(true).setMaxLength(250))
    },
    {
      sub: 'rps',
      data: new SlashCommandBuilder().setName('rps').setDescription('Камень, ножницы, бумага: против бота или дуэль с участником')
        .addUserOption((o) => o.setName('opponent').setDescription('Соперник для дуэли (без него — игра с ботом)'))
        .addStringOption((o) => o.setName('choice').setDescription('Ваш ход против бота (в дуэли ходы делаются кнопками)').addChoices(
          { name: 'Камень', value: 'rock' }, { name: 'Ножницы', value: 'scissors' }, { name: 'Бумага', value: 'paper' }))
        .addIntegerOption((o) => o.setName('bet').setDescription('Ставка монетами сервера, если ставки включены').setMinValue(1))
    },
    {
      sub: 'tictactoe',
      data: new SlashCommandBuilder().setName('tictactoe').setDescription('Крестики-нолики: против бота или дуэль с участником')
        .addUserOption((o) => o.setName('opponent').setDescription('Соперник (без него — игра с ботом)'))
        .addIntegerOption((o) => o.setName('bet').setDescription('Ставка в дуэли монетами сервера, если ставки включены').setMinValue(1))
    },
    {
      sub: 'blackjack',
      data: new SlashCommandBuilder().setName('blackjack').setDescription('Блэкджек (21 очко) против дилера')
        .addIntegerOption((o) => o.setName('bet').setDescription('Ставка монетами сервера, если ставки включены').setMinValue(1))
    },
    {
      sub: 'stats',
      data: new SlashCommandBuilder().setName('gamestats').setDescription('Статистика мини-игр: победы, винрейт, дуэли')
        .addUserOption((o) => o.setName('user').setDescription('Чья статистика (по умолчанию — ваша)'))
    }
  ],
  data: new SlashCommandBuilder().setName('fun').setDescription('Мини-игры')
    .addSubcommand((s) => s.setName('dice').setDescription('Бросить кубик'))
    .addSubcommand((s) => s.setName('coinflip').setDescription('Подбросить монетку'))
    .addSubcommand((s) => s.setName('8ball').setDescription('Шар предсказаний'))
    .addSubcommand((s) => s.setName('rps').setDescription('Камень, ножницы, бумага'))
    .addSubcommand((s) => s.setName('tictactoe').setDescription('Крестики-нолики'))
    .addSubcommand((s) => s.setName('blackjack').setDescription('Блэкджек'))
    .addSubcommand((s) => s.setName('stats').setDescription('Статистика мини-игр')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const name = interaction.member?.displayName || interaction.user.username;
    const { getOrCreateSettings } = require('../../modules/leveling');
    const settings = interaction.guildId ? await getOrCreateSettings(interaction.guildId) : null;
    const cfg = mc.read(settings, 'fun');
    const quiet = (embed) => interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    if (cfg[sub] === false) return quiet(embeds.info('Эта игра на сервере выключена.'));
    const pvp = require('../../modules/funPvp');
    if (sub === 'stats') return statsReply(interaction, pvp);
    if (cfg.cooldownSec && interaction.guildId) {
      const k = `${interaction.guildId}:${sub}:${interaction.user.id}`; const left = Math.ceil(((lastGame.get(k) || 0) + cfg.cooldownSec * 1000 - Date.now()) / 1000);
      if (left > 0) return quiet(embeds.info(`Подождите ${left} сек. перед следующей игрой.`));
      lastGame.set(k, Date.now()); if (lastGame.size > 20000) lastGame.delete(lastGame.keys().next().value);
    }
    const appearance = require('../../modules/appearance');
    // a duel: the invitation, the held bets, the moves — bot/modules/funPvp.js
    const opponent = ['rps', 'coinflip', 'dice', 'tictactoe'].includes(sub) ? interaction.options.getUser?.('opponent') : null;
    if (opponent) {
      if (!interaction.guildId) return quiet(embeds.error('Дуэли — только на сервере.'));
      const look = await appearance.forGuild(interaction.guildId);
      return pvp.challenge({ interaction, game: sub, opponent, bet: interaction.options.getInteger?.('bet') || 0, opts: { sides: interaction.options.getInteger?.('sides') || 6, count: interaction.options.getInteger?.('count') || 1 }, cfg, settings, look });
    }
    if (sub === 'tictactoe') {
      if (interaction.options.getInteger?.('bet')) return quiet(embeds.error('Ставка в крестиках-ноликах — только в дуэли с участником.'));
      return pvp.startTicTacToeAI({ interaction, cfg, settings, look: interaction.guildId ? await appearance.forGuild(interaction.guildId) : null });
    }
    // a bet: checked before the game is played (the money moves after, with the result)
    const bet = ['coinflip', 'rps', 'blackjack'].includes(sub) ? interaction.options.getInteger?.('bet') : null;
    if (sub === 'dice' && interaction.options.getInteger?.('bet')) return quiet(embeds.error('Ставка на кубики — только в дуэли: укажите соперника.'));
    const bets = require('../../modules/funBets');
    if (bet) {
      const { isEnabled } = require('../../utils/features');
      const why = await bets.refusal(interaction.guildId, interaction.user.id, cfg, bet, isEnabled(settings, 'economy'));
      if (why) return quiet(embeds.error(why));
      if (sub === 'coinflip' && !interaction.options.getString('side')) return quiet(embeds.error('Для ставки выберите сторону: орёл или решка.'));
    }
    if (sub === 'blackjack') return pvp.startBlackjack({ interaction, cfg, settings, bet: bet || 0, look: interaction.guildId ? await appearance.forGuild(interaction.guildId) : null });
    const cur = settings?.currencyName || 'монет';
    const settleLine = async (result) => {
      if (!bet) return { text: '', net: 0 };
      const r = await bets.settle(interaction.guildId, interaction.user.id, cfg, bet, result, sub);
      if (!r.ok) return { text: `\n\n💸 Ставка не сыграла: не хватает ${cur} (нужно ${bet}).`, net: 0 };
      const net = r.paid - bet;
      if (result === 'lose') return { text: `\n\n💸 Ставка ${bet} ${cur} проиграна. Баланс: ${r.balance}.`, net };
      if (result === 'draw') return { text: `\n\n↩️ Ставка ${bet} ${cur} вернулась.`, net };
      return { text: `\n\n💰 Выигрыш: +${net} ${cur}${r.tax ? ` (налог в казну ${r.tax})` : ''}. Баланс: ${r.balance}.`, net };
    };
    // «Оформление» (bot/modules/appearance.js): a picture of the result, the text, or both; in a frame or plain
    const look = interaction.guildId ? await appearance.forGuild(interaction.guildId) : appearance.read(null);
    const shape = look.targets.fun;
    const flags = cfg.ephemeral ? MessageFlags.Ephemeral : undefined;
    const send = async (embed, plain, game) => {
      // an animated look (a GIF background or decoration): the card takes a moment to draw and a few MB to upload —
      // more than the 3 s Discord waits, so answer «thinking» first and send the card after
      const motion = require('../../modules/cardMotion');
      const animated = shape.card && [look.card?.bgImageUrl, look.card?.decorUrl].some((u) => require('../../modules/designMedia').isAnimated(u));
      let respond = (p) => interaction.reply({ ...p, flags });
      if (animated && !interaction.deferred && !interaction.replied) { await interaction.deferReply({ flags }); respond = (p) => interaction.editReply(p); }
      let png = null;
      if (shape.card) png = await require('../../modules/lookCards').renderGameCard({ ...game, player: name, colors: appearance.palette(look, { watermark: interaction.guild?.name }) }).catch(() => null);
      const file = png ? motion.fileName(png, 'game') : null; // .gif when animated
      const files = png ? [{ attachment: png, name: file }] : [];
      if (png && !shape.text) return respond({ files, allowedMentions: { parse: [] } });
      if (shape.frame) return respond({ embeds: [png ? embed.setImage(`attachment://${file}`) : embed], files, allowedMentions: { parse: [] } });
      return respond({ content: plain, files, allowedMentions: { parse: [] } });
    };
    const accent = appearance.embedColor(look);

    if (sub === 'dice') {
      const sides = interaction.options.getInteger('sides') || 6;
      const count = interaction.options.getInteger('count') || 1;
      const rolls = rollDice(sides, count);
      await pvp.record(interaction.guildId, interaction.user.id, 'dice', null);
      const text = count === 1 ? `🎲 **${rolls[0]}** из ${sides}` : `🎲 ${rolls.join(' + ')} = **${rolls.reduce((a, b) => a + b, 0)}**`;
      const line = `${name} бросает ${count > 1 ? `${count} кубика(ов)` : 'кубик'} (d${sides}):\n${text}`;
      return send(embeds.baseEmbed(accent).setDescription(line), line, { game: 'dice', rolls, sides });
    }
    if (sub === 'coinflip') {
      const heads = crypto.randomInt(2) === 0;
      const side = interaction.options.getString?.('side');
      const result = side ? ((side === 'heads') === heads ? 'win' : 'lose') : null;
      const { text, net } = await settleLine(result);
      const line = `🪙 ${name} подбрасывает монетку: **${heads ? 'Орёл' : 'Решка'}**` + text;
      await pvp.record(interaction.guildId, interaction.user.id, 'coinflip', result, { net });
      return send(embeds.baseEmbed(accent).setDescription(line), line, { game: 'coinflip', heads });
    }
    if (sub === '8ball') {
      const question = interaction.options.getString('question', true);
      const [answer, mood] = pick(answersOf(cfg));
      const color = mood === 'good' ? embeds.COLORS.success : mood === 'bad' ? embeds.COLORS.danger : embeds.COLORS.warning;
      return send(embeds.baseEmbed(color).setTitle('Шар предсказаний').addFields({ name: 'Вопрос', value: question.slice(0, 250) }, { name: 'Ответ', value: answer }),
        `🎱 **${question.slice(0, 250)}**\n${answer}`, { game: '8ball', question: question.slice(0, 250), answer, mood });
    }
    // rps against the bot: without a move — the three buttons (bot/modules/funPvp.js)
    const player = interaction.options.getString('choice');
    if (!player) return pvp.startRpsSolo({ interaction, cfg, settings, bet: bet || 0, look: interaction.guildId ? await appearance.forGuild(interaction.guildId) : null });
    const bot = pick(Object.keys(RPS));
    const result = judge(player, bot);
    const verdict = { win: 'Вы победили! 🎉', lose: 'Бот победил.', draw: 'Ничья.' }[result];
    const color = result === 'win' ? embeds.COLORS.success : result === 'lose' ? embeds.COLORS.danger : embeds.COLORS.warning;
    const { text, net } = await settleLine(result);
    const body = `Вы: ${RPS[player].join(' ')}\nБот: ${RPS[bot].join(' ')}\n\n**${verdict}**${text}`;
    await pvp.record(interaction.guildId, interaction.user.id, 'rps', result, { net });
    return send(embeds.baseEmbed(color).setTitle('Камень, ножницы, бумага').setDescription(body), body, { game: 'rps', you: player, bot, result });
  }
};
