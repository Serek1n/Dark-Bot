// Resolve without executing lazy handlers. Missing files must fail before Discord login.
const lazyFiles = [
  '../../i18n/commandNames',
  '../commands/moderation/reportUser',
  '../commands/utility/diagnostics',
  '../commands/utility/setup',
  '../modules/achievements',
  '../modules/appealDm',
  '../modules/auctions',
  '../modules/bounties',
  '../modules/branding',
  '../modules/communities',
  '../modules/communityAds',
  '../modules/econ/components',
  '../modules/forumBoard',
  '../modules/funPvp',
  '../modules/helpQueues',
  '../modules/imageLearn',
  '../modules/kudos',
  '../modules/lfg',
  '../modules/lockdown',
  '../modules/meetPlanner',
  '../modules/minutes',
  '../modules/music/playlistView',
  '../modules/onboarding',
  '../modules/polls',
  '../modules/reports',
  '../modules/scripts',
  '../modules/tournaments',
  '../modules/userData',
  '../modules/verdicts',
  '../modules/voiceSessions',
  '../modules/wiki',
  '../utils/interactionGuard',
  '../utils/missingPermissions',
];
for (const file of lazyFiles) require.resolve(file);

const { MessageFlags } = require('discord.js');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { isMusicButton, handleMusicButton } = require('../modules/music/panel');
const { isTopButton, handleTopButton } = require('../modules/leaderboardPage');
const { isShopComponent, handleShopComponent } = require('../modules/shop');
const { isGiveawayButton, handleGiveawayButton } = require('../modules/giveaways');
const { isTicketButton, handleTicketButton } = require('../modules/tickets');
const { isVoiceRoomComponent, handleVoiceRoomComponent } = require('../modules/voiceRoom');
const { isWebhookComponent, handleWebhookComponent } = require('../modules/webhookPanel');
const { featureForCommand, isEnabled, disabledText } = require('../utils/features');
const mc = require('../utils/moduleConfig');
const { getOrCreateSettings } = require('../modules/leveling');

// Discord refused for lack of rights: name the missing ones; anything else: the usual short text.
function failureText(interaction, err, fallback) {
  return require('../utils/missingPermissions').explainMissing(err, interaction.guild, interaction.channel) || fallback;
}

const tellFailed = async (interaction) => { // the person sees why nothing happened instead of Discord's bare "interaction failed"
  const payload = { embeds: [embeds.error('Не получилось выполнить действие. Попробуйте ещё раз.')], flags: MessageFlags.Ephemeral };
  if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
  else await interaction.reply(payload).catch(() => {});
};

async function autocomplete(interaction, command) {
  const respond = interaction.respond.bind(interaction);
  let answered = false;
  interaction.respond = async (choices) => {
    if (answered) return;
    answered = true;
    await respond(choices);
  };
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, 2200);
    timer.unref?.();
  });
  try { await Promise.race([Promise.resolve().then(() => command?.autocomplete?.(interaction)), deadline]); }
  catch (err) { logger.warn('Autocomplete error:', err.message); }
  finally {
    clearTimeout(timer);
    await interaction.respond([]).catch(() => {});
  }
}

/** The switchable module a button or form belongs to (bot/utils/features.js), or null. */
function gatedModule(interaction) {
  const m = (name) => require(`../modules/${name}`);
  if (m('lfg').isLfgComponent(interaction) || m('tournaments').isTournamentComponent(interaction) || m('meetPlanner').isMeetComponent(interaction)
    || m('forumBoard').isBoardComponent(interaction) || m('helpQueues').isQueueComponent(interaction)) return 'groups';
  if (m('onboarding').isOnboardComponent(interaction) ||
      (m('wiki').isWikiComponent(interaction) && !interaction.customId.startsWith('wiki:d:'))) return 'onboarding';
  return null;
}

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    // Consent can be withdrawn even after a role, cooldown or module setting changed.
    if (interaction.isCommand?.() || interaction.isAutocomplete?.()) require('../../i18n/commandNames').normalize(interaction, interaction.client.commands);
    if (interaction.isAutocomplete?.()) return autocomplete(interaction, interaction.client.commands.get(interaction.commandName));
    if (interaction.guildId && interaction.commandName === 'stage' && interaction.options?.getSubcommand?.(false) === 'notes' &&
        interaction.options.getString('action') === 'withdraw' && interaction.isChatInputCommand()) return require('../modules/minutes').command(interaction);
    // Too many presses from one person: warn once, then ignore the remaining presses.
    const verdict = require('../utils/interactionGuard').check(interaction.user?.id || 'unknown');
    if (verdict === 'tell') return interaction.reply({ embeds: [embeds.info('Слишком часто. Подождите несколько секунд и попробуйте снова.')], flags: MessageFlags.Ephemeral }).catch(() => {});
    if (verdict === 'drop') return;
    if (interaction.isChatInputCommand() || interaction.isContextMenuCommand()) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (!command) return;
      // Everything works on a server; a command opened in the bot's DMs gets a short note instead of an error.
      if (typeof interaction.inGuild === 'function' && !interaction.inGuild() && !command.dmAllowed) {
        return interaction.reply({ embeds: [embeds.info('Эта команда работает только на сервере.')], flags: MessageFlags.Ephemeral }).catch(() => {});
      }

      try {
        // Features an admin switched off in the panel answer with a short note instead of running.
        const feature = interaction.guildId ? featureForCommand(interaction.commandName) : null;
        const featureSettings = feature ? await getOrCreateSettings(interaction.guildId) : null;
        // Disabling creation must not prevent owners from closing existing project spaces.
        const managingSpace = interaction.commandName === 'space' && ['invite', 'remove', 'delete', 'info'].includes(interaction.options?.getSubcommand?.(false));
        if (feature && !managingSpace && !isEnabled(featureSettings, feature.key)) {
          return await interaction.reply({ embeds: [embeds.info(disabledText(featureSettings, feature.key))], flags: MessageFlags.Ephemeral });
        }
        // «Где и для кого работает модуль» (bot/utils/moduleConfig.js): channels, roles without access, a pause
        const scope = feature && mc.SCOPE_MODULES.includes(feature.key) ? mc.scopeOf(featureSettings, feature.key) : null;
        if (scope && (scope.allow.length || scope.deny.length || scope.allowRoles.length || scope.exceptRoles.length || scope.cooldown)) {
          const ch = interaction.channel;
          const verdict = mc.scopeAllows(scope, { channelId: interaction.channelId, parentId: ch?.isThread?.() ? ch.parentId : null, roles: [...(interaction.member?.roles?.cache?.keys?.() || interaction.member?.roles || [])] });
          if (!verdict.ok) {
            const where = verdict.why === 'role' ? 'Вам эта команда на сервере недоступна.' : `Эта команда работает ${verdict.allow ? `только в ${verdict.allow.slice(0, 5).map((c) => `<#${c}>`).join(', ')}` : 'не в этом канале'}.`;
            return await interaction.reply({ embeds: [embeds.info(where)], flags: MessageFlags.Ephemeral });
          }
          const left = mc.cooldownLeft(scope, interaction.guildId, feature.key, interaction.user?.id || '');
          if (left > 0) return await interaction.reply({ embeds: [embeds.info(`Подождите ${left} сек. перед следующей командой.`)], flags: MessageFlags.Ephemeral });
        }
        await require('../modules/branding').wrap(interaction).catch(() => {}); // the replies in the server's look
        await command.execute(interaction);
      } catch (err) {
        logger.error(`Command "${interaction.commandName}" failed:`, err);
        const payload = { embeds: [embeds.error(failureText(interaction, err, 'Произошла ошибка при выполнении команды.'))], flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp(payload).catch(() => {});
        } else {
          await interaction.reply(payload).catch(() => {});
        }
      }
      return;
    }

    // appeals in the DMs and the team's decisions (bot/modules/appealDm.js); answers its own errors
    if (require('../modules/appealDm').isAppealComponent(interaction)) {
      await require('../modules/appealDm').handle(interaction);
      return;
    }

    if (isTopButton(interaction)) {
      try {
        await handleTopButton(interaction);
      } catch (err) {
        logger.error('Leaderboard button failed:', err);
        await tellFailed(interaction);
      }
      return;
    }

    for (const [matches, handle, label] of [[isGiveawayButton, handleGiveawayButton, 'Giveaway'], [isTicketButton, handleTicketButton, 'Ticket'], [require('../modules/polls').isPollButton, require('../modules/polls').handlePollButton, 'Poll']]) {
      if (!matches(interaction)) continue;
      try {
        await handle(interaction);
      } catch (err) {
        logger.error(`${label} button failed:`, err);
        const payload = { embeds: [embeds.error(failureText(interaction, err, 'Не получилось выполнить действие.'))], flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
        else await interaction.reply(payload).catch(() => {});
      }
      return;
    }

    if (require('../modules/scripts').isScriptButton(interaction)) { // a button of a message sent by the server's own code
      try { await require('../modules/scripts').handleButton(interaction); } catch (err) { logger.error('Script button failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/imageLearn').isLearnButton(interaction)) { // «Верно» / «Ошибка» under a picture the AI removed
      try { await require('../modules/imageLearn').handleLearnButton(interaction); } catch (err) { logger.error('Image learning button failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/reports').isReportComponent(interaction)) {
      try { await require('../modules/reports').handleReportComponent(interaction); } catch (err) { logger.error('Report action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (interaction.isButton?.() && interaction.customId?.startsWith('dusk:')) {
      try { await require('../commands/utility/assistant').handleTopicButton(interaction); }
      catch (err) { logger.error('Dusk topic failed:', err); await tellFailed(interaction); }
      return;
    }
    // the buttons of «Сбор групп и очереди» and «Тур новичка и база знаний»: nothing happens while the module is switched off
    const gated = interaction.guildId ? gatedModule(interaction) : null;
    if (gated) {
      const st = await getOrCreateSettings(interaction.guildId);
      const allowed = mc.scopeAllows(mc.scopeOf(st, gated), { channelId: interaction.channelId,
        parentId: interaction.channel?.isThread?.() ? interaction.channel.parentId : null,
        roles: [...(interaction.member?.roles?.cache?.keys?.() || [])] }).ok;
      if (!isEnabled(st, gated) || !allowed) {
        const note = { embeds: [embeds.info(allowed ? disabledText(st, gated) : 'Недостаточно прав.')], flags: MessageFlags.Ephemeral };
        await (interaction.replied || interaction.deferred ? interaction.followUp(note) : interaction.reply(note)).catch(() => {});
        return;
      }
    }
    if (require('../modules/lfg').isLfgComponent(interaction)) { // the buttons of a group being gathered (/lfg)
      try { await require('../modules/lfg').handleComponent(interaction); } catch (err) { logger.error('LFG button failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/onboarding').isOnboardComponent(interaction)) { // the newcomer tour: start, answers
      try { await require('../modules/onboarding').handleComponent(interaction); } catch (err) { logger.error('Onboarding action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/wiki').isWikiComponent(interaction)) { // knowledge base: «Помогло» / «Не помогло»
      try { await require('../modules/wiki').handleComponent(interaction); } catch (err) { logger.error('Wiki action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/kudos').isKudosComponent(interaction)) { // «Отметить пользу»: the kind of the thanks
      try { await require('../modules/kudos').handleComponent(interaction); } catch (err) { logger.error('Kudos action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/polls').isPollExtra(interaction)) { // advanced polls: the ranked ballot, handing the vote
      try { await require('../modules/polls').handleExtra(interaction); } catch (err) { logger.error('Poll action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/bounties').isBountyComponent(interaction)) { // the task board: take, hand in, accept, dispute
      try { await require('../modules/bounties').handleComponent(interaction); } catch (err) { logger.error('Bounty action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/auctions').isAuctionComponent(interaction)) { // perk auctions: bids from the card and from the outbid DM
      try { await require('../modules/auctions').handleComponent(interaction); } catch (err) { logger.error('Auction action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/meetPlanner').isMeetComponent(interaction)) { // /meet: marking times, choosing the final one
      try { await require('../modules/meetPlanner').handleComponent(interaction); } catch (err) { logger.error('Meet action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/forumBoard').isBoardComponent(interaction)) { // Kanban cards: take, to review, follow, stage
      try { await require('../modules/forumBoard').handleComponent(interaction); } catch (err) { logger.error('Board action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/tournaments').isTournamentComponent(interaction)) { // tournaments: sign up, roll, scores, disputes
      try { await require('../modules/tournaments').handleComponent(interaction); } catch (err) { logger.error('Tournament action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/helpQueues').isQueueComponent(interaction)) { // live queues: buttons and the question form
      try { await require('../modules/helpQueues').handleComponent(interaction); } catch (err) { logger.error('Queue action failed:', err); await tellFailed(interaction); }
      return;
    }
    if (interaction.isModalSubmit?.() && interaction.customId?.startsWith('repmodal:')) {
      try { await require('../commands/moderation/reportUser').handleModal(interaction); } catch (err) { logger.error('Report window failed:', err); await tellFailed(interaction); }
      return;
    }

    if (require('../modules/verdicts').isVerdictButton(interaction)) { // the buttons of a shared verdict's card
      try { await require('../modules/verdicts').handleButton(interaction); } catch (err) { logger.error('Verdict button failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/userData').isDmPrefButton(interaction)) { // «не присылать такие сообщения» under an optional DM
      try { await require('../modules/userData').handleDmPrefButton(interaction); } catch (err) { logger.error('DM preference failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/communityAds').isAdButton(interaction)) { // «Присоединиться» under an ad of «Обмен рекламой»
      try { await require('../modules/communityAds').handleAdButton(interaction); } catch (err) { logger.error('Ad button failed:', err); await tellFailed(interaction); }
      return;
    }
    if (require('../modules/communities').isCommunityButton(interaction)) {
      try { await require('../modules/communities').handleCommunityButton(interaction); } catch (err) { logger.error('Community button failed:', err); await tellFailed(interaction); }
      return;
    }

    if (require('../modules/achievements').isAchievementComponent(interaction)) {
      try { await require('../modules/achievements').handleComponent(interaction); } catch (err) { logger.error('Achievements button failed:', err); await tellFailed(interaction); }
      return;
    }

    if (require('../modules/econ/components').isEconomyComponent(interaction)) {
      try { await require('../modules/econ/components').handleEconomyComponent(interaction); } catch (err) { logger.error('Economy action failed:', err); await tellFailed(interaction); }
      return;
    }

    // Buttons and menus of the removed role panels ("im:…") still sit in old messages: say so instead of a silent failure.
    if (typeof interaction.customId === 'string' && interaction.customId.startsWith('im:')) {
      await interaction.reply({ embeds: [embeds.error('Эта панель больше не работает: модуль ролей по кнопкам удалён.')], flags: MessageFlags.Ephemeral }).catch(() => {});
      return;
    }

    if (isVoiceRoomComponent(interaction)) {
      await handleVoiceRoomComponent(interaction); // answers its own errors
      return;
    }

    // questions of a stage: invite to speak, answered, remove (bot/modules/voiceSessions.js)
    if (require('../modules/voiceSessions').isStageButton(interaction)) {
      await require('../modules/voiceSessions').handleStageButton(interaction).catch((err) => {
        logger.warn(`Stage question button: ${err.message}`);
        return interaction.reply({ embeds: [embeds.error('Не получилось. Попробуйте ещё раз.')], flags: MessageFlags.Ephemeral }).catch(() => {});
      });
      return;
    }

    if (isWebhookComponent(interaction)) {
      await handleWebhookComponent(interaction); // answers its own errors
      return;
    }

    if (isShopComponent(interaction)) {
      try {
        await handleShopComponent(interaction);
      } catch (err) {
        logger.error('Shop interaction failed:', err);
        const payload = { embeds: [embeds.error(failureText(interaction, err, 'Не получилось выполнить действие.'))], flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
        else await interaction.reply(payload).catch(() => {});
      }
      return;
    }

    // /diagnostics «Исправить автоматически» and /lockdown «Снять lockdown»
    for (const [file, is, handle] of [['../commands/utility/diagnostics', 'isHealthButton', 'handleHealthButton'], ['../modules/lockdown', 'isLockdownButton', 'handleLockdownButton'], ['../commands/utility/setup', 'isSetupButton', 'handleSetupButton']]) {
      const mod = require(file);
      if (!mod[is](interaction)) continue;
      try {
        await mod[handle](interaction);
      } catch (err) {
        logger.error('Health / lockdown button failed:', err);
        const payload = { embeds: [embeds.error(failureText(interaction, err, 'Не получилось выполнить действие.'))], flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
        else await interaction.reply(payload).catch(() => {});
      }
      return;
    }

    if (require('../modules/funPvp').isPvp(interaction)) { // duels, tic-tac-toe, blackjack, rock-paper-scissors buttons
      try {
        await require('../modules/funPvp').handle(interaction);
      } catch (err) {
        logger.error('Mini-game button failed:', err);
        const payload = { embeds: [embeds.error(failureText(interaction, err, 'Не получилось выполнить действие.'))], flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
        else await interaction.reply(payload).catch(() => {});
      }
      return;
    }

    if (require('../modules/music/playlistView').isPlaylistPage(interaction)) { // ◀ ▶ of /playlist show
      try {
        await require('../modules/music/playlistView').handlePlaylistPage(interaction);
      } catch (err) {
        logger.error('Playlist page failed:', err);
        await interaction.reply({ embeds: [embeds.error(failureText(interaction, err, 'Не получилось выполнить действие.'))], flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      return;
    }

    if (isMusicButton(interaction)) {
      try {
        await handleMusicButton(interaction);
      } catch (err) {
        logger.error('Music button failed:', err);
        const payload = { embeds: [embeds.error(failureText(interaction, err, 'Не получилось выполнить действие.'))], flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
        else await interaction.reply(payload).catch(() => {});
      }
      return;
    }

    if (interaction.isMessageComponent?.() || interaction.isModalSubmit?.()) return tellFailed(interaction);
  }
};
