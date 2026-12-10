const { SlashCommandBuilder, AttachmentBuilder, MessageFlags } = require('discord.js');
const { MemberProfile } = require('../../../db');
const { Op } = require('sequelize');
const { getOrCreateProfile, getOrCreateSettings, xpForLevel, totalXpForLevel, MAX_LEVEL } = require('../../modules/leveling');
const { roleBoostFor } = require('../../modules/xpBoosts');
const { renderRankCard } = require('../../modules/rankCard');
const { buildTopPage } = require('../../modules/leaderboardPage');
const embeds = require('../../utils/embeds');
const { pendingSeconds, formatDuration } = require('../../modules/voiceTime');
const logger = require('../../utils/logger');
const { refuseTarget } = require('../../utils/memberGate');
const { fmtNum } = require('../../../shared/time');

const num = (n) => fmtNum(Math.round(Number(n) || 0));

/** How far a member is from a level, and how much chatting or sitting in voice that takes (Polaris' /calculate). */
async function calc(interaction) {
  const target = interaction.options.getUser('user') || interaction.user;
  const refused = await refuseTarget(interaction, target);
  if (refused) return interaction.reply({ embeds: [embeds.error(refused)], flags: MessageFlags.Ephemeral });
  const level = Math.min(MAX_LEVEL, interaction.options.getInteger('level'));
  const settings = await getOrCreateSettings(interaction.guild.id);
  const profile = await getOrCreateProfile(interaction.guild.id, target.id);
  const xp = Number(profile.xp) || 0;
  const goal = totalXpForLevel(level);
  const remaining = Math.max(0, goal - xp);
  const embed = embeds.baseEmbed().setAuthor({ name: target.globalName || target.username, iconURL: target.displayAvatarURL?.() }).setTitle(`До ${level}-го уровня`);
  const lines = [
    `**Сейчас:** ${profile.level} уровень, ${num(xp)} XP`,
    `**Нужно для ${level}-го:** ${num(goal)} XP`,
    `\`${embeds.progressBar(Math.min(xp, goal), goal || 1)}\` ${goal ? Math.min(100, Math.floor((xp / goal) * 100)) : 100}%`
  ];
  if (!remaining) {
    lines.push('', '🎉 Этот уровень уже достигнут!');
    return interaction.reply({ embeds: [embed.setDescription(lines.join('\n'))] });
  }
  lines.push(`**Осталось:** ${num(remaining)} XP`);

  const member = target.id === interaction.user.id ? interaction.member : await interaction.guild.members.fetch(target.id).catch(() => null);
  const boost = roleBoostFor(settings, member).xp;
  if (boost !== 1) lines.push(`**Множитель ролей:** ×${String(boost).replace('.', ',')}`);
  lines.push('');
  if (settings.chatEnabled !== false) {
    const avg = ((Number(settings.xpPerMessageMin) + Number(settings.xpPerMessageMax)) / 2) * boost;
    if (avg > 0) {
      const messages = Math.ceil(remaining / avg);
      const seconds = messages * (Number(settings.xpCooldownSeconds) || 0);
      lines.push(`💬 **Сообщений:** около ${num(messages)}` + (seconds ? ` (не быстрее чем за ${formatDuration(seconds)}: опыт даётся раз в ${num(settings.xpCooldownSeconds)} с)` : ''));
    }
  }
  if (settings.voiceEnabled !== false) {
    const perMinute = (Number(settings.voiceXpPerMinute) || 0) * boost;
    if (perMinute > 0) lines.push(`🎙️ **В голосовом канале:** около ${formatDuration(Math.ceil(remaining / perMinute) * 60)}`);
  }
  if (boost === 0) lines.push('Сейчас опыт не начисляется: у участника роль с множителем ×0.');
  return interaction.reply({ embeds: [embed.setDescription(lines.join('\n'))] });
}

module.exports = {
  calc,
  // Registered as flat commands /profile and /top (the grouped `data` below is kept for tests only).
  variants: [
    {
      sub: 'view',
      data: new SlashCommandBuilder()
        .setName('profile')
        .setDescription('Карточка профиля: уровень, место и баланс')
        .addUserOption((opt) => opt.setName('user').setDescription('Чей профиль показать'))
    },
    {
      sub: 'top',
      data: new SlashCommandBuilder()
        .setName('top')
        .setDescription('Таблица лидеров сервера')
        .addStringOption((opt) =>
          opt
            .setName('rating')
            .setDescription('По какому опыту (по умолчанию — общий)')
            .addChoices({ name: 'Общий', value: 'total' }, { name: 'Голос', value: 'voice' })
        )
    },
    {
      sub: 'calc',
      data: new SlashCommandBuilder()
        .setName('calc')
        .setDescription('Сколько опыта, сообщений и времени нужно до уровня')
        .addIntegerOption((opt) => opt.setName('level').setDescription('Желаемый уровень').setMinValue(1).setMaxValue(1000).setRequired(true))
        .addUserOption((opt) => opt.setName('user').setDescription('Для кого посчитать (по умолчанию — для вас)'))
    }
  ],
  data: new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Уровень, опыт и баланс участника')
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('Показать профиль участника')
        .addUserOption((opt) => opt.setName('user').setDescription('Чей профиль показать'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('top')
        .setDescription('Таблица лидеров сервера')
        .addStringOption((opt) =>
          opt
            .setName('rating')
            .setDescription('По какому опыту (по умолчанию — общий)')
            .addChoices({ name: 'Общий', value: 'total' }, { name: 'Голос', value: 'voice' })
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'view') {
      const target = interaction.options.getUser('user') || interaction.user;
      const refused = await refuseTarget(interaction, target);
      if (refused) return interaction.reply({ embeds: [embeds.error(refused)], flags: MessageFlags.Ephemeral });
      // Sequential, not Promise.all: SQLite locks the whole file for writes, and
      // running two potential first-time inserts concurrently can race into a
      // SQLITE_BUSY error. These are both fast local queries, so there's no real
      // cost to awaiting them one at a time.
      const profile = await getOrCreateProfile(interaction.guild.id, target.id);
      const settings = await getOrCreateSettings(interaction.guild.id);

      const needed = xpForLevel(profile.level);
      let xpIntoLevel = Number(profile.xp);
      for (let l = 0; l < profile.level; l++) xpIntoLevel -= xpForLevel(l);

      await interaction.deferReply(interaction.privateAnswer ? { flags: MessageFlags.Ephemeral } : undefined);

      // «Оформление»: the picture card, the text, or both (bot/modules/appearance.js)
      const appearance = require('../../modules/appearance');
      const look = appearance.read(settings);
      const shape = look.targets.profile;
      const show = shape.metrics || { voice: true, coins: true, crystals: true, rank: true };
      const voiceSeconds = Number(profile.voiceSeconds || 0) + pendingSeconds(interaction.guild.id, target.id);
      // mini-games: the winrate and the duels (bot/modules/funPvp.js → MiniGameStats)
      const games = await require('../../modules/funPvp').statsOf(interaction.guild.id, target.id).catch(() => null);
      // quests of the day and the week: how many are done (bot/modules/quests.js)
      const qv = await require('../../modules/quests').listOf(interaction.guild.id, target.id, { settings }).catch(() => null);
      const questLine = qv && (qv.daily.length || qv.weekly.length)
        ? [qv.daily.length && `день ${qv.daily.filter((q) => q.completedAt).length}/${qv.daily.length}`, qv.weekly.length && `неделя ${qv.weekly.filter((q) => q.completedAt).length}/${qv.weekly.length}`].filter(Boolean).join(' · ')
        : null;
      const textEmbed = () => {
        const e = embeds
          .baseEmbed(appearance.embedColor(look))
          .setAuthor({ name: target.globalName || target.username, iconURL: target.displayAvatarURL() })
          .setDescription(`# ${profile.level}\nУровень\n\n\`${embeds.progressBar(xpIntoLevel, needed)}\`  ${xpIntoLevel}/${needed} XP`);
        // the metrics the server shows («Оформление» → «Профиль, уровни и достижения»)
        const money = [show.coins && `${profile.balance} ${settings.currencyName}`, show.crystals && `${profile.crystals || 0} ${settings.crystalName}`].filter(Boolean).join(' · ');
        if (money) e.addFields({ name: 'Баланс', value: money, inline: true });
        e.addFields(show.voice ? { name: 'XP за чат / голос', value: `${profile.chatXp || 0} / ${profile.voiceXp || 0}`, inline: true } : { name: 'XP за чат', value: `${profile.chatXp || 0}`, inline: true });
        e.addFields({ name: 'Сообщений', value: `${profile.messageCount}`, inline: true });
        if (show.voice) e.addFields({ name: 'В голосовых', value: formatDuration(voiceSeconds), inline: true });
        if (games?.played) e.addFields({ name: 'Мини-игры', value: `${games.played} игр · винрейт ${games.winrate ?? 0}% · дуэли ${games.pvpWins}–${games.pvpLosses}`, inline: true });
        if (questLine) e.addFields({ name: 'Квесты', value: questLine, inline: true });
        return e;
      };
      const components = await achievementsRow(interaction.guild, target.id, settings);
      let png = null;
      if (shape.card) {
        try {
          const rank = (await MemberProfile.count({ where: { guildId: interaction.guild.id, xp: { [Op.gt]: profile.xp } } })) + 1;
          const totalMembers = await MemberProfile.count({ where: { guildId: interaction.guild.id } });
          png = await renderRankCard({
            rank,
            totalMembers,
            username: target.globalName || target.username,
            avatarURL: target.displayAvatarURL({ extension: 'png', size: 256 }),
            level: profile.level,
            xpIntoLevel,
            xpNeeded: needed,
            balance: Number(profile.balance),
            currencyName: settings.currencyName,
            crystals: Number(profile.crystals || 0),
            crystalName: settings.crystalName,
            chatXp: Number(profile.chatXp || 0),
            voiceXp: Number(profile.voiceXp || 0),
            messageCount: Number(profile.messageCount),
            voiceSeconds,
            badge: await require('../../modules/econ/seasons').badgeText(interaction.guild.id, target.id).catch(() => null),
            show,
            colors: appearance.palette(look, { watermark: interaction.guild.name }),
            frame: await require('../../modules/spCosmetics').frameFor(target.id).catch(() => null) // Support Pack, by the database
          });
        } catch (err) {
          // Canvas/network hiccup — the text instead of a dead command.
          logger.error('Failed to render rank card, falling back to embed:', err);
        }
      }
      const fileName = png ? require('../../modules/cardMotion').fileName(png, 'rank') : 'rank.png'; // rank.gif when animated
      if (png && !shape.text) return interaction.editReply({ files: [new AttachmentBuilder(png, { name: fileName })], components });
      const embed = textEmbed();
      if (png) return interaction.editReply({ embeds: [embed.setImage(`attachment://${fileName}`)], files: [new AttachmentBuilder(png, { name: fileName })], components });
      return interaction.editReply({ embeds: [embed.setThumbnail(target.displayAvatarURL())], components });
    }

    if (sub === 'calc') return calc(interaction);

    if (sub === 'top') {
      await interaction.deferReply();
      const payload = await buildTopPage(interaction.client, interaction.guild, 0, interaction.user.id, interaction.options.getString('rating') || 'total');
      if (!payload) return interaction.editReply({ embeds: [embeds.info('Пока никто не заработал опыт.')] });
      return interaction.editReply(payload);
    }
  }
};

// Under the profile card: the member's achievements (opened only for the person who presses)
async function achievementsRow(guild, userId, settings) {
  const ach = require('../../modules/achievements');
  if (!ach.isEnabled(settings)) return [];
  try {
    const [have, list] = await Promise.all([require('../../../db').MemberAchievement.count({ where: { guildId: guild.id, userId } }), ach.catalog(guild.id, settings)]);
    const total = list.filter((a) => a.enabled && !a.hidden).length;
    const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
    return [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ach:of:${userId}`).setEmoji(require('../../modules/appEmojis').forButton('🏆')).setLabel(`Достижения: ${have} из ${total}`).setStyle(ButtonStyle.Secondary))];
  } catch { return []; }
}
