const path = require('node:path');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { ask, readTopic, MAX_QUESTION } = require('../../modules/mascot');
const { statusOf } = require('../../modules/mascotStatus');
const { t } = require('../../../i18n');
const wave = path.join(__dirname, '../../../web/public/mascot/wave.png');
const PREFIX = 'dusk:';

async function optionsFor(interaction) {
  const lang = String(interaction.locale).startsWith('ru') ? 'ru' : 'en';
  const settings = await require('../../modules/leveling').getOrCreateSettings(interaction.guildId);
  return { lang, commandLang: ['ru', 'en'].includes(settings.commandLang) ? settings.commandLang : lang, settings };
}

function panelLink(interaction, article) {
  if (!article?.page) return null;
  try {
    const base = new URL(process.env.WEB_BASE_URL || 'https://darkbot.space');
    if (!['https:', 'http:'].includes(base.protocol)) return null;
    const url = new URL(`/dashboard/${interaction.guildId}${article.page === 'overview' ? '' : '/' + article.page}`, base);
    if (article.setting) url.hash = 'find=' + encodeURIComponent(article.setting);
    return url.href;
  } catch { return null; }
}

async function replyWith(interaction, result, { lang, settings }) {
  const mayManage = (interaction.memberPermissions || interaction.member?.permissions)?.has(PermissionFlagsBits.ManageGuild);
  const articles = [result.article, ...(result.sections || [])].filter(Boolean).slice(0, 2);
  const embeds = await Promise.all((articles.length ? articles : [null]).map(async (article, index) => {
    const embed = new EmbedBuilder().setColor(0x9a93ff);
    if (index === 0) embed.setAuthor({ name: t('Даск — помощник Dark-Bot', lang), iconURL: 'attachment://wave.png' });
    if (!article) return embed.setDescription(t('Не нашёл точного ответа. Уточните вопрос или выберите тему.', lang));
    embed.setTitle(article.title.slice(0, 256)).setDescription(article.body.slice(0, articles.length > 1 ? 2300 : 3700));
    if (mayManage && article.page) {
      const context = await statusOf(interaction.guildId, settings, article.page, lang).catch(() => null);
      if (context?.detail) embed.addFields({ name: t('На этом сервере', lang), value: context.detail });
    }
    return embed;
  }));
  const components = result.article ? require('../../modules/wiki').productVoteButtons(result.article.slug, 'd', lang) : [];
  const related = result.topics.slice(0, 4).map(({ slug, title }) => new ButtonBuilder()
    .setCustomId(PREFIX + slug).setStyle(ButtonStyle.Secondary).setLabel(title.slice(0, 80)));
  const url = mayManage ? panelLink(interaction, result.article) : null;
  if (url) related.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(t('Открыть настройки модуля', lang)));
  if (related.length) components.push(new ActionRowBuilder().addComponents(related));
  return interaction.editReply({ embeds, files: [wave], attachments: [], allowedMentions: { parse: [] }, components });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('assistant')
    .setDescription('Спросить Даска о командах и настройках Dark-Bot')
    .setDMPermission(false)
    .addStringOption((option) => option
      .setName('question').setDescription('Ваш вопрос о Dark-Bot').setRequired(true).setMaxLength(MAX_QUESTION)),

  async handleTopicButton(interaction) {
    const owner = interaction.message?.interactionMetadata?.user?.id;
    if (!interaction.guildId || (owner && owner !== interaction.user.id)) {
      return interaction.reply({ content: 'Недостаточно прав.', flags: MessageFlags.Ephemeral });
    }
    await interaction.deferUpdate();
    const options = await optionsFor(interaction);
    const result = readTopic(interaction.customId.slice(PREFIX.length), options);
    if (result) return replyWith(interaction, result, options);
    return interaction.followUp({ content: t('Статья не найдена.', options.lang), flags: MessageFlags.Ephemeral });
  },

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const options = await optionsFor(interaction);
    const question = interaction.options.getString('question', true).trim();
    const result = question ? await ask(question, options) : { topics: [] };
    return replyWith(interaction, result, options);
  }
};
