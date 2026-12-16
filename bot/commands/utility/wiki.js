// /wiki: an article of the server's knowledge base (bot/modules/wiki.js); the article is found by typing.
const { SlashCommandBuilder } = require('discord.js');
const wiki = require('../../modules/wiki');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('wiki')
    .setDescription('Статья из базы знаний сервера')
    .setDMPermission(false)
    .addStringOption((o) => o.setName('article').setDescription('Начните вводить название или тему').setRequired(true).setAutocomplete(true).setMaxLength(100))
    .addBooleanOption((o) => o.setName('public').setDescription('Показать статью всем в канале (по умолчанию — только вам)')),

  async autocomplete(interaction) {
    if (!interaction.guild) return interaction.respond([]);
    return interaction.respond(await wiki.search(interaction.guild.id, interaction.options.getFocused()).catch(() => []));
  },

  async execute(interaction) {
    return wiki.show(interaction, interaction.options.getString('article', true), Boolean(interaction.options.getBoolean('public')));
  }
};
