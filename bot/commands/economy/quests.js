// /quests — my tasks of the day and of the week, how far each is, the rewards and when new ones come.
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const embeds = require('../../utils/embeds');
const quests = require('../../modules/quests');

/** The embed of a member's quests (also used by tests). */
function questsEmbed(view, { name, cur }) {
  const line = (q) => {
    const done = Boolean(q.completedAt);
    return `${done ? '✅' : '▫️'} **${quests.titleOf(q)}**\n\`${embeds.progressBar(q.progress, q.target)}\` ${q.progress}/${q.target} · ${quests.rewardText(q, cur)}`;
  };
  const ts = (d) => Math.floor(d.getTime() / 1000);
  const e = embeds.baseEmbed().setTitle(`🎯 Квесты · ${name}`);
  const d = view.daily; const w = view.weekly;
  if (d.length) e.addFields({ name: `За день · ${d.filter((q) => q.completedAt).length}/${d.length} · новые <t:${ts(view.resets.day)}:R>`, value: d.map(line).join('\n').slice(0, 1024) });
  if (w.length) e.addFields({ name: `За неделю · ${w.filter((q) => q.completedAt).length}/${w.length} · новые <t:${ts(view.resets.week)}:R>`, value: w.map(line).join('\n').slice(0, 1024) });
  e.setFooter({ text: 'Награда приходит сама, как только задание выполнено.' });
  return e;
}

module.exports = {
  questsEmbed,
  data: new SlashCommandBuilder()
    .setName('quests')
    .setDescription('Квесты: задания дня и недели с наградами'),

  async execute(interaction) {
    const settings = await require('../../modules/leveling').getOrCreateSettings(interaction.guild.id);
    const view = await quests.listOf(interaction.guild.id, interaction.user.id, { settings });
    if (!view.cfg.enabled || (!view.daily.length && !view.weekly.length)) {
      return interaction.reply({ embeds: [embeds.info('Квесты на этом сервере выключены.')], flags: MessageFlags.Ephemeral });
    }
    const cur = { coins: settings.currencyName || 'монет', crystals: settings.crystalName || 'кристаллов' };
    return interaction.reply({ embeds: [questsEmbed(view, { name: interaction.member?.displayName || interaction.user.username, cur })], flags: MessageFlags.Ephemeral });
  }
};
