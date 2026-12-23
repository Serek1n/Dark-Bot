// Both directions of a settings file, including the preview and module resets.
// New database columns are private until deliberately assigned to a scope here.
const { canStrict } = require('./access');
const schema = require('../../shared/settingsSchema');
const mc = require('../../bot/utils/moduleConfig');

const groups = {
  strict: 'panelStrict',
  full: 'panelAuditChannelId moduleScope',
  'settings.core': [
    'prefix timezone language commandLang channelLanguages welcomeChannelId welcomeMessage autoRoleId welcomeEmbed leaveEmbed welcomeCard leaveChannelId leaveMessage',
    'logForumChannelId logThreads logDisabled logIgnoreChannels logIgnoreRoles logIgnoreBots logsEnabled',
    'serverStatsEnabled serverStats botEventsEnabled botEvents appearance memberLook musicEnabled welcomeEnabled customCommandsEnabled alertsEnabled remindersEnabled',
    'restoreOnRejoin restoreDays restoreStaffRoles funEnabled funConfig reminderConfig brandConfig musicConfig imageModConfig chatAiEnabled chatAiConfig textAiConfig',
    'automodEnabled automodBannedWords automodBlockInvites automodAntiSpam automodSpamMessages automodSpamSeconds automodAction automodMuteMinutes',
    'automodMentionLimit automodCapsPercent automodCapsMinLength automodBlockLinks automodLinkWhitelist automodEmojiLimit automodDuplicates automodProfanity',
    'automodExtremist automodPolitics automodZalgo automodIgnoredChannels automodRules automodNicknames automodDehoist automodNickReplacement automodIgnoredRoles',
    'updatesChannelId starboardEnabled starboardChannelId starboardEmoji starboardThreshold starboardSelfStar onboardingEnabled onboardConfig'
  ].join(' '),
  'leveling.manage': [
    'levelingEnabled chatEnabled voiceEnabled xpPerMessageMin xpPerMessageMax xpCooldownSeconds levelRolesReplace voiceXpPerMinute voiceSkipMuted voiceMinMembers',
    'chatCoinsPerMessage voiceCoinsPerMinute crystalsPerLevel kudosConfig channelBoosts roleBoosts roleBoostMode boostStacking',
    'achievementsEnabled achievementsNotify achievementsChannelId achievementsOff achievementsBalanceGoal achievementsMessage achievementsEmbedData achievementsMsgOptions',
    'levelUpChannelId levelUpInVoice levelUpDestination levelUpMessage levelUpEmbed levelUpEmbedData levelUpEvery levelUpEveryUntil levelUpRewardOnly leaderboardPublic leaderboardMinLevel'
  ].join(' '),
  'economy.manage': 'currencyName crystalName dailyCoins dailyStreakBonus dailyStreakMax economyEnabled economyMode economyPreset economyFeatures economyParams economyEventsChannelId economyEventsMode questConfig',
  'shop.manage': 'shopEnabled shopLogChannelId',
  'moderation.act': 'moderationEnabled modLogChannelId modConfig modDmEnabled modRequireReason modWarnExpireDays modEscalateNeedsPerm modWarnThresholds cleanupConfig',
  'reports.decide': 'reportEnabled reportChannelId reportDailyLimit reportJoinAlert',
  'appeals.decide': 'appealsEnabled appealsChannelId appealsMaxOpen appealsCooldownDays appealsLinks appealsKinds appealsDm',
  'tickets.manage': 'ticketsEnabled ticketCategoryId ticketSupportRoleId ticketLogChannelId ticketConfig ticketMessage',
  'polls.manage': 'pollsEnabled pollConfig',
  'giveaways.manage': 'giveawaysEnabled',
  'groups.manage': 'groupsEnabled coordConfig',
  'webhooks.manage': 'webhooksEnabled webhookPanelChannelId',
  'tempvoice.manage': [
    'tempVoiceOwnerPerms tempVoiceAutoTransfer tempVoiceRemember tempVoiceCooldownSec tempVoiceMaxRooms tempVoiceBitrate tempVoiceDefaultAccess tempVoiceDenyRoles',
    'tempVoiceAllowRoles tempVoiceTriggerAccess tempVoiceKind voiceRolesExclude tempVoiceEnabled voiceRolesEnabled spaceConfig voicePlusConfig',
    'tempVoiceJoinChannelId tempVoiceCategoryId tempVoiceUserLimit tempVoiceTriggers tempVoiceNameTemplate tempVoicePanelChannelId'
  ].join(' ')
};
const scopes = new Map(Object.entries(groups).flatMap(([scope, names]) => names.split(' ').map((name) => [name, scope])));
function mayLoad(access, scope) {
  if (!scope) return false;
  if (scope === 'strict') return canStrict(access);
  return Boolean(access?.full || (scope !== 'full' && access?.scopes?.has(scope)));
}
const permitted = (access, field) => mayLoad(access, scopes.get(field));

// Limits for forms that have not yet moved to shared/settingsSchema.
const ranges = {
  automodSpamMessages: [2, 30], automodSpamSeconds: [2, 60], automodMentionLimit: [0, 50],
  automodEmojiLimit: [0, 100], automodCapsPercent: [0, 100], automodCapsMinLength: [5, 200],
  automodMuteMinutes: [1, 40320], modWarnExpireDays: [0, 365], appealsMaxOpen: [1, 10],
  appealsCooldownDays: [0, 365], tempVoiceUserLimit: [0, 99], achievementsBalanceGoal: [1, 1e9]
};
const choices = {
  language: ['ru', 'en', 'auto'], commandLang: ['ru', 'en', 'auto'], automodAction: ['delete', 'warn', 'mute'],
  tempVoiceDefaultAccess: ['open', 'locked', 'hidden'], tempVoiceKind: ['voice', 'stage']
};
const lengths = { welcomeMessage: 1800, leaveMessage: 1800, levelUpMessage: 1500, automodNickReplacement: 32, tempVoiceNameTemplate: 90 };

function validate(values, settings, channels, roles) {
  if (values.tempVoiceTriggerAccess !== undefined) {
    try {
      const cfg = JSON.parse(values.tempVoiceTriggerAccess);
      if (!cfg || Array.isArray(cfg) || typeof cfg !== 'object' || (cfg.bypass !== undefined && typeof cfg.bypass !== 'boolean')) return false;
      const rules = cfg.rules === undefined ? [] : cfg.rules;
      if (!Array.isArray(rules) || rules.length > 26 || new Set(rules.map((r) => r.channelId)).size !== rules.length) return false;
      for (const rule of rules) {
        if (!channels.some((c) => c.id === rule.channelId)) return false;
        for (const list of [rule.allow, rule.deny]) {
          if (!Array.isArray(list) || list.length > 50 || list.some((id) => !roles.some((r) => r.id === id && !r.managed))) return false;
        }
      }
    } catch { return false; }
  }
  for (const [key, section] of Object.entries(schema.SECTIONS)) {
    if (key === 'core.basics' && values.timezone === null) continue; // null is the server default
    const checked = schema.validate(key, values, { channels, roles });
    if (Object.keys(checked.fieldErrors).length) return false;
    if (section.normalize) section.normalize(checked.values, settings);
    Object.assign(values, checked.values);
  }
  for (const [key, spec] of Object.entries(mc.SPECS)) {
    if (!Object.hasOwn(values, spec.column)) continue;
    const raw = JSON.parse(values[spec.column]);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    // Keep sparse files sparse. Saving every implicit default pins future defaults
    // and would report a change for each untouched module in a round trip.
    const normalized = mc.read(values, key);
    values[spec.column] = JSON.stringify(Object.fromEntries(Object.entries(normalized).filter(([k]) => Object.hasOwn(raw, k))));
  }
  for (const [k, v] of Object.entries(values)) {
    const type = settings.constructor.rawAttributes[k].type.key;
    if (type === 'BOOLEAN' && ![true, false, 1, 0].includes(v)) return false;
    if (type === 'INTEGER' && (!Number.isSafeInteger(v) || v < 0)) return false;
    if (['TEXT', 'STRING'].includes(type) && v !== null && typeof v !== 'string') return false;
    if (/ChannelId$/.test(k) && v && !channels.some((c) => c.id === v)) return false;
    if (ranges[k] && (v < ranges[k][0] || v > ranges[k][1])) return false;
    if (choices[k] && !choices[k].includes(v)) return false;
    if (lengths[k] && v?.length > lengths[k]) return false;
    if (k === 'channelLanguages') {
      const langs = Object.values(JSON.parse(v));
      if (langs.length > 50 || langs.some((lang) => !['ru', 'en'].includes(lang))) return false;
    }
  }
  return true;
}

module.exports = { mayLoad, permitted, validate };
