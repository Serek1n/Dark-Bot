const { DataTypes, Model } = require('sequelize');
const { encrypt, decrypt } = require('../crypto');

module.exports = (sequelize) => {
  class GuildSettings extends Model {}

  GuildSettings.init(
    {
      guildId: { type: DataTypes.STRING, primaryKey: true },
      // Set when the bot was removed from the server; everything is kept for 14 days (see guildBackup.js)
      leftAt: { type: DataTypes.DATE, allowNull: true },
      prefix: { type: DataTypes.STRING, defaultValue: '!' },

      // Logging
      modLogChannelId: { type: DataTypes.STRING, allowNull: true },
      reportChannelId: { type: DataTypes.STRING, allowNull: true },
      levelUpChannelId: { type: DataTypes.STRING, allowNull: true },
      levelUpInVoice: { type: DataTypes.BOOLEAN, defaultValue: true }, // a member in a voice channel gets the level-up message in that channel's chat

      // Forum "Логи": a webhook posts into one thread per event kind (see bot/utils/logCategories.js)
      logForumChannelId: { type: DataTypes.STRING, allowNull: true },
      logWebhookId: { type: DataTypes.STRING, allowNull: true },
      // stored encrypted (db/crypto.js); reads give the plain token, an old plain value still works
      logWebhookToken: {
        type: DataTypes.STRING,
        allowNull: true,
        get() { return decrypt(this.getDataValue('logWebhookToken')); },
        set(value) { this.setDataValue('logWebhookToken', encrypt(value)); }
      },
      logThreads: { type: DataTypes.TEXT, defaultValue: '{}' }, // JSON { category: threadId }
      logDisabled: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON [category] switched off
      logIgnoreChannels: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON [channelId]: messages, files and voice there are not logged
      logIgnoreRoles: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON [roleId]: members with these roles are not logged (messages, files, voice)
      logIgnoreBots: { type: DataTypes.BOOLEAN, defaultValue: false }, // messages of bots and webhooks are not logged

      // Welcome / autorole
      welcomeChannelId: { type: DataTypes.STRING, allowNull: true },
      timezone: { type: DataTypes.STRING, allowNull: true }, // the server's time zone (shared/zones.js); null: Moscow
      language: { type: DataTypes.STRING, defaultValue: 'auto' }, // the bot's language here: ru | en | auto (by the server's Discord language)
      commandLang: { type: DataTypes.STRING, defaultValue: 'auto' }, // command names here: auto (each member's Discord language) | ru | en
      channelLanguages: { type: DataTypes.TEXT, defaultValue: '{}' }, // JSON { channelId: 'ru' | 'en' }: the bot's language in these channels (and their threads) over the server's
      welcomeMessage: { type: DataTypes.STRING, defaultValue: 'Добро пожаловать, {user}, на сервере **{server}**!' },
      autoRoleId: { type: DataTypes.STRING, allowNull: true },
      welcomeEmbed: { type: DataTypes.TEXT, allowNull: true }, // message editor: the embed part (bot/utils/messageBuilder.js)
      leaveEmbed: { type: DataTypes.TEXT, allowNull: true },
      welcomeCard: { type: DataTypes.BOOLEAN, defaultValue: false }, // attach a picture card to the welcome message
      leaveChannelId: { type: DataTypes.STRING, allowNull: true }, // farewell message when a member leaves
      leaveMessage: { type: DataTypes.STRING, defaultValue: '**{user}** покинул(а) сервер. Нас осталось {count}.' },

      // Leveling
      levelingEnabled: { type: DataTypes.BOOLEAN, defaultValue: true }, // master switch for levels + economy income
      chatEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      voiceEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      xpPerMessageMin: { type: DataTypes.INTEGER, defaultValue: 10 },
      xpPerMessageMax: { type: DataTypes.INTEGER, defaultValue: 20 },
      xpCooldownSeconds: { type: DataTypes.INTEGER, defaultValue: 60 },
      levelRolesReplace: { type: DataTypes.BOOLEAN, defaultValue: false }, // true = keep only the highest level role
      voiceXpPerMinute: { type: DataTypes.INTEGER, defaultValue: 10 }, // 0 = no XP for voice
      voiceSkipMuted: { type: DataTypes.BOOLEAN, defaultValue: true }, // muted / deafened members neither count as company nor earn voice income
      voiceMinMembers: { type: DataTypes.INTEGER, defaultValue: 2 }, // people needed in a channel for voice income (1 = also alone)

      // Economy: coins (currencyName) and crystals
      currencyName: { type: DataTypes.STRING, defaultValue: 'монеты' },
      crystalName: { type: DataTypes.STRING, defaultValue: 'кристаллы' },
      chatCoinsPerMessage: { type: DataTypes.INTEGER, defaultValue: 5 },
      voiceCoinsPerMinute: { type: DataTypes.INTEGER, defaultValue: 5 },
      dailyCoins: { type: DataTypes.INTEGER, defaultValue: 100 },
      dailyStreakBonus: { type: DataTypes.INTEGER, defaultValue: 10 }, // extra coins for every day of the streak
      dailyStreakMax: { type: DataTypes.INTEGER, defaultValue: 7 }, // streak days that still add a bonus
      shopEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      shopLogChannelId: { type: DataTypes.STRING, allowNull: true }, // purchases are posted here
      crystalsPerLevel: { type: DataTypes.INTEGER, defaultValue: 1 }, // crystals for every new (single, total) level,

      // Feature switches (web panel, page "Функции"); leveling/shop/automod have their own flags above and below
      economyEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      // Economy sections (bot/modules/econ/config.js): simple | preset | custom, which sections are on, their numbers
      economyMode: { type: DataTypes.STRING, defaultValue: 'simple' },
      economyPreset: { type: DataTypes.STRING, allowNull: true },
      economyFeatures: { type: DataTypes.TEXT, defaultValue: '{}' },
      economyParams: { type: DataTypes.TEXT, defaultValue: '{}' },
      economyEventsChannelId: { type: DataTypes.STRING, allowNull: true }, // where the bot announces economy events
      economyEventsMode: { type: DataTypes.STRING, defaultValue: 'summary' }, // each | summary | quiet — read only when botEvents has no choice of its own yet
      botEventsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true }, // the "События бота" module
      // temporary rooms (bot/modules/voiceRoom.js): what owners may change (JSON { action: false }), hand-over, remembered owner settings, limits
      tempVoiceOwnerPerms: { type: DataTypes.TEXT, defaultValue: '{}' },
      tempVoiceAutoTransfer: { type: DataTypes.BOOLEAN, defaultValue: true },
      tempVoiceRemember: { type: DataTypes.BOOLEAN, defaultValue: true },
      tempVoiceCooldownSec: { type: DataTypes.INTEGER, defaultValue: 15 },
      tempVoiceMaxRooms: { type: DataTypes.INTEGER, defaultValue: 0 },
      tempVoiceBitrate: { type: DataTypes.INTEGER, defaultValue: 0 }, // kbps for new rooms, 0 = Discord's default
      tempVoiceDefaultAccess: { type: DataTypes.STRING, defaultValue: 'open' },
      tempVoiceTriggerAccess: { type: DataTypes.TEXT, defaultValue: '{}' }, // global manager bypass + per-channel role overrides
      tempVoiceDenyRoles: { type: DataTypes.TEXT, defaultValue: '[]' }, // members with one of these roles may not create rooms
      tempVoiceAllowRoles: { type: DataTypes.TEXT, defaultValue: '[]' }, // not empty: only members with one of these may
      tempVoiceKind: { type: DataTypes.STRING, defaultValue: 'voice' }, // the main trigger makes 'voice' rooms or 'stage' ones
      voiceRolesExclude: { type: DataTypes.TEXT, defaultValue: '[]' }, // voice channels where voice roles are not given
      appealsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      appealsChannelId: { type: DataTypes.STRING, allowNull: true }, // new appeals are announced here (else the mod log channel)
      appealsMaxOpen: { type: DataTypes.INTEGER, defaultValue: 2 }, // open appeals of one person on this server
      appealsCooldownDays: { type: DataTypes.INTEGER, defaultValue: 7 }, // after a refusal, before the same punishment again
      appealsLinks: { type: DataTypes.BOOLEAN, defaultValue: true },
      appealsKinds: { type: DataTypes.STRING, defaultValue: 'ban,mute,warn,role_mute,quarantine' },
      appealsDm: { type: DataTypes.BOOLEAN, defaultValue: true }, // the punishment's DM carries «appeal here» (a modal in the DMs)
      // the appeal server (bot/modules/appealGuild.js): a separate server where punished people talk to the team
      appealGuildId: { type: DataTypes.STRING, allowNull: true },
      appealInviteChannelId: { type: DataTypes.STRING, allowNull: true }, // the channel there the invites lead to
      appealGuildMode: { type: DataTypes.STRING(10), defaultValue: 'off' }, // off | instant | moderator
      appealGuildKinds: { type: DataTypes.STRING, defaultValue: 'ban' }, // punishments that open the way to it
      appealInviteHours: { type: DataTypes.INTEGER, defaultValue: 48 }, // the life of a personal invite
      appealGuildRoleId: { type: DataTypes.STRING, allowNull: true }, // given there to a legitimate visitor
      appealGuildThread: { type: DataTypes.BOOLEAN, defaultValue: false }, // a private thread for each visitor
      appealGuildStrict: { type: DataTypes.STRING(8), defaultValue: 'off' }, // a stranger without a pass: off | notify | kick
      appealGuildKickOnDone: { type: DataTypes.BOOLEAN, defaultValue: true }, // an approved appeal: the visitor leaves the appeal server
      achievementsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      achievementsNotify: { type: DataTypes.STRING, defaultValue: 'auto' }, // auto | channel | dm | off
      achievementsChannelId: { type: DataTypes.STRING, allowNull: true },
      achievementsOff: { type: DataTypes.TEXT, defaultValue: '[]' }, // built-in achievements this server turned off
      achievementsBalanceGoal: { type: DataTypes.INTEGER, defaultValue: 10000 },
      achievementsMessage: { type: DataTypes.TEXT, allowNull: true }, // own text of the «achievement unlocked» message (templates)
      achievementsEmbedData: { type: DataTypes.TEXT, allowNull: true }, // own frame (embed) of that message
      achievementsMsgOptions: { type: DataTypes.TEXT, allowNull: true }, // JSON: ping, buttons and their labels, colour (achievements.js)
      serverStatsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      serverStats: { type: DataTypes.TEXT, allowNull: true }, // JSON: counters in channel names (bot/modules/serverStats.js)
      botEvents: { type: DataTypes.TEXT, defaultValue: '{}' }, // JSON, see bot/modules/botEvents.js
      appearance: { type: DataTypes.TEXT, defaultValue: '{}' }, // JSON: the theme and the look of each kind of message, see bot/modules/appearance.js
      memberLook: { type: DataTypes.TEXT, allowNull: true }, // JSON { bot: { banner, bio, at }, page: { title, data } }, see bot/modules/memberLook.js
      treasury: { type: DataTypes.INTEGER, defaultValue: 0 }, // the server's own coins (taxes); changed only additively
      econRate: { type: DataTypes.FLOAT, defaultValue: 1 }, // the central bank's multiplier of coin rewards
      xpBoostUntil: { type: DataTypes.DATE, allowNull: true }, // a goal's reward: more XP for everyone until then
      xpBoostMult: { type: DataTypes.FLOAT, defaultValue: 1 },
      seasonNumber: { type: DataTypes.INTEGER, defaultValue: 1 },
      seasonStartedAt: { type: DataTypes.DATE, allowNull: true },
      musicEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      welcomeEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      customCommandsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      tempVoiceEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      alertsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      reportEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      pollsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      giveawaysEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      ticketsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      remindersEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      webhooksEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      // Roles and nickname come back when a member who left joins again
      restoreOnRejoin: { type: DataTypes.BOOLEAN, defaultValue: true },
      restoreDays: { type: DataTypes.INTEGER, defaultValue: 365 },
      restoreStaffRoles: { type: DataTypes.BOOLEAN, defaultValue: false },
      funEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },

      // Tickets: a button makes a private channel with the staff (see bot/modules/tickets.js)
      ticketCategoryId: { type: DataTypes.STRING, allowNull: true },
      ticketSupportRoleId: { type: DataTypes.STRING, allowNull: true },
      ticketLogChannelId: { type: DataTypes.STRING, allowNull: true },
      // stage 3: the settings of these modules as JSON (bot/utils/moduleConfig.js) and where each module works
      // stage 4: «Права доступа» — «Manage Server» no longer opens everything (strict), where the panel's log goes
      panelStrict: { type: DataTypes.BOOLEAN, defaultValue: false },
      // stage 5: roles of punishments, warning points, the ladder, reason presets (bot/utils/moduleConfig.js «mod»)
      modConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      panelAuditChannelId: { type: DataTypes.STRING, allowNull: true },
      ticketConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      // project spaces (/space) and the cleanup of idle threads and channels (bot/modules/spaces.js)
      spaceConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      cleanupConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      // the panel in a room's chat, groups, the focus timer, questions of a stage (bot/modules/voiceSessions.js)
      voicePlusConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      coordConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      onboardConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      kudosConfig: { type: DataTypes.TEXT, defaultValue: '{}' }, // thanks for useful messages (bot/modules/kudos.js)
      pollConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      funConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      reminderConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      brandConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      moduleScope: { type: DataTypes.TEXT, defaultValue: '{}' },
      // stage 7: DJ role and vote skip (musicConfig), quests (questConfig), the profile the setup wizard applied
      musicConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      questConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      // AI check of pictures in messages (bot/modules/imageMod.js)
      imageModConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      // «ИИ-собеседник»: the bot talks in the chat (bot/modules/chatAi.js); off until an admin turns it on
      chatAiEnabled: { type: DataTypes.BOOLEAN, defaultValue: false },
      chatAiConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      // AI check of the text of messages: insults and threats (bot/modules/textAi.js)
      textAiConfig: { type: DataTypes.TEXT, defaultValue: '{}' },
      setupProfile: { type: DataTypes.STRING(20), allowNull: true },
      setupAt: { type: DataTypes.DATE, allowNull: true },
      ticketMessage: { type: DataTypes.STRING, defaultValue: 'Опишите вашу проблему, и скоро вам ответит команда сервера.' },

      // Automod
      automodEnabled: { type: DataTypes.BOOLEAN, defaultValue: false },
      automodBannedWords: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON array
      automodBlockInvites: { type: DataTypes.BOOLEAN, defaultValue: false },
      automodAntiSpam: { type: DataTypes.BOOLEAN, defaultValue: false },
      automodSpamMessages: { type: DataTypes.INTEGER, defaultValue: 5 }, // messages
      automodSpamSeconds: { type: DataTypes.INTEGER, defaultValue: 7 }, // within N seconds
      automodAction: { type: DataTypes.STRING, defaultValue: 'delete' }, // delete | warn | mute (the message is always deleted)
      automodMuteMinutes: { type: DataTypes.INTEGER, defaultValue: 10 },
      automodMentionLimit: { type: DataTypes.INTEGER, defaultValue: 0 }, // 0 = off
      automodCapsPercent: { type: DataTypes.INTEGER, defaultValue: 0 }, // 0 = off
      automodCapsMinLength: { type: DataTypes.INTEGER, defaultValue: 10 },
      automodBlockLinks: { type: DataTypes.BOOLEAN, defaultValue: false },
      automodLinkWhitelist: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON array of domains
      automodEmojiLimit: { type: DataTypes.INTEGER, defaultValue: 0 }, // 0 = off
      automodDuplicates: { type: DataTypes.BOOLEAN, defaultValue: false },
      automodProfanity: { type: DataTypes.BOOLEAN, defaultValue: false }, // the built-in list of obscene words
      automodExtremist: { type: DataTypes.BOOLEAN, defaultValue: false }, // «1488», «зиг хайль»… (bot/utils/extremist.js)
      automodPolitics: { type: DataTypes.BOOLEAN, defaultValue: false }, // politicians, the war, slogans (bot/utils/politics.js)
      automodZalgo: { type: DataTypes.BOOLEAN, defaultValue: false }, // "z̷a̸l̶g̵o̷" text with piles of combining marks
      automodIgnoredChannels: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON array of channel ids
      automodRules: { type: DataTypes.TEXT, defaultValue: '{}' }, // per filter: { action, muteMinutes, ignoredChannels, ignoredRoles } (automod.js)
      automodNicknames: { type: DataTypes.BOOLEAN, defaultValue: false }, // check names of members: bad words, invites, zalgo
      automodDehoist: { type: DataTypes.BOOLEAN, defaultValue: false }, // names starting with "!" etc. to sit on top of the list
      automodNickReplacement: { type: DataTypes.STRING, defaultValue: 'Ник скрыт' },
      automodIgnoredRoles: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON array of role ids

      // Moderation (/mod): see bot/modules/moderation.js
      modDmEnabled: { type: DataTypes.BOOLEAN, defaultValue: true }, // tell the member about a punishment in DMs
      modRequireReason: { type: DataTypes.BOOLEAN, defaultValue: false },
      modWarnExpireDays: { type: DataTypes.INTEGER, defaultValue: 0 }, // 0 = warnings never expire
      modEscalateNeedsPerm: { type: DataTypes.BOOLEAN, defaultValue: true }, // an automatic punishment only if the moderator who warned has the right for it
      modWarnThresholds: { type: DataTypes.TEXT, defaultValue: '[]' }, // JSON [{ count, action: mute|kick|ban, minutes }]

      // Channel bonuses: JSON { "<channel or category id>": { xp: 2, coins: 1.5 } }, see bot/modules/leveling.js
      channelBoosts: { type: DataTypes.TEXT, defaultValue: '{}' },
      // Role multipliers (bot/modules/xpBoosts.js): { roleId: { xp, coins } }, how roles combine and how they meet the channel bonus.
      roleBoosts: { type: DataTypes.TEXT, defaultValue: '{}' },
      roleBoostMode: { type: DataTypes.STRING, defaultValue: 'largest' },
      boostStacking: { type: DataTypes.STRING, defaultValue: 'multiply' },
      // The level-up message: where it goes (auto | current | dm | off), its own text (null = the standard one), framed or plain,
      // only every N-th level until level X (0 = always), only on levels that give a role.
      levelUpDestination: { type: DataTypes.STRING, defaultValue: 'auto' },
      levelUpMessage: { type: DataTypes.TEXT, allowNull: true },
      levelUpEmbed: { type: DataTypes.BOOLEAN, defaultValue: true },
      levelUpEmbedData: { type: DataTypes.TEXT, allowNull: true }, // own embed design for the level-up message (overrides the standard frame)
      levelUpEvery: { type: DataTypes.INTEGER, defaultValue: 1 },
      levelUpEveryUntil: { type: DataTypes.INTEGER, defaultValue: 0 },
      levelUpRewardOnly: { type: DataTypes.BOOLEAN, defaultValue: false },
      // The leaderboard page anyone can open by its link, and the level from which members appear there.
      leaderboardPublic: { type: DataTypes.BOOLEAN, defaultValue: false },
      leaderboardMinLevel: { type: DataTypes.INTEGER, defaultValue: 0 },
      // "What's new" notes after an update: the channel, and the release (bot/panel versions) already posted there.
      updatesChannelId: { type: DataTypes.STRING, allowNull: true },
      updatesLastPosted: { type: DataTypes.STRING, allowNull: true },
      // "Доска почёта": messages with enough reactions are copied into this channel.
      starboardEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      // the main switches of «Сбор групп и очереди» and «Тур новичка и база знаний» (bot/utils/features.js)
      groupsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      onboardingEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      moderationEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      logsEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      voiceRolesEnabled: { type: DataTypes.BOOLEAN, defaultValue: true },
      // reports v2: how many reports one member may send a day, and the warning when someone with reports joins
      reportDailyLimit: { type: DataTypes.INTEGER, defaultValue: 5 },
      reportJoinAlert: { type: DataTypes.BOOLEAN, defaultValue: true },
      starboardChannelId: { type: DataTypes.STRING, allowNull: true },
      starboardEmoji: { type: DataTypes.STRING, defaultValue: '⭐' },
      starboardThreshold: { type: DataTypes.INTEGER, defaultValue: 3 },
      starboardSelfStar: { type: DataTypes.BOOLEAN, defaultValue: false },

      // Temp voice ("join to create")
      tempVoiceJoinChannelId: { type: DataTypes.STRING, allowNull: true },
      tempVoiceCategoryId: { type: DataTypes.STRING, allowNull: true },
      tempVoiceUserLimit: { type: DataTypes.INTEGER, defaultValue: 0 }, // 0 = no limit
      tempVoiceTriggers: { type: DataTypes.TEXT, defaultValue: '[]' }, // more "join to create" channels: [{ channelId, categoryId, name, limit }]
      tempVoiceNameTemplate: { type: DataTypes.STRING, defaultValue: 'Комната {user}' },
      tempVoicePanelChannelId: { type: DataTypes.STRING, allowNull: true }, // where the room control panel (buttons) was posted
      tempVoicePanelMessageId: { type: DataTypes.STRING, allowNull: true },
      webhookPanelChannelId: { type: DataTypes.STRING, allowNull: true }, // where the webhook control panel (buttons) was posted
      webhookPanelMessageId: { type: DataTypes.STRING, allowNull: true }
    },
    { sequelize, modelName: 'GuildSettings', tableName: 'guild_settings' }
  );

  return GuildSettings;
};
