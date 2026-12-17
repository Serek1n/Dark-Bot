// «Отметить пользу» in a message's menu: thanks to the author for a useful message (bot/modules/kudos.js).
const { ContextMenuCommandBuilder, ApplicationCommandType } = require('discord.js');

module.exports = {
  data: new ContextMenuCommandBuilder().setName('Mark helpful').setType(ApplicationCommandType.Message).setDMPermission(false),
  async execute(interaction) {
    return require('../../modules/kudos').open(interaction);
  }
};
