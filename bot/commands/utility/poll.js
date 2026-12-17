const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const { parseDuration } = require('../../utils/duration');
const { Poll } = require('../../../db');
const mc = require('../../utils/moduleConfig');

const NUMBERS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

/** "Пицца | Суши ; Бургер" -> ['Пицца', 'Суши', 'Бургер'] (2-10 options). */
function parseOptions(text) {
  return String(text || '').split(/[|;\n]/).map((x) => x.trim()).filter(Boolean);
}

/** May this member start a poll here? The roles of the panel («Голосования»), or the right to manage the server. */
function mayCreate(member, cfg) {
  if (!cfg.creatorRoles.length) return true;
  if (member?.permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  return cfg.creatorRoles.some((r) => member?.roles?.cache?.has?.(r));
}

module.exports = {
  parseOptions, mayCreate,
  data: new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Создать голосование: участники отвечают эмодзи или кнопками под сообщением')
    .addStringOption((o) => o.setName('question').setDescription('Вопрос').setRequired(true).setMaxLength(250))
    .addStringOption((o) => o.setName('options').setDescription('Варианты через « | » (от 2 до 10). Без вариантов будет «да / нет»').setMaxLength(1500))
    .addStringOption((o) => o.setName('duration').setDescription('Через сколько закончить и показать итоги: 30m, 2h, 1d. Без срока — как задано на сервере'))
    .addBooleanOption((o) => o.setName('single').setDescription('Только один ответ у каждого участника'))
    .addBooleanOption((o) => o.setName('anonymous').setDescription('Анонимно: голоса кнопками, никто не видит, кто как ответил (нужен срок)'))
    .addStringOption((o) => o.setName('mode').setDescription('Как считать: обычное, рейтинговое или квадратичное (голоса за кредиты)')
      .addChoices({ name: 'Обычное', value: 'plain' }, { name: 'Рейтинговое: выбывает последний, пока у кого-то нет больше половины', value: 'ranked' },
        { name: 'Квадратичное: k голосов за вариант стоят k² кредитов', value: 'quadratic' }))
    .addIntegerOption((o) => o.setName('credits').setDescription('Кредитов у каждого в квадратичном голосовании (по умолчанию 16)').setMinValue(4).setMaxValue(100))
    .addRoleOption((o) => o.setName('voters').setDescription('Голосуют только участники с этой ролью'))
    .addIntegerOption((o) => o.setName('min_days').setDescription('Голосуют только те, кто на сервере не меньше стольких дней').setMinValue(1).setMaxValue(3650))
    .addBooleanOption((o) => o.setName('weighted').setDescription('Голос весит по ролям — веса задаются в панели, «Голосования»'))
    .addBooleanOption((o) => o.setName('delegation').setDescription('Можно передать свой голос другому участнику на это голосование')),

  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ embeds: [embeds.error('Голосования работают только на сервере.')], flags: MessageFlags.Ephemeral });
    const deny = (text) => interaction.reply({ embeds: [embeds.error(text)], flags: MessageFlags.Ephemeral });
    const { getOrCreateSettings } = require('../../modules/leveling');
    const cfg = mc.read(await getOrCreateSettings(interaction.guildId || interaction.guild.id), 'polls');
    if (!mayCreate(interaction.member, cfg)) return deny('Создавать голосования на этом сервере могут только участники с особыми ролями.');
    // The poll is posted by the bot into this channel: only where the person may write himself.
    const perms = interaction.channel?.permissionsFor?.(interaction.user);
    if (perms && !perms.has(['ViewChannel', 'SendMessages'])) return deny('В этом канале вы не можете писать — создайте голосование там, где можно.');
    const question = interaction.options.getString('question', true).trim();
    const options = parseOptions(interaction.options.getString('options'));
    const most = Math.min(cfg.maxOptions, NUMBERS.length);
    if (options.length === 1 || options.length > most) return deny(`Укажите от 2 до ${most} вариантов через « | », например: Пицца | Суши | Бургер. Или не указывайте их вовсе.`);
    if (options.some((x) => x.length > 200)) return deny('Каждый вариант должен быть короче 200 символов.');

    const maxMs = cfg.maxDays * 24 * 3600 * 1000;
    const durationText = interaction.options.getString('duration');
    let durationMs = durationText ? parseDuration(durationText) : (cfg.defaultMinutes ? cfg.defaultMinutes * 60_000 : null);
    if (durationText && (!durationMs || durationMs < 10_000 || durationMs > maxMs)) return deny(`Срок голосования — от 10 секунд до ${cfg.maxDays} дн., например: 30m, 2h или 1d.`);
    if (durationMs && durationMs > maxMs) durationMs = maxMs;
    const single = interaction.options.getBoolean('single') ?? !cfg.multi;
    // the counting rules (bot/modules/polls.js): any of them makes the poll a button poll the bot counts itself
    const rules = {
      mode: ['ranked', 'quadratic'].includes(interaction.options.getString('mode')) ? interaction.options.getString('mode') : 'plain', roleId: interaction.options.getRole?.('voters')?.id || null,
      minDays: interaction.options.getInteger?.('min_days') || 0, weighted: Boolean(interaction.options.getBoolean('weighted')), delegation: Boolean(interaction.options.getBoolean('delegation'))
    };
    const polls = require('../../modules/polls');
    const advanced = polls.isAdvanced(rules);
    if (rules.roleId === interaction.guildId) rules.roleId = null; // @everyone: everybody votes anyway
    if (rules.delegation && !cfg.delegation) return deny('Передача голосов на этом сервере выключена (панель → «Голосования»).');
    if (rules.weighted && !cfg.roleWeights.some((r) => r.roleId)) return deny('Веса ролей ещё не заданы: панель → «Голосования» → «Вес голоса по ролям».');
    if (rules.mode === 'ranked' && options.length < 3) return deny('Рейтинговому голосованию нужно хотя бы 3 варианта.');
    if (rules.mode === 'quadratic') rules.credits = interaction.options.getInteger?.('credits') || polls.QV_CREDITS;
    else if (interaction.options.getInteger?.('credits')) return deny('Кредиты бывают только у квадратичного голосования (режим «Квадратичное»).');
    if (advanced && !durationMs) return deny('У такого голосования должен быть срок: укажите его, например 1d.');
    const anonymous = Boolean(interaction.options.getBoolean('anonymous')) || advanced;
    if (anonymous && !advanced && !cfg.anonymous) return deny('Анонимные голосования на этом сервере выключены.');
    if (anonymous && !durationMs) return deny('У анонимного голосования должен быть срок: укажите его, например 1d.');

    const reactions = options.length ? NUMBERS.slice(0, options.length) : ['👍', '👎'];
    const labels = options.length ? options : ['Да', 'Нет'];
    const body = reactions.map((e, i) => `${e} ${labels[i]}`).join('\n');
    const howParts = [rules.mode === 'ranked' ? 'Нажмите «Расставить варианты» и выберите их по порядку: от лучшего к худшему. Никто не увидит, кто как ответил.'
      : rules.mode === 'quadratic' ? `Нажмите «Распределить голоса»: у вас ${rules.credits} кредитов, k голосов за один вариант стоят k². Отдайте больше голосов тому, что важнее. Никто не увидит, кто как ответил.`
      : anonymous ? 'Голосуйте кнопками ниже — никто не увидит, кто как ответил.' : 'Голосуйте реакциями под сообщением.'];
    if (rules.roleId) howParts.push(`Голосуют участники с ролью <@&${rules.roleId}>.`);
    if (rules.minDays) howParts.push(`Голосуют те, кто на сервере не меньше ${rules.minDays} дн.`);
    if (rules.weighted) howParts.push('Голос весит по ролям.');
    if (rules.delegation) howParts.push('Свой голос можно передать другому участнику.');
    const how = howParts.join(' ');
    const color = cfg.color ? parseInt(cfg.color.slice(1), 16) : undefined;
    const embed = embeds.baseEmbed(color).setTitle(`${question}`)
      .setDescription(`${body}\n\n${how}${single && rules.mode === 'plain' ? ' Один ответ.' : ''}${durationMs ? `\n⏳ Итоги будут <t:${Math.floor((Date.now() + durationMs) / 1000)}:R>` : ''}`)
      .setFooter({ text: cfg.footer || `Голосование от ${interaction.member?.displayName || interaction.user.username}` });
    await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
    const message = await interaction.fetchReply();
    const row = (durationMs || single || anonymous)
      ? await Poll.create({ guildId: interaction.guildId, channelId: message.channelId || interaction.channelId, messageId: message.id, question,
        options: JSON.stringify(reactions.map((emoji, i) => ({ emoji, label: labels[i] }))), endsAt: durationMs ? new Date(Date.now() + durationMs) : require('../../modules/polls').NEVER,
        anonymous, multi: rules.mode === 'ranked' || rules.mode === 'quadratic' ? true : !single, authorId: interaction.user.id, rules: advanced ? JSON.stringify(rules) : null })
      : null;
    if (anonymous) await interaction.editReply({ components: polls.voteButtons(row) }).catch(() => {});
    else for (const emoji of reactions) await message.react(emoji).catch(() => {}); // one by one, so the order is kept
    if (cfg.thread && message.startThread) await message.startThread({ name: `Обсуждение: ${question}`.slice(0, 100) }).catch(() => {});
    if (row && durationMs) require('../../utils/scheduler').poke('polls');
  }
};
