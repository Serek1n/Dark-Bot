// /setup — the setup wizard: a community profile → modules, theme, automod, the ladder of punishments and the channels.
// First a preview of what will change (only for the one who asked), then «Применить» does it.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } = require('discord.js');
const embeds = require('../../utils/embeds');
const wizard = require('../../modules/setupWizard');
const { forText: mark } = require('../../modules/appEmojis');

const GROUP = { modules: 'Модули', look: 'Оформление', automod: 'Автомодерация', moderation: 'Наказания', channels: 'Каналы' };

/** The preview: what changes (•) and what is already so (✓), with «Применить». */
function previewPayload(guild, settings, profile, createChannels) {
  const p = wizard.PROFILES[profile];
  const items = wizard.plan(guild, settings, profile, { createChannels });
  const changes = items.filter((i) => i.change).length;
  const e = embeds.baseEmbed().setTitle(`Мастер настройки: ${p.title}`).setDescription(`${p.desc}.\n\nУже настроенное останется как есть: мастер только включает и добавляет.`);
  for (const [g, title] of Object.entries(GROUP)) {
    const list = items.filter((i) => i.group === g);
    if (list.length) e.addFields({ name: title, value: list.map((i) => `${i.change ? '•' : '✓'} ${i.text}`).join('\n').slice(0, 1024) });
  }
  // the roles with moderation rights the bot cannot reach (step S6): the protection still works, but only by a lockdown
  const out = require('../../modules/health').unreachableStaff(guild);
  if (out?.length) {
    const names = out.slice(0, 8).map((r) => `«${r.name}»`).join(', ') + (out.length > 8 ? ` и ещё ${out.length - 8}` : '');
    e.addFields({ name: `${mark('⚠️')} Роль бота`, value: `Бот не достаёт до ролей с правами модерации: ${names}. Он не сможет наказать их участников; если такой участник начнёт ломать сервер, бот включит тревожный режим. Чтобы это исправить, поднимите роль бота выше в настройках сервера.`.slice(0, 1024) });
  }
  e.setFooter({ text: changes ? `Изменений: ${changes}` : 'Всё уже настроено так' });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`setup:apply:${profile}:${createChannels ? 1 : 0}`).setStyle(ButtonStyle.Success).setLabel(`Применить (${changes})`).setDisabled(!changes),
    new ButtonBuilder().setCustomId('setup:cancel').setStyle(ButtonStyle.Secondary).setLabel('Отмена')
  );
  return { embeds: [e], components: [row] };
}

/** The result of «Применить». */
function resultPayload(profile, r) {
  const p = wizard.PROFILES[profile];
  const e = embeds.baseEmbed(r.failed.length ? embeds.COLORS.warning : embeds.COLORS.success).setTitle(`Готово: ${p.title}`)
    .setDescription(r.done.length ? r.done.map((t) => `${mark('✅')} ${t}`).join('\n').slice(0, 3500) : 'Ничего не изменилось.');
  if (r.failed.length) e.addFields({ name: 'Не получилось', value: r.failed.map((f) => `${mark('❌')} ${f.text} — ${f.error}`).join('\n').slice(0, 1024) });
  e.addFields({ name: 'Дальше', value: 'Проверьте права бота: `/diagnostics`. Тонкая настройка — в панели. Любое изменение можно откатить в панели: «Журнал изменений».' });
  return { embeds: [e], components: [] };
}

const isSetupButton = (i) => i.isButton?.() && String(i.customId).startsWith('setup:');

async function handleSetupButton(interaction) {
  const [, action, profile, ch] = String(interaction.customId).split(':');
  if (action === 'cancel') return interaction.update({ embeds: [embeds.info('Мастер настройки закрыт. Запустить снова: `/setup`.')], components: [] });
  if (!new PermissionsBitField(interaction.memberPermissions || 0n).has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ embeds: [embeds.error('Применить мастер может только участник с правом «Управлять сервером».')], flags: MessageFlags.Ephemeral });
  }
  if (!wizard.PROFILES[profile]) return interaction.update({ embeds: [embeds.error('Неизвестный профиль.')], components: [] });
  await interaction.deferUpdate();
  const settings = await require('../../modules/leveling').getOrCreateSettings(interaction.guild.id);
  const r = await wizard.apply(interaction.guild, settings, profile, { createChannels: ch === '1', by: interaction.user.id });
  return interaction.editReply(resultPayload(profile, r));
}

module.exports = {
  previewPayload, resultPayload, isSetupButton, handleSetupButton,
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Мастер настройки: профиль сообщества — модули, тема, автомод и каналы за минуту')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((o) => o.setName('profile').setDescription('Какое у вас сообщество').setRequired(true)
      .addChoices(...Object.entries(wizard.PROFILES).map(([value, p]) => ({ name: p.title, value }))))
    .addBooleanOption((o) => o.setName('channels').setDescription('Создать недостающие каналы (по умолчанию — да)')),

  async execute(interaction) {
    const profile = interaction.options.getString('profile');
    const createChannels = interaction.options.getBoolean('channels') !== false;
    const settings = await require('../../modules/leveling').getOrCreateSettings(interaction.guild.id);
    return interaction.reply({ ...previewPayload(interaction.guild, settings, profile, createChannels), flags: MessageFlags.Ephemeral });
  }
};
