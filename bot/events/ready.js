const { ActivityType, Events } = require('discord.js');
const logger = require('../utils/logger');
const { eventStep } = require('../utils/eventStep');
const { seedFromGuilds } = require('../modules/voiceTime');
const { startGuildBackup } = require('../modules/guildBackup');
const { startModScheduler } = require('../modules/moderation');
const { startGiveawayScheduler } = require('../modules/giveaways');
const { startReminderScheduler } = require('../modules/reminders');
const { startPollScheduler } = require('../modules/polls');
const { startRestoreCleanup } = require('../modules/memberRestore');

// data/status.json: proof that this exact process started and logged in. scripts/update.sh waits for it after a restart
// and rolls back to the previous version if it never appears.
function writeStatus(client) {
  try {
    const fs = require('fs'); const path = require('path');
    const v = require('../utils/version').versionInfo();
    const dir = path.join(__dirname, '..', '..', 'data');
    fs.mkdirSync(dir, { recursive: true });
    const status = path.join(dir, 'status.json');
    const pending = status + '.' + process.pid + '.tmp';
    fs.writeFileSync(pending, JSON.stringify({ pid: process.pid, readyAt: Date.now(), tag: client.user?.tag, guilds: client.guilds.cache.size, bot: v.bot, panel: v.panel, channel: v.channel, branch: v.branch, commit: v.commit }, null, 2));
    fs.renameSync(pending, status);
  } catch (err) {
    logger.warn(`status.json not written: ${err.message}`);
  }
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    void eventStep('Start operations', () => require('../modules/operations').start(client));
    logger.info(`Bot logged in as ${client.user.tag} (${client.guilds.cache.size} серверов)`);
    writeStatus(client);
    void eventStep('seedFromGuilds', () => seedFromGuilds(client));
    void eventStep('startGuildBackup', () => startGuildBackup(client));
    void eventStep('startModScheduler', () => startModScheduler(client)); // lifts temporary bans when their time is up
    void eventStep('Start verdicts', () => require('../modules/verdicts').startVerdictScheduler(client)); // closes shared verdicts whose time is up
    void eventStep('Start giveawayPlans', () => require('../modules/giveawayPlans').start(client));
    void eventStep('startGiveawayScheduler', () => startGiveawayScheduler(client)); // ends giveaways when their time is up
    void eventStep('startReminderScheduler', () => startReminderScheduler(client)); // sends due reminders
    void eventStep('startPollScheduler', () => startPollScheduler(client)); // posts the results of timed polls
    // «ИИ-собеседник»: the model is loaded half a minute after the start (when some server has it on), not with the
    // first question — the smart one takes a minute and more from a cold disk
    setTimeout(() => require('../modules/chatAi').warmAtStart().catch((err) => logger.warn(`Chat AI warm-up: ${err.message}`)), 30_000).unref?.();
    // bets of duels held when the bot stopped: their matches are gone, the coins go back to the players
    require('../modules/lockdown').resume(client).catch((err) => logger.warn(`Lockdown resume failed: ${err.message}`)); // an automatic lockdown gets its timer back
    require('../modules/funPvp').recoverEscrows().then((n) => { if (n) logger.info(`Returned ${n} held duel bet(s)`); }).catch((err) => logger.warn(`Duel bets return failed: ${err.message}`));
    void eventStep('Start econ', () => require('../modules/econ').startEconomyScheduler()); // held transfers, goals, deals, seasons, the central bank's day
    void eventStep('Start scheduledMessages', () => require('../modules/scheduledMessages').startScheduledMessages()); // messages from the panel on a schedule
    // Profiles of bots (the bot itself included) made before /profile, /economy pay and the panel checked for them: out of the top.
    (async () => {
      const botIds = new Set([client.user.id]);
      for (const g of client.guilds.cache.values()) for (const m of g.members.cache.values()) if (m.user?.bot) botIds.add(m.id);
      const removed = await require('../../db').MemberProfile.destroy({ where: { userId: [...botIds] } });
      if (removed) logger.info(`Removed ${removed} profile(s) of bots from leaderboards`);
    })().catch((err) => logger.warn(`Bot profiles cleanup failed: ${err.message}`));
    // the owner of the application stands in for an empty BOT_OWNER_IDS on /platform (DARK Coins, catalog moderation)
    client.application?.fetch?.().then((app) => {
      const o = app?.owner;
      const ids = require('../modules/darkCoins').setAppOwners(o?.ownerId ? [o.ownerId] : o?.id ? [o.id] : []);
      const configured = require('../modules/darkCoins').envOwners();
      const accepted = new Set(ids);
      for (const member of o?.members?.values?.() || []) {
        if (member.membershipState === 2) accepted.add(member.id);
      }
      // Team membership alone never grants access to the platform's wallets.
      if (configured.length && accepted.size && !configured.some((id) => accepted.has(id))) {
        logger.warn('BOT_OWNER_IDS: no application owner or accepted Discord team member is configured.');
      }
      if (!configured.length) logger.info(`BOT_OWNER_IDS is empty: the platform owner is the owner of the application (${ids.join(', ') || 'unknown'})`);
    }).catch((err) => logger.warn(`Application owner not read: ${err.message}`));
    require('../modules/communities').adoptOldPictures().catch(() => {}); // catalog pictures from Discord links → kept by the bot
    require('../modules/liveCards').startLiveCards(client).catch((err) => logger.warn(`Live cards not resumed: ${err.message}`)); // cards a restart left behind
    void eventStep('Start structureSnapshots', () => require('../modules/structureSnapshots').startStructureSnapshots(client)); // daily copies of roles and channels to restore from
    void eventStep('Start serverStats', () => require('../modules/serverStats').startServerStats(client)); // «Статистика сервера»: numbers by day, counters in channel names
    void eventStep('Start tempRoles', () => require('../modules/tempRoles').startTempRoleScheduler(client)); // takes temporary roles away when their time is up
    void eventStep('Start punishments', () => require('../modules/punishments').startRolePunishmentScheduler(client)); // lifts mutes by role, quarantines and restrictions
    void eventStep('startRestoreCleanup', () => startRestoreCleanup()); // forgets old data of members who left
    require('../modules/tickets').sweepClosedTickets(client).catch(() => {}); // closed tickets whose channel outlived a restart
    void eventStep('Start voiceSessions', () => require('../modules/voiceSessions').start(client)); // groups of rooms, focus timers and questions of stages: their times
    void eventStep('Start lfg', () => require('../modules/lfg').start(client)); // groups being gathered: the check-in and the start
    void eventStep('Start helpQueues', () => require('../modules/helpQueues').start(client)); // live queues: empty rooms of calls, places waiting too long
    void eventStep('Start bounties', () => require('../modules/bounties').start(client)); // the task board: tasks past their date, handed-in work nobody answered
    void eventStep('Start clusters', () => require('../modules/clusters').start(client)); // clusters of servers: the shared quarantine (the bus) and the linked roles
    void eventStep('Start outboundHooks', () => require('../modules/outboundHooks').start()); // outgoing webhooks: events of the bus to the servers' own https addresses
    void eventStep('Start auctions', () => require('../modules/auctions').start(client)); // perk auctions: the end of bidding, held bids after a restart
    void eventStep('Start meetPlanner', () => require('../modules/meetPlanner').start(client)); // /meet: reminders before the chosen time, closing old polls
    void eventStep('Start maintenance', () => require('../modules/maintenance').startMaintenance(client));
    void eventStep('Start tournaments', () => require('../modules/tournaments').startJobs(client)); // tournaments: ended ones are deleted after 30 days
    void eventStep('Start onboarding', () => require('../modules/onboarding').startJobs()); // the newcomer tour and the knowledge base: old tries and reads deleted
    void eventStep('Start spaces', () => require('../modules/spaces').startSpaceJobs(client)); // project spaces: idle ones warned and deleted; idle threads and channels tidied
    void eventStep('Start dbBackup', () => require('../modules/dbBackup').startDbBackup()); // a copy of the database once a day
    // the bot's own icons, then the room panels already posted get the new look
    require('../modules/appEmojis').ensureAppEmojis(client).then(() => require('../modules/voiceRoom').refreshPanels(client)).catch((err) => logger.warn(`Icons/panels: ${err.message}`));
    void eventStep('Start darkCoins', () => require('../modules/darkCoins').startDarkCoinsScheduler()); // DARK Coins: waiting rewards, quests, the weekly top
    void eventStep('Start automationRuns', () => require('../modules/automationRuns').start()); // the run history of custom command rules: written in batches
    void eventStep('Start scripts', () => require('../modules/scripts').start(client)); // «Код»: scripts on a timer
    void eventStep('Start customCommands', () => require('../modules/customCommands').startJobs(client)); // custom command rules with a delay: their waiting runs
    void eventStep('Start statInsights', () => require('../modules/statInsights').start(client)); // statistics: unusual days to the log, hours and channels kept 30 days
    require('../modules/userData').loadLangs().catch(() => {}); // personal languages of hidden replies and DMs (/me)
    void eventStep('Start communityAds', () => require('../modules/communityAds').start()); // «Обмен рекламой»: showcases in the hosts' channels, payments for joins
    void eventStep('Start telegramShop', () => require('../modules/telegramShop').startTelegramShop()); // DARK Coins for Telegram Stars (only with TELEGRAM_BOT_TOKEN)
    require('../modules/commandSync').syncCommands(client).catch((err) => logger.warn(`Commands were not registered: ${err.message}`)); // new commands appear without a manual step
    void eventStep('Start commandSync', () => require('../modules/commandSync').watch(client)); // the command language chosen in the panel reaches Discord within a minute
    require('../modules/tempRooms').sweepTempRooms(client).catch(() => {}); // rooms that emptied while the bot was off
    require('../modules/giveaways').settleUnpaid?.(client).catch(() => {}); // prizes of giveaways that ended right before a stop
    require('../modules/shop').resumeDeliveries(client).catch(() => {}); // roles of purchases paid right before a stop
    require('../modules/reports').releaseStuck().catch(() => {}); // a report left half-decided by a stop goes back to «new»
    require('../modules/appealGuild').releaseStuck().catch((err) => logger.warn(`Appeal pass recovery failed: ${err.message}`));
    require('../modules/voiceRoles').sweepVoiceRoles(client).catch(() => {}); // voice roles of people who left while the bot was off
    require('../modules/updates').announceUpdates(client).catch(() => {}); // "what's new" into the chosen channels after an update
    client.user.setActivity('/help | Dark', { type: ActivityType.Watching });
  }
};
