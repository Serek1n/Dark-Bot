const path = require('node:path');
const { EmbedBuilder, MessageFlags, SlashCommandBuilder } = require('discord.js');
const { ask, MAX_QUESTION } = require('../../modules/mascot');
const { t } = require('../../../i18n');
const wave = path.join(__dirname, '../../../web/public/mascot/wave.png');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('assistant')
    .setDescription('Спросить Даска о командах и настройках Dark-Bot')
    .setDMPermission(false)
    .addStringOption((option) => option
      .setName('question').setDescription('Ваш вопрос о Dark-Bot').setRequired(true).setMaxLength(MAX_QUESTION)),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const lang = String(interaction.locale).startsWith('ru') ? 'ru' : 'en';
    const settings = await require('../../modules/leveling').getOrCreateSettings(interaction.guildId);
    const commandLang = ['ru', 'en'].includes(settings.commandLang) ? settings.commandLang : lang;
    const question = interaction.options.getString('question', true).trim();
    const result = question ? await ask(question, {
      lang, commandLang,
      chooseTopic: settings.chatAiEnabled ? require('../../modules/chatAi').chooseGuide : null
    }) : { topics: [] };
    const fallback = lang === 'ru'
      ? 'Не нашёл точного ответа. Уточните команду или название настройки.'
      : 'I could not find an exact answer. Include a command or setting name.';
    const description = result.article?.body || [fallback, ...result.topics.map(({ title }) => '• ' + title)].join('\n');
    const embed = new EmbedBuilder().setColor(0x9a93ff).setAuthor({
      name: t('Даск — помощник Dark-Bot', lang),
      iconURL: 'attachment://wave.png'
    }).setDescription(description.slice(0, 4000));
    if (result.article) embed.setTitle(result.article.title);
    return interaction.editReply({
      embeds: [embed], files: [wave], allowedMentions: { parse: [] },
      ...(result.article ? { components: require('../../modules/wiki').productVoteButtons(result.article.slug, 'd') } : {})
    });
  }
};
