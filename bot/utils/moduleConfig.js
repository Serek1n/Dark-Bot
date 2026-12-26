// The settings of a module that are more than a few columns (tickets, polls, mini-games, reminders, the bot's branding,
// where each module works): one JSON column of guild_settings per module, described here once. The bot reads them with
// read(settings, key) — every field with its default, whatever is stored; the panel saves them with fromForm(key, body)
// — the form's fields checked and cleaned, the errors by field.
//
// Field types: bool · json (an object the page builds itself) · int (min, max) · str (max, required) · lines (a list of short texts, one per line; max items, len)
// · enum (values) · id (a Discord ID) · ids (several, max) · hex (a colour #rrggbb or empty) · list (item: fields, max).
// A list in a form is sent as `${name}_${i}_${field}` (a list inside a list: `${name}_${i}_${sub}_${j}_${field}`).

const SNOW = /^\d{15,25}$/;
const HEX = /^#?[0-9a-f]{6}$/i;

const SPECS = {
  tickets: {
    column: 'ticketConfig',
    fields: {
      maxOpen: { type: 'int', min: 1, max: 5, def: 1 },
      nameFormat: { type: 'str', max: 60, def: 'обращение-{number}-{user}' },
      supportRoles: { type: 'ids', max: 10, def: [] },
      autoCloseHours: { type: 'int', min: 0, max: 720, def: 0 },
      warnHours: { type: 'int', min: 0, max: 168, def: 12 },
      transcript: { type: 'enum', values: ['txt', 'html', 'off'], def: 'txt' },
      rating: { type: 'bool', def: false },
      blacklist: { type: 'ids', max: 200, def: [] },
      panelChannelId: { type: 'id', def: null },
      panelMessageId: { type: 'id', def: null },
      panelButton: { type: 'str', max: 80, def: 'Создать обращение' },
      panelEmbed: { type: 'json', def: null }, // the embed of the panel message (partials/embed-editor.ejs, saved by the page)
      // the staff's work (bot/modules/tickets.js): the first answer within slaMinutes (0 — not watched), who is told when
      // it is late; the tickets handed out to the staff in turn; the ready answers /ticket macro sends
      slaMinutes: { type: 'int', min: 0, max: 1440, def: 0 },
      slaChannelId: { type: 'id', def: null },
      assign: { type: 'enum', values: ['off', 'round'], def: 'off' },
      macros: { type: 'list', max: 25, def: [], item: { name: { type: 'str', max: 32, required: true }, text: { type: 'str', max: 2000, required: true } } },
      categories: {
        type: 'list', max: 25, def: [], // a select menu holds up to 25 options
        item: {
          label: { type: 'str', max: 45, required: true },
          emoji: { type: 'str', max: 32, def: '' },
          description: { type: 'str', max: 100, def: '' },
          roles: { type: 'ids', max: 5, def: [] },
          welcome: { type: 'str', max: 1000, def: '' },
          questions: { type: 'list', max: 5, def: [], item: { label: { type: 'str', max: 45, required: true }, long: { type: 'bool', def: false }, required: { type: 'bool', def: true } } }
        }
      }
    }
  },
  // project spaces: a category with a text and a voice channel for a group (/space); idle ones are warned, then deleted
  spaces: {
    column: 'spaceConfig',
    fields: {
      enabled: { type: 'bool', def: false },
      creatorRoles: { type: 'ids', max: 10, def: [] }, // empty — any member can make one
      staffRoles: { type: 'ids', max: 10, def: [] }, // see every space
      maxPerUser: { type: 'int', min: 1, max: 5, def: 1 },
      maxTotal: { type: 'int', min: 1, max: 50, def: 10 },
      idleDays: { type: 'int', min: 0, max: 90, def: 14 } // 0 — never deleted for being idle
    }
  },
  // voice rooms: the panel in the room's own chat, splitting a room into groups for a while, the focus timer, questions
  // of a stage (bot/modules/voiceSessions.js)
  voiceplus: {
    column: 'voicePlusConfig',
    fields: {
      roomPanel: { type: 'bool', def: true },
      breakoutMax: { type: 'int', min: 2, max: 8, def: 8 }, // DEC-11 (COL-04): at most 8 rooms at once
      breakoutMinutes: { type: 'int', min: 1, max: 180, def: 15 },
      focusMute: { type: 'bool', def: false }, // owners may mute the room during work
      stageQueueChannelId: { type: 'id', def: null }, // where questions go; none — the stage's own chat
      stagePending: { type: 'int', min: 1, max: 200, def: 50 }
    }
  },
  coord: {
    column: 'coordConfig',
    fields: {
      lfgEnabled: { type: 'bool', def: true },
      lfgCreatorRoles: { type: 'ids', max: 10, def: [] }, // none — anyone
      lfgMaxOpen: { type: 'int', min: 1, max: 50, def: 15 }, // groups gathering at once on the server
      lfgPerUser: { type: 'int', min: 1, max: 5, def: 2 },
      lfgCheckinMinutes: { type: 'int', min: 0, max: 60, def: 15 }, // 0 — no check-in
      queueCategoryId: { type: 'id', def: null }, // where the rooms of calls go; none — next to the queue's channel
      queueExpireHours: { type: 'int', min: 1, max: 72, def: 24 },
      boardForums: { type: 'ids', max: 10, def: [] }, // forums whose new posts get a Kanban card by themselves
      boardRoles: { type: 'ids', max: 10, def: [] }, // besides moderators: who may move cards between stages
      meetMaxOpen: { type: 'int', min: 1, max: 50, def: 20 } // time polls open at once on the server
    }
  },
  // the newcomer tour (bot/modules/onboarding.js) and the knowledge base (bot/modules/wiki.js)
  onboard: {
    column: 'onboardConfig',
    fields: {
      tourEnabled: { type: 'bool', def: false },
      title: { type: 'str', max: 100, def: 'Знакомство с сервером' },
      intro: { type: 'str', max: 1500, def: 'Пройдите короткий тур: бот расскажет о сервере и выдаст роли по вашим ответам.' },
      passRoleId: { type: 'id', def: null }, // given when the tour is passed without a wrong answer
      retryMinutes: { type: 'int', min: 0, max: 1440, def: 10 }, // after a wrong answer, before the next try
      channelId: { type: 'id', def: null }, // where the tour's card is (set by «Опубликовать»)
      messageId: { type: 'id', def: null },
      wikiEnabled: { type: 'bool', def: true },
      wikiToTickets: { type: 'bool', def: true } // show the staff what the author read before opening a ticket
    }
  },
  // thanks for useful messages (bot/modules/kudos.js): the limits against farming and the fading of the rating
  kudos: {
    column: 'kudosConfig',
    fields: {
      enabled: { type: 'bool', def: true },
      minDays: { type: 'int', min: 0, max: 90, def: 3 }, // the giver is on the server at least this long
      pairHours: { type: 'int', min: 1, max: 720, def: 24 }, // one thanks from the same person to the same person
      perDay: { type: 'int', min: 1, max: 50, def: 10 }, // thanks one member gives in 24 hours
      halfLifeDays: { type: 'int', min: 7, max: 365, def: 60 }, // a thanks weighs half after this long
      announce: { type: 'bool', def: true } // a short note under the message (no pings)
    }
  },
  // the cleanup of idle threads (archived, maybe locked) and of idle text channels of one category (moved to an archive one)
  cleanup: {
    column: 'cleanupConfig',
    fields: {
      threadsDays: { type: 'int', min: 0, max: 90, def: 0 }, // 0 — threads are left alone
      lockThreads: { type: 'bool', def: false },
      threadExclude: { type: 'ids', max: 25, def: [] }, // parent channels whose threads stay as they are
      channelsCategoryId: { type: 'id', def: null },
      archiveCategoryId: { type: 'id', def: null },
      channelsDays: { type: 'int', min: 0, max: 365, def: 0 } // 0 — channels are left alone
    }
  },
  polls: {
    column: 'pollConfig',
    fields: {
      creatorRoles: { type: 'ids', max: 10, def: [] },
      defaultMinutes: { type: 'int', min: 0, max: 43200, def: 0 },
      maxDays: { type: 'int', min: 1, max: 30, def: 30 },
      maxOptions: { type: 'int', min: 2, max: 10, def: 10 },
      multi: { type: 'bool', def: true },
      anonymous: { type: 'bool', def: true },
      thread: { type: 'bool', def: false },
      color: { type: 'hex', def: '' },
      resultColor: { type: 'hex', def: '' },
      barFull: { type: 'str', max: 2, def: '█' },
      barEmpty: { type: 'str', max: 2, def: '░' },
      footer: { type: 'str', max: 100, def: '' },
      // advanced polls: the weight of a vote by role (the largest of the member's roles counts; others weigh 1),
      // and whether a member may hand their vote to another for one poll
      roleWeights: { type: 'list', max: 10, def: [], item: { roleId: { type: 'id', def: null }, weight: { type: 'int', min: 1, max: 10, def: 2 } } },
      delegation: { type: 'bool', def: true }
    }
  },
  fun: {
    column: 'funConfig',
    fields: {
      dice: { type: 'bool', def: true },
      coinflip: { type: 'bool', def: true },
      '8ball': { type: 'bool', def: true },
      rps: { type: 'bool', def: true },
      cooldownSec: { type: 'int', min: 0, max: 3600, def: 0 },
      ephemeral: { type: 'bool', def: false },
      answersGood: { type: 'lines', max: 40, len: 100, def: [] },
      answersMaybe: { type: 'lines', max: 40, len: 100, def: [] },
      answersBad: { type: 'lines', max: 40, len: 100, def: [] },
      bets: { type: 'bool', def: false },
      betMin: { type: 'int', min: 1, max: 1000000, def: 10 },
      betMax: { type: 'int', min: 1, max: 10000000, def: 1000 },
      dailyWinCap: { type: 'int', min: 0, max: 100000000, def: 5000 },
      taxPct: { type: 'int', min: 0, max: 50, def: 5 },
      coinflipPayout: { type: 'int', min: 100, max: 1000, def: 190 }, // percent of the bet paid back on a win: 190 = ×1.9
      rpsPayout: { type: 'int', min: 100, max: 1000, def: 190 },
      // duels and the new games (bot/modules/funPvp.js)
      tictactoe: { type: 'bool', def: true },
      blackjack: { type: 'bool', def: true },
      blackjackPayout: { type: 'int', min: 100, max: 1000, def: 200 },
      pvp: { type: 'bool', def: true },
      pvpInviteSec: { type: 'int', min: 15, max: 300, def: 60 },
      pvpMoveSec: { type: 'int', min: 15, max: 300, def: 60 },
      pvpTimeout: { type: 'enum', values: ['refund', 'forfeit'], def: 'refund' }
    }
  },
  reminders: {
    column: 'reminderConfig',
    fields: {
      maxPerUser: { type: 'int', min: 1, max: 50, def: 25 },
      minMinutes: { type: 'int', min: 0, max: 1440, def: 0 },
      maxDays: { type: 'int', min: 1, max: 365, def: 365 },
      dmOnly: { type: 'bool', def: false },
      stripMentions: { type: 'bool', def: true }
    }
  },
  // «Музыка»: the DJ role and the vote to skip (bot/modules/music/dj.js)
  music: {
    column: 'musicConfig',
    fields: {
      djRoleId: { type: 'id', def: null },
      djOnly: { type: 'bool', def: false }, // controls (skip, stop, volume, queue) only for the DJ role and moderators
      voteSkip: { type: 'bool', def: false }, // off: anyone in the channel skips at once (as before)
      voteSkipPct: { type: 'int', min: 10, max: 100, def: 50 }
    }
  },
  // «Квесты»: daily and weekly tasks with rewards (bot/modules/quests.js)
  quests: {
    column: 'questConfig',
    fields: {
      enabled: { type: 'bool', def: true },
      daily: { type: 'int', min: 0, max: 5, def: 3 },
      weekly: { type: 'int', min: 0, max: 5, def: 2 },
      tMessages: { type: 'bool', def: true },
      tVoice: { type: 'bool', def: true },
      tPvp: { type: 'bool', def: true },
      tGifts: { type: 'bool', def: true },
      tKudos: { type: 'bool', def: false },
      tTasks: { type: 'bool', def: false },
      tHelps: { type: 'bool', def: false },
      coins: { type: 'int', min: 0, max: 1000000, def: 100 },
      crystals: { type: 'int', min: 0, max: 100000, def: 0 },
      xp: { type: 'int', min: 0, max: 100000, def: 50 },
      weeklyMult: { type: 'int', min: 1, max: 20, def: 5 }
    }
  },
  // «Автомодерация» → «Картинки (ИИ)»: pictures in messages checked by AI models on the bot's server (bot/modules/imageMod.js)
  images: {
    column: 'imageModConfig',
    fields: {
      enabled: { type: 'bool', def: false },
      sexual: { type: 'bool', def: true }, // 18+
      suggestive: { type: 'bool', def: false }, // revealing: cleavage, underwear, swimsuits (not nude)
      extremism: { type: 'bool', def: false }, // nazi symbols (CLIP, imageClip.js): ~600 MB of memory while in use
      violence: { type: 'bool', def: true }, // blood, injuries, gore (CLIP)
      selfHarm: { type: 'bool', def: true }, // cuts, scars (CLIP)
      text: { type: 'bool', def: false }, // the text on pictures goes through the text rules (OCR, imageText.js)
      custom: { type: 'bool', def: false }, // the server has its own categories on (kept by imageCustom.js, not a form field)
      qr: { type: 'bool', def: true }, // QR codes on pictures: their links go through the link rules; Discord login QRs removed (imageQr.js)
      level: { type: 'enum', values: ['soft', 'normal', 'strict'], def: 'normal' },
      // the second opinion on 18+: base (AdamCodd ViT) for everyone; large (Freepik) only with the owner's Support Pack
      // (bot/modules/imageVit.js checks it on every message and asks the base one when it lapsed)
      nsfwModel: { type: 'enum', values: ['base', 'large'], def: 'base' },
      // CLIP for nazi symbols, gore and self-harm: base (B/32) for everyone; large (B/16) the same way (bot/modules/imageClip.js)
      clipModel: { type: 'enum', values: ['base', 'large'], def: 'base' },
      allowNsfwChannels: { type: 'bool', def: true }, // 18+ is allowed in channels marked age-restricted
      links: { type: 'bool', def: false }, // also the pictures of link previews (Discord shows them a moment later)
      learn: { type: 'bool', def: true }, // «Верно» / «Ошибка» under each removal; the answers move the thresholds (imageLearn.js)
      memory: { type: 'bool', def: false }, // «Память примеров»: pictures moderators marked, kept as CLIP's numbers
      learnChannelId: { type: 'id', def: null }, // the AI learning channel: the review cards go there, members vote, moderators approve
      learnLogChannelId: { type: 'id', def: null } // the learning log: votes, approvals and follow-ups
    }
  },
  // «ИИ-собеседник»: the bot talks in the chat, a friendly companion or a «нейрохам» (bot/modules/chatAi.js); the switch
  // is chatAiEnabled (bot/utils/features.js)
  chatai: {
    column: 'chatAiConfig',
    fields: {
      // its channels: every message is answered («all»), only a call to the bot («mention») or a call and now and then a
      // message on its own («some», about 1 in `chance`), each with its character
      channels: {
        type: 'list', max: 10, def: [],
        item: {
          channelId: { type: 'id', required: true },
          persona: { type: 'enum', values: ['normal', 'ham'], def: 'normal' },
          mode: { type: 'enum', values: require('./chatModes').MODES, def: 'all' }
        }
      },
      // a call to the bot outside its channels; off by default — the bot talks only in the channels chosen for it
      mentions: { type: 'enum', values: ['off', 'normal', 'ham'], def: 'off' },
      swear: { type: 'bool', def: false }, // the «хам» may swear (never the normal one)
      looks: { type: 'bool', def: false }, // the «хам» may joke about looks
      adult: { type: 'bool', def: false }, // 18+ talk, only in channels marked 18+ in Discord
      cooldown: { type: 'int', min: 3, max: 300, def: 15 }, // seconds between answers to one member
      perHour: { type: 'int', min: 10, max: 300, def: 60 }, // answers per hour on the server
      length: { type: 'enum', values: ['short', 'normal'], def: 'short' },
      extra: { type: 'str', max: 300, def: '' }, // a few words about the bot's character from the server
      chance: { type: 'int', min: 2, max: 50, def: 6 }, // «some»: it joins about 1 message in so many
      reactions: { type: 'bool', def: false }, // now and then an emoji on a message instead of an answer
      wiki: { type: 'bool', def: true } // a question the server's /wiki answers: the article is told to the model
    }
  },
  // «Автомодерация» → «Оскорбления и угрозы (ИИ)»: a small text model reads messages (bot/modules/textAi.js)
  textai: {
    column: 'textAiConfig',
    fields: {
      enabled: { type: 'bool', def: false },
      insult: { type: 'bool', def: true }, // insults and humiliation
      threat: { type: 'bool', def: true }, // threats of harm
      level: { type: 'enum', values: ['soft', 'normal', 'strict'], def: 'normal' },
      // verdict: the message stays, the moderators decide together (bot/modules/verdicts.js); delete: removed at once with
      // the punishment of the rule; log: only a line in the mod-log
      mode: { type: 'enum', values: ['verdict', 'delete', 'log'], def: 'verdict' },
      reviewBorderline: { type: 'bool', def: false },
      // base: the small Russian model, for everyone; large: the multilingual one, only with the owner's Support Pack
      // (bot/modules/textAi.js checks it on every message and reads with base when it lapsed)
      model: { type: 'enum', values: ['base', 'large'], def: 'base' }
    }
  },
  // «Наказания» → roles of punishments, warning points, the ladder of automatic punishments, reason presets
  mod: {
    column: 'modConfig',
    fields: {
      muteRoleId: { type: 'id', def: null },
      quarantineRoleId: { type: 'id', def: null },
      quarantineChannelId: { type: 'id', def: null }, // the one channel a member in quarantine still sees
      restrictRoles: { type: 'list', max: 30, def: [], item: { label: { type: 'str', max: 40, required: true }, roleId: { type: 'id', def: null } } },
      // v2: every role a punishment gives, each with its kind and its channel denies. The old muteRoleId / quarantineRoleId /
      // restrictRoles are derived from it (and it from them on an older server) — see modPre / modPost / modBeforeWrite.
      punishRoles: {
        type: 'list', max: 30, def: [],
        item: {
          id: { type: 'str', max: 40, required: true },
          roleId: { type: 'id', def: null },
          kind: { type: 'enum', values: ['role_mute', 'quarantine', 'restrict'], def: 'restrict' },
          label: { type: 'str', max: 60, def: '' },
          preset: { type: 'enum', values: ['mute', 'quarantine', 'media', 'voice', 'custom'], def: 'custom' },
          stripExistingRoles: { type: 'bool', def: false },
          perms: { type: 'json', def: {}, formDeny: 'deny' }, // { SendMessages: false, … }; the form sends the ticked denies as «deny»
          sortOrder: { type: 'int', min: 0, max: 1000, def: 0 }
        }
      },
      defaultPoints: { type: 'int', min: 1, max: 20, def: 1 },
      decayDays: { type: 'int', min: 0, max: 365, def: 0 }, // a warning burns out after so many days (0: the older general rule)
      escalateBy: { type: 'enum', values: ['count', 'points'], def: 'count' },
      ladder: {
        type: 'list', max: 50, def: [],
        item: {
          id: { type: 'str', max: 40, def: '' },
          at: { type: 'int', min: 1, max: 100, def: 3 }, // the count of warnings or the sum of points (v2 calls it «points»)
          action: { type: 'enum', values: ['timeout', 'role_mute', 'quarantine', 'restrict', 'punish_role', 'temprole', 'kick', 'tempban', 'ban'], def: 'timeout' },
          minutes: { type: 'int', min: 0, max: 5256000, def: 60 }, // 0: until lifted (where that makes sense)
          roleId: { type: 'id', def: null },
          punishRoleId: { type: 'str', max: 40, def: '' }, // v2: a role of punishRoles (instead of roleId)
          reason: { type: 'str', max: 200, def: '' },
          sortOrder: { type: 'int', min: 0, max: 1000, def: 0 }
        }
      },
      autoRevert: { type: 'bool', def: false }, // a removed warning also lifts the soft punishment it triggered
      // anti-raid (bot/modules/antiRaid.js): N joins within K seconds, or the same message in many channels
      antiRaid: { type: 'bool', def: false },
      raidJoins: { type: 'int', min: 3, max: 200, def: 10 },
      raidSeconds: { type: 'int', min: 5, max: 600, def: 15 },
      raidAction: { type: 'enum', values: ['alert', 'slowmode', 'lockdown'], def: 'slowmode' },
      raidSlowmodeSec: { type: 'int', min: 5, max: 21600, def: 30 },
      raidPauseInvites: { type: 'bool', def: true },
      raidQuarantineNew: { type: 'bool', def: false }, // during a raid: members whose account is younger than raidAccountDays go to quarantine
      raidAccountDays: { type: 'int', min: 1, max: 365, def: 7 },
      raidLiftMinutes: { type: 'int', min: 0, max: 1440, def: 30 }, // the automatic lockdown is lifted after this (0: by hand)
      spamChannels: { type: 'int', min: 0, max: 20, def: 4 }, // the same message in so many channels within 20 s: deleted, a timeout (0: off)
      // protection against wrecking the server (bot/modules/antiNuke.js): so many deletions / bans by one person in the window
      antiNuke: { type: 'bool', def: false },
      nukeChannels: { type: 'int', min: 2, max: 50, def: 3 },
      nukeRoles: { type: 'int', min: 2, max: 50, def: 3 },
      nukeBans: { type: 'int', min: 2, max: 100, def: 5 }, // bans, kicks and prunes together
      nukeWindowSec: { type: 'int', min: 10, max: 600, def: 60 },
      nukeLockdown: { type: 'bool', def: true }, // out of the bot's reach: the lockdown of the server
      nukeTrusted: { type: 'ids', max: 25, def: [] }, // people and roles that are not counted
      snapAuto: { type: 'bool', def: false }, // a snapshot of the structure every day (bot/modules/structureSnapshots.js); on with antiNuke anyway
      silentDefault: { type: 'bool', def: false },
      // shared verdicts (bot/modules/verdicts.js): where the cards go (none: the mod-log channel), how many moderators
      // must choose the same answer, how long the vote is open, who may vote besides those with «Управлять сообщениями»
      verdictChannelId: { type: 'id', def: null },
      verdictQuorum: { type: 'int', min: 1, max: 10, def: 2 },
      verdictHours: { type: 'int', min: 1, max: 168, def: 24 },
      verdictRoles: { type: 'ids', max: 10, def: [] },
      verdictMuteMinutes: { type: 'int', min: 1, max: 40320, def: 60 },
      presets: {
        type: 'list', max: 50, def: [],
        item: {
          label: { type: 'str', max: 60, required: true },
          reason: { type: 'str', max: 300, def: '' },
          action: { type: 'enum', values: ['warn', 'timeout', 'role_mute', 'quarantine', 'kick', 'ban'], def: 'warn' },
          minutes: { type: 'int', min: 0, max: 5256000, def: 0 },
          points: { type: 'int', min: 1, max: 20, def: 1 }
        }
      }
    }
  },
  brand: {
    column: 'brandConfig',
    fields: {
      colorInfo: { type: 'hex', def: '' },
      colorSuccess: { type: 'hex', def: '' },
      colorWarning: { type: 'hex', def: '' },
      colorError: { type: 'hex', def: '' },
      colorMod: { type: 'hex', def: '' },
      emojiSuccess: { type: 'str', max: 32, def: '✅' },
      emojiError: { type: 'str', max: 32, def: '❌' },
      footer: { type: 'str', max: 100, def: '' },
      ephemeral: { type: 'bool', def: false },
      dateStyle: { type: 'enum', values: ['', 'R', 'f', 'F', 'd', 'D', 't', 'T'], def: '' }
    }
  }
};

// ---- modConfig v2: punishRoles[] and the ladder, read from and written back to the older fields ----
const PERM_PRESETS = {
  mute: { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, AddReactions: false, Speak: false, Connect: false },
  quarantine: { ViewChannel: false },
  media: { AttachFiles: false, EmbedLinks: false },
  voice: { Speak: false, Stream: false, UseVAD: false },
  custom: {}
};
const DENY_PERMS = ['ViewChannel', 'SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'AddReactions', 'AttachFiles', 'EmbedLinks', 'Connect', 'Speak', 'Stream', 'UseVAD'];
const LEGACY_ID = /^(role_mute_default|quarantine_default|restrict_\d+)$/;
/** The punish roles an older server has in muteRoleId / quarantineRoleId / restrictRoles. */
function legacyPunishRoles(c) {
  const out = [];
  if (c.muteRoleId) out.push({ id: 'role_mute_default', roleId: c.muteRoleId, kind: 'role_mute', label: 'Мут ролью', preset: 'mute', stripExistingRoles: false, perms: { ...PERM_PRESETS.mute }, sortOrder: 0 });
  if (c.quarantineRoleId) out.push({ id: 'quarantine_default', roleId: c.quarantineRoleId, kind: 'quarantine', label: 'Карантин', preset: 'quarantine', stripExistingRoles: true, perms: { ...PERM_PRESETS.quarantine }, sortOrder: 1 });
  (c.restrictRoles || []).forEach((r, i) => { if (r.roleId) out.push({ id: `restrict_${r.roleId}`, roleId: r.roleId, kind: 'restrict', label: r.label, preset: 'custom', stripExistingRoles: false, perms: {}, sortOrder: 2 + i }); });
  return out;
}
/** Before reading: v2 spellings (ladder «points») and ids for entries that have none. */
function modPre(raw) {
  if (Array.isArray(raw.ladder)) raw.ladder.forEach((st, i) => { if (st && typeof st === 'object') { if (st.at === undefined && st.points !== undefined) st.at = st.points; if (!st.id) st.id = `step_${i + 1}`; } });
  if (Array.isArray(raw.punishRoles)) raw.punishRoles.forEach((r, i) => { if (r && typeof r === 'object' && !r.id) r.id = `role_${i + 1}`; });
}
/** After reading: an older server gets its punishRoles from the old fields; the lists come sorted. */
function modPost(c) {
  if (!c.punishRoles.length) c.punishRoles = legacyPunishRoles(c);
  c.punishRoles = c.punishRoles.map((r) => ({ ...r, perms: r.perms && typeof r.perms === 'object' ? r.perms : {} })).sort((a, b) => a.sortOrder - b.sortOrder);
  c.ladder = c.ladder.map((st, i) => ({ ...st, id: st.id || `step_${i + 1}` }));
  return c;
}
/**
 * Before writing: whichever side the form changed is the truth, the other follows. New punishRoles → the old fields (the
 * first role_mute and quarantine roles, the restrict ones); new old fields → their entries of punishRoles are rebuilt,
 * the server's own entries stay.
 */
function modBeforeWrite(merged, values, cur) {
  // a form often sends back everything it read: only a real change counts
  const same = (k) => JSON.stringify(values[k]) === JSON.stringify(cur[k]);
  const rolesChanged = 'punishRoles' in values && !same('punishRoles');
  const legacyChanged = ['muteRoleId', 'quarantineRoleId', 'restrictRoles'].some((k) => k in values && !same(k));
  if (rolesChanged) {
    merged.punishRoles = merged.punishRoles.map((r, i) => ({ ...r, sortOrder: i })); // the order on the screen
    const pr = merged.punishRoles;
    merged.muteRoleId = pr.find((r) => r.kind === 'role_mute' && r.roleId)?.roleId || null;
    merged.quarantineRoleId = pr.find((r) => r.kind === 'quarantine' && r.roleId)?.roleId || null;
    merged.restrictRoles = pr.filter((r) => r.kind === 'restrict' && r.roleId).slice(0, 30).map((r) => ({ label: (r.label || 'Ограничение').slice(0, 40), roleId: r.roleId }));
  } else if (legacyChanged) {
    merged.punishRoles = [...merged.punishRoles.filter((r) => !LEGACY_ID.test(r.id)), ...legacyPunishRoles(merged)].slice(0, 30);
  }
  return merged;
}
SPECS.mod.pre = modPre; SPECS.mod.post = modPost; SPECS.mod.beforeWrite = modBeforeWrite;

// «Где и для кого работает модуль»: one more column, keyed by module
const SCOPE = { allow: { type: 'ids', max: 50, def: [] }, deny: { type: 'ids', max: 50, def: [] }, allowRoles: { type: 'ids', max: 20, def: [] }, exceptRoles: { type: 'ids', max: 20, def: [] }, cooldown: { type: 'int', min: 0, max: 3600, def: 0 } };
const SCOPE_MODULES = ['polls', 'fun', 'reminders', 'tickets', 'giveaways', 'music', 'leveling', 'economy', 'customCommands', 'groups', 'tempVoice', 'onboarding', 'webhooks', 'chatAi', 'events'];

const ERR = { int: 'Нужно целое число', range: (f) => `Значение от ${f.min} до ${f.max}`, long: (f) => `Не длиннее ${f.max} символов`, required: 'Заполните это поле',
  choice: 'Выберите один из вариантов', hex: 'Цвет в виде #rrggbb', many: (f) => `Не больше ${f.max}` };

const parse = (v) => { try { const o = typeof v === 'string' ? JSON.parse(v || '{}') : v; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const clone = (v) => (Array.isArray(v) ? v.map(clone) : v && typeof v === 'object' ? { ...v } : v);
const asList = (v) => (Array.isArray(v) ? v.flatMap((x) => (typeof x === 'string' ? x.split(/[\s,]+/) : [x])).filter((x) => x !== '') : v === undefined || v === null || v === '' ? [] : String(v).split(/[\s,]+/));

/** One stored value as the field wants it; invalid values become the default (reading never fails). */
function cleanValue(f, v) {
  switch (f.type) {
    case 'bool': return v === undefined ? f.def : v === true || v === 'on' || v === 'true' || v === 1 || v === '1';
    case 'int': { const n = Number(v); return Number.isInteger(n) && n >= f.min && n <= f.max ? n : f.def; }
    case 'str': return typeof v === 'string' ? v.slice(0, f.max) : f.def;
    case 'enum': return f.values.includes(v) ? v : f.def;
    case 'id': return SNOW.test(String(v || '')) ? String(v) : null;
    case 'ids': return [...new Set(asList(v).map(String).filter((x) => SNOW.test(x)))].slice(0, f.max);
    case 'hex': return HEX.test(String(v || '')) ? (String(v)[0] === '#' ? String(v) : '#' + v).toLowerCase() : '';
    case 'lines': return (Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => String(x).trim().slice(0, f.len)).filter(Boolean).slice(0, f.max);
    case 'json': return v && typeof v === 'object' ? v : null;
    case 'list': return (Array.isArray(v) ? v : []).slice(0, f.max).map((x) => readFields(f.item, x)).filter((x) => Object.keys(f.item).every((k) => !f.item[k].required || x[k]));
    default: return f.def;
  }
}
function readFields(fields, o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = {};
  for (const [k, f] of Object.entries(fields)) out[k] = k in src ? cleanValue(f, src[k]) : clone(f.def);
  return out;
}

/** The module's settings with every default filled in. */
function read(settings, key) {
  const s = SPECS[key];
  if (!s) throw new Error('Unknown module config: ' + key);
  const raw = parse(settings?.[s.column]);
  if (s.pre) s.pre(raw);
  const out = readFields(s.fields, raw);
  return s.post ? s.post(out) : out;
}
const defaults = (key) => readFields(SPECS[key].fields, {});

/** A field of a form, checked: { value } or { error }. */
function formValue(f, raw) {
  switch (f.type) {
    case 'bool': return { value: raw === 'on' || raw === 'true' || raw === true || raw === '1' };
    case 'int': {
      const str = String(raw ?? '').trim(); if (str === '') return { value: f.def };
      const n = Number(str); if (!Number.isInteger(n)) return { error: ERR.int };
      if (n < f.min || n > f.max) return { error: ERR.range(f) };
      return { value: n };
    }
    case 'str': {
      const str = String(Array.isArray(raw) ? raw[0] : raw ?? '').trim();
      if (!str && f.required) return { error: ERR.required };
      if (str.length > f.max) return { error: ERR.long(f) };
      return { value: str };
    }
    case 'enum': return f.values.includes(String(raw ?? '')) ? { value: String(raw ?? '') } : { error: ERR.choice };
    case 'id': return { value: SNOW.test(String(raw || '')) ? String(raw) : null };
    case 'ids': { const v = cleanValue(f, raw); return asList(raw).filter((x) => SNOW.test(String(x))).length > f.max ? { error: ERR.many(f) } : { value: v }; }
    case 'hex': { const str = String(raw ?? '').trim(); if (!str) return { value: '' }; return HEX.test(str) ? { value: cleanValue(f, str) } : { error: ERR.hex }; }
    case 'lines': return { value: cleanValue(f, String(raw ?? '')) };
    case 'json': return { value: undefined };
    default: return { value: f.def };
  }
}
function formFields(fields, body, prefix, errors, only) {
  const out = {};
  for (const [k, f] of Object.entries(fields)) {
    if (only && !only.includes(k)) continue;
    const name = prefix + k;
    if (f.type === 'list') {
      // the rows the form sent: the indexes that have any field of the item; an emptied row with a required field is dropped
      const idx = new Set();
      for (const key of Object.keys(body)) { const m = new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_(\\d+)_').exec(key); if (m) idx.add(Number(m[1])); }
      const rows = [];
      for (const i of [...idx].sort((a, b) => a - b)) {
        const rowPrefix = `${name}_${i}_`;
        const req = Object.entries(f.item).filter(([, x]) => x.required).map(([x]) => x);
        if (req.length && req.every((r) => !String(body[rowPrefix + r] ?? '').trim()) && Object.keys(f.item).filter((x) => f.item[x].type === 'str').every((x) => !String(body[rowPrefix + x] ?? '').trim())) continue;
        rows.push(formFields(f.item, body, rowPrefix, errors));
      }
      if (!idx.size && !only) continue;
      if (rows.length > f.max) errors[name] = ERR.many(f);
      out[k] = rows.slice(0, f.max);
      continue;
    }
    // the denies of a punish role: ticked boxes named «<row>_deny» (none ticked — none denied)
    if (f.type === 'json' && f.formDeny) {
      out[k] = Object.fromEntries(asList(body[prefix + f.formDeny]).map(String).filter((p) => DENY_PERMS.includes(p)).map((p) => [p, false]));
      continue;
    }
    // a field the form does not have stays as stored — unless the form names it in _fields (then an unticked box is off
    // and an empty multiple list is empty: browsers send nothing for those)
    if (!(name in body)) { if (!only || !['bool', 'ids'].includes(f.type)) continue; }
    const r = formValue(f, body[name]);
    if (r.error) errors[name] = r.error; else if (r.value !== undefined) out[k] = r.value;
  }
  return out;
}

/**
 * A module's form, checked: { values, fieldErrors }. A page with several forms names the fields of each in a hidden
 * `_fields` («a,b,c»): only those are taken, the rest stay as stored (write() merges).
 */
function fromForm(key, body = {}) {
  const errors = {};
  const only = body && body._fields ? String(body._fields).split(',').map((x) => x.trim()).filter((x) => x in SPECS[key].fields) : null;
  const values = formFields(SPECS[key].fields, body || {}, '', errors, only);
  return { values, fieldErrors: errors };
}

/** Saves the values into the settings row (only the keys given; the stored rest is kept). */
function write(settings, key, values) {
  const s = SPECS[key];
  const cur = read(settings, key);
  let merged = { ...cur, ...values };
  if (s.beforeWrite) merged = s.beforeWrite(merged, values, cur);
  settings[s.column] = JSON.stringify(merged);
}

// ---- «Где и для кого работает модуль» ----
function scopeOf(settings, module) {
  const all = parse(settings?.moduleScope);
  return readFields(SCOPE, all[module]);
}
function scopeFromForm(body = {}) {
  const errors = {};
  const values = formFields(SCOPE, { allow: [], deny: [], allowRoles: [], exceptRoles: [], ...body }, '', errors);
  return { values, fieldErrors: errors };
}
function writeScope(settings, module, values) {
  const all = parse(settings?.moduleScope);
  all[module] = readFields(SCOPE, values);
  settings.moduleScope = JSON.stringify(all);
}
/**
 * May this command run here? { ok } or { ok: false, why }. channel: { id, parentId } (a thread counts as its channel),
 * roles: the member's role IDs. The cooldown is checked separately (cooldownLeft).
 */
function scopeAllows(scope, { channelId, parentId, roles = [] }) {
  const here = [channelId, parentId].filter(Boolean);
  if (scope.allowRoles?.length && !roles.some((r) => scope.allowRoles.includes(r))) return { ok: false, why: 'role' };
  if (scope.exceptRoles.length && roles.some((r) => scope.exceptRoles.includes(r))) return { ok: false, why: 'role' };
  if (scope.deny.length && here.some((c) => scope.deny.includes(c))) return { ok: false, why: 'channel' };
  if (scope.allow.length && !here.some((c) => scope.allow.includes(c))) return { ok: false, why: 'channel', allow: scope.allow };
  return { ok: true };
}
const lastUse = new Map(); // `${guild}:${module}:${user}` → time
/** Seconds left of the module's own cooldown for this member (0 = may run now; the run is counted). */
function cooldownLeft(scope, guildId, module, userId, now = Date.now()) {
  if (!scope.cooldown) return 0;
  const k = `${guildId}:${module}:${userId}`;
  const last = lastUse.get(k) || 0;
  const left = Math.ceil((last + scope.cooldown * 1000 - now) / 1000);
  if (left > 0) return left;
  lastUse.set(k, now);
  if (lastUse.size > 20000) lastUse.delete(lastUse.keys().next().value);
  return 0;
}

module.exports = { PERM_PRESETS, DENY_PERMS, SPECS, SCOPE, SCOPE_MODULES, read, defaults, fromForm, write, scopeOf, scopeFromForm, writeScope, scopeAllows, cooldownLeft, ERR };
