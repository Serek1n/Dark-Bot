const { put } = require('../utils/bounded');
const { MemberProfile, GuildSettings, sequelize, inTransaction } = require('../../db');
const { withLock, withLocks } = require('../utils/lock');
const { QueryTypes } = require('sequelize');
const { ensureProfile } = require('./wallet');

// XP needed to go from level N to N+1. Classic MEE6-style curve.
function xpForLevel(level) {
  return 5 * level * level + 50 * level + 100;
}

/** Total XP at which `level` begins. */
function totalXpForLevel(level) {
  let total = 0;
  for (let i = 0; i < level; i++) total += xpForLevel(i);
  return total;
}

// Hard ceiling: protects the level loop from huge or infinite XP values (a broken import, a typo in the panel).
const MAX_LEVEL = 1000;
const MAX_XP = totalXpForLevel(MAX_LEVEL);

function levelFromXp(xp) {
  let level = 0;
  let remaining = Number.isNaN(Number(xp)) ? 0 : Math.min(Number(xp), MAX_XP);
  while (level < MAX_LEVEL && remaining >= xpForLevel(level)) {
    remaining -= xpForLevel(level);
    level += 1;
  }
  return level;
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// Settings are read on every message and every voice tick. The bot keeps them in memory for a few
// seconds (the web panel is another process, so a short TTL is how its changes arrive); any save done
// by this process drops the entry at once.
const SETTINGS_TTL_MS = 5000;
const settingsCache = new Map();
require('../utils/cacheHooks').dropOnChange(GuildSettings, ['afterSave', 'afterUpdate', 'afterDestroy', 'afterBulkUpdate', 'afterBulkDestroy'], settingsCache);

async function getOrCreateSettings(guildId) {
  const hit = settingsCache.get(guildId);
  if (hit && hit.expires > Date.now()) return hit.row;
  // findOne first: findOrCreate always opens a transaction, which is slow for a row that nearly always exists.
  const row = (await GuildSettings.findOne({ where: { guildId } })) || (await GuildSettings.findOrCreate({ where: { guildId } }))[0];
  settingsCache.set(guildId, { row, expires: Date.now() + SETTINGS_TTL_MS });
  return row;
}

async function getOrCreateProfile(guildId, userId) {
  const found = await MemberProfile.findOne({ where: { guildId, userId } });
  if (found) return found;
  const [profile] = await MemberProfile.findOrCreate({ where: { guildId, userId } });
  return profile;
}

// ---- Channel bonuses ----------------------------------------------------------------------------
// An admin can make some channels (or a whole category) pay more XP and coins, or nothing at all.
// Stored as JSON { "<channelId or categoryId>": { xp: 2, coins: 1.5 } }; a missing channel pays x1.
const MAX_BOOST = 10;
const parsedBoosts = new WeakMap(); // settings row -> parsed object (rows are re-read every few seconds)

function parseBoosts(json) {
  let raw = {};
  try {
    raw = JSON.parse(json || '{}');
  } catch {
    raw = {};
  }
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (!/^\d{15,25}$/.test(id) || !v || typeof v !== 'object') continue;
    const clamp = (n) => (Number.isFinite(Number(n)) ? Math.min(MAX_BOOST, Math.max(0, Math.round(Number(n) * 100) / 100)) : 1);
    out[id] = { xp: clamp(v.xp ?? 1), coins: clamp(v.coins ?? 1) };
  }
  return out;
}

/**
 * The multipliers for a place, from the most specific id to the least: the channel itself, then its
 * category (or the parent channel of a thread), then that parent's category. Nothing set = x1 / x1.
 */
function boostFor(settings, ids) {
  if (!settings) return { xp: 1, coins: 1 };
  let table = parsedBoosts.get(settings);
  if (!table) {
    table = parseBoosts(settings.channelBoosts);
    if (typeof settings === 'object') parsedBoosts.set(settings, table);
  }
  for (const id of ids || []) if (id && table[id]) return table[id];
  return { xp: 1, coins: 1 };
}

const scale = (value, multiplier) => Math.max(0, Math.round(value * multiplier));

const TRACKS = ['chat', 'voice'];

/**
 * Manual level change by an admin (web panel). mode: 'add' | 'remove' | 'set'.
 * The member lands exactly at the START of the target level (progress inside the level is reset).
 * Total XP always equals chat XP + voice XP, so the difference is taken from chat XP first
 * (and from voice XP if chat XP is not enough). Never below level 0, never above MAX_LEVEL.
 * Returns { level, previousLevel, xp, chatXp, voiceXp }.
 */
function computeLevelAdjust({ xp, chatXp, voiceXp }, mode, amount) {
  const current = levelFromXp(Number(xp) || 0);
  const n = Math.max(0, Math.trunc(Number(amount) || 0));
  const wanted = mode === 'set' ? n : mode === 'remove' ? current - n : current + n;
  const level = Math.min(MAX_LEVEL, Math.max(0, wanted));
  const newXp = totalXpForLevel(level);
  const delta = newXp - (Number(xp) || 0);
  let chat = Number(chatXp) || 0;
  let voice = Number(voiceXp) || 0;
  if (delta >= 0) {
    chat += delta;
  } else {
    const fromChat = Math.min(chat, -delta);
    chat -= fromChat;
    voice = Math.max(0, voice - (-delta - fromChat));
  }
  return { level, previousLevel: current, xp: newXp, chatXp: chat, voiceXp: voice };
}

/**
 * ONE level for everyone: `xp` / `level` are the total of chat XP and voice XP. The two sources
 * are also stored separately (chatXp / voiceXp) so they can have their own settings and a voice
 * leaderboard. Currencies: coins come from activity, crystals are paid for every new level.
 */
function levelsOf(profile) {
  return { total: profile.level };
}

function levelCrystals(previousLevel, level, settings) {
  return Math.max(0, level - previousLevel) * Math.max(0, Number(settings.crystalsPerLevel) || 0);
}

/** Compatibility helper for unsaved profile objects. Live awards use the transactional paths below. */
function applyGain(profile, track, xp, coins, settings) {
  const previousLevel = profile.level;
  const field = track === 'voice' ? 'voiceXp' : 'chatXp';
  profile[field] = Number(profile[field] || 0) + xp;
  profile.xp = Number(profile.xp || 0) + xp;
  profile.level = levelFromXp(profile.xp);
  profile.balance = Number(profile.balance || 0) + coins;

  const crystals = levelCrystals(previousLevel, profile.level, settings);
  profile.crystals = Number(profile.crystals || 0) + crystals;

  return {
    leveledUp: profile.level > previousLevel,
    newLevel: profile.level,
    previousLevel,
    levels: levelsOf(profile),
    gained: xp,
    coins,
    crystals,
    profile
  };
}

function gainResult(row, previousLevel, level, xp, coins, crystals) {
  return {
    leveledUp: level > previousLevel,
    newLevel: level,
    previousLevel,
    levels: { total: level },
    gained: xp,
    coins,
    crystals,
    profile: { ...row, level }
  };
}

/**
 * The level and the crystals for a profile row that already received its XP. The level is worked out from the total XP and written
 * with a separate statement ("only if the stored level is lower"), so two gains at the same moment can never pay the crystals twice.
 */
async function settleLevel(row, xp, coins, settings, transaction) {
  const previousLevel = Number(row.level) || 0;
  const level = levelFromXp(Number(row.xp) || 0);
  let crystals = 0;
  if (level > previousLevel) {
    crystals = levelCrystals(previousLevel, level, settings);
    const rows = await sequelize.query(
      'UPDATE member_profiles SET level = ?, crystals = crystals + ?, updatedAt = ? WHERE guildId = ? AND userId = ? AND level < ? RETURNING *',
      { replacements: [level, crystals, new Date(), row.guildId, row.userId, level], type: QueryTypes.SELECT, transaction }
    );
    if (rows.length) row = rows[0]; else crystals = 0;
  }
  return gainResult(row, previousLevel, level, xp, coins, crystals);
}

/**
 * Gives XP and coins to one member with ONE additive statement (xp = xp + ?), so it never overwrites what another process
 * (the web panel, /pay, the shop) wrote in the meantime. `message: true` also stamps the cooldown and counts the message.
 */
async function addGain(guildId, userId, { track, xp, coins, settings, message = false }) {
  if (!TRACKS.includes(track)) throw new Error(`Unknown track: ${track}`);
  const col = `${track}Xp`;
  return inTransaction(async (transaction) => {
    await ensureProfile(guildId, userId, transaction);
    const now = new Date();
    const rows = await sequelize.query(
      `UPDATE member_profiles SET xp = xp + ?, ${col} = ${col} + ?, balance = balance + ?, updatedAt = ?${message ? ', lastXpAt = ?, messageCount = messageCount + 1' : ''}
       WHERE guildId = ? AND userId = ? RETURNING *`,
      { replacements: [xp, xp, coins, now, ...(message ? [now] : []), guildId, userId], type: QueryTypes.SELECT, transaction }
    );
    const result = await settleLevel(rows[0], xp, coins, settings, transaction);
    // the economy's journal: today's income from chat or voice, and the crystals of a new level (summed per day)
    const ledger = require('./econ/ledger');
    if (coins > 0) await ledger.earn(guildId, userId, track, 'coins', coins, transaction);
    if (result.crystals > 0) await ledger.earn(guildId, userId, 'level', 'crystals', result.crystals, transaction);
    return result;
  });
}

/**
 * Award XP for an eligible message (chat direction). Returns the settled level result,
 * or null if on cooldown / the direction is switched off.
 */
function grantMessageXp(guildId, userId, where = [], member = null) {
  return withLock(`xp:${guildId}:${userId}`, () => grantMessageXpUnlocked(guildId, userId, where, member));
}

// Last time each member got message XP. Most messages fall inside the cooldown, and those are
// answered from memory without touching the database.
const lastXpGrant = new Map();

// `where`: ids of the channel, its category and so on (see boostFor); only used for the bonuses.
// `member` (optional): the guild member, for the role multipliers.
async function grantMessageXpUnlocked(guildId, userId, where = [], member = null) {
  const settings = await getOrCreateSettings(guildId);
  if (!settings.levelingEnabled || !settings.chatEnabled) return null;
  const boost = require('./xpBoosts').totalBoost(settings, boostFor(settings, where), member);
  if (boost.xp === 0 && boost.coins === 0) return null; // a channel or a role that pays nothing

  const memKey = `${guildId}:${userId}`;
  const seen = lastXpGrant.get(memKey);
  if (seen !== undefined && (Date.now() - seen) / 1000 < settings.xpCooldownSeconds) return null;

  const now = Date.now();
  // Memory already knows the last grant and the cooldown is over: no need to read the profile (one query less per message).
  const profile = seen === undefined ? await getOrCreateProfile(guildId, userId) : null;
  if (profile?.lastXpAt) {
    const elapsed = (now - new Date(profile.lastXpAt).getTime()) / 1000;
    if (elapsed < settings.xpCooldownSeconds) {
      lastXpGrant.set(memKey, new Date(profile.lastXpAt).getTime());
      return null;
    }
  }

  const gained = scale(randomInt(settings.xpPerMessageMin, settings.xpPerMessageMax), boost.xp);
  const coins = scale(Math.max(0, Number(settings.chatCoinsPerMessage) || 0), boost.coins);
  const result = await addGain(guildId, userId, { track: 'chat', xp: gained, coins, settings, message: true });
  put(lastXpGrant, memKey, now, 50000);
  return result;
}

/**
 * Award voice XP and coins for one minute in a voice channel (voice direction).
 * `amount` is the XP for that minute; coins come from the server settings.
 */
function grantVoiceXp(guildId, userId, amount, coinMultiplier = 1) {
  return withLock(`xp:${guildId}:${userId}`, async () => {
    const settings = await getOrCreateSettings(guildId);
    const coins = scale(Math.max(0, Number(settings.voiceCoinsPerMinute) || 0), coinMultiplier);
    return addGain(guildId, userId, { track: 'voice', xp: Math.max(0, Number(amount) || 0), coins, settings });
  });
}

/** XP (chat track, no coins) from a quest or a custom command, under the member's lock. */
function grantBonusXp(guildId, userId, xp, settings = null) {
  const amount = Math.max(0, Math.trunc(Number(xp) || 0));
  if (!amount) return Promise.resolve(null);
  return withLock(`xp:${guildId}:${userId}`, async () => addGain(guildId, userId, { track: 'chat', xp: amount, coins: 0, settings: settings || await getOrCreateSettings(guildId) }));
}

/**
 * Voice XP for many members of one server at once (the once-a-minute tick).
 * XP, level changes and journal entries are written in bulk in the same transaction.
 * Same per-member locks as grantVoiceXp, so a message sent at the same moment can't be lost.
 * Returns a map from user ID to the settled level result.
 */
function grantVoiceXpBatch(guildId, userIds, amount, coinMultiplier = 1) {
  const ids = [...new Set(userIds)];
  const results = new Map();
  if (!ids.length) return Promise.resolve(results);
  return withLocks(ids.map((id) => `xp:${guildId}:${id}`), async () => {
    const settings = await getOrCreateSettings(guildId);
    const xp = Math.max(0, Number(amount) || 0);
    const coins = scale(Math.max(0, Number(settings.voiceCoinsPerMinute) || 0), coinMultiplier);
    const now = new Date();
    // ONE statement for the whole group that ADDS to the existing numbers (a new member gets a row): nobody else's change is overwritten.
    const placeholders = ids.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(',');
    await inTransaction(async (transaction) => {
      await sequelize.query(
        `INSERT INTO member_profiles (guildId, userId, xp, voiceXp, balance, createdAt, updatedAt) VALUES ${placeholders}
         ON CONFLICT (guildId, userId) DO UPDATE SET xp = member_profiles.xp + excluded.xp, voiceXp = member_profiles.voiceXp + excluded.voiceXp,
           balance = member_profiles.balance + excluded.balance, updatedAt = excluded.updatedAt`,
        { replacements: ids.flatMap((id) => [guildId, id, xp, xp, coins, now, now]), transaction }
      );
      const rows = await sequelize.query('SELECT * FROM member_profiles WHERE guildId = ? AND userId IN (?)', {
        replacements: [guildId, ids], type: QueryTypes.SELECT, transaction
      });
      const levelUps = [];
      for (const row of rows) {
        const previousLevel = Number(row.level) || 0;
        const level = levelFromXp(Number(row.xp) || 0);
        const crystals = levelCrystals(previousLevel, level, settings);
        results.set(row.userId, gainResult(row, previousLevel, level, xp, coins, 0));
        if (level > previousLevel) levelUps.push([row.userId, level, crystals]);
      }
      const crystalAwards = new Map();
      if (levelUps.length) {
        const updated = await sequelize.query(
          `WITH gains(userId, newLevel, crystals) AS (VALUES ${levelUps.map(() => '(?, ?, ?)').join(',')})
           UPDATE member_profiles SET level = gains.newLevel, crystals = member_profiles.crystals + gains.crystals
           FROM gains WHERE member_profiles.guildId = ? AND member_profiles.userId = gains.userId
             AND member_profiles.level < gains.newLevel RETURNING *`,
          { replacements: [...levelUps.flat(), guildId], type: QueryTypes.SELECT, transaction }
        );
        const crystalsByUser = new Map(levelUps.map(([id, , crystals]) => [id, crystals]));
        for (const row of updated) {
          const result = results.get(row.userId);
          result.profile = row;
          result.crystals = crystalsByUser.get(row.userId);
          crystalAwards.set(row.userId, result.crystals);
        }
      }
      const ledger = require('./econ/ledger');
      if (coins > 0) await ledger.earnMany(guildId, ids, 'voice', 'coins', coins, transaction);
      await ledger.earnAmounts(guildId, crystalAwards, 'level', 'crystals', transaction);
    });
    return results;
  });
}

const TRACK_FIELDS = { total: 'xp', chat: 'chatXp', voice: 'voiceXp' };

async function getLeaderboard(guildId, limit = 10, track = 'total') {
  return MemberProfile.findAll({
    where: { guildId },
    order: [[TRACK_FIELDS[track] || 'xp', 'DESC']],
    limit
  });
}

/** Level numbers of a member for templates ({ member.level.* }): read only when a template asks for them. */
async function levelContext(guildId, userId) {
  const p = await MemberProfile.findOne({ where: { guildId, userId }, raw: true });
  if (!p) return { level: 0, total_xp: 0, current_xp: 0, need_xp: xpForLevel(0), remaining_xp: xpForLevel(0), total_messages: 0, voice_time: 0, rank: null };
  const into = Math.max(0, Number(p.xp) - totalXpForLevel(p.level));
  const need = xpForLevel(p.level);
  const rank = (await MemberProfile.count({ where: { guildId, xp: { [require('sequelize').Op.gt]: p.xp } } })) + 1;
  return { level: p.level, total_xp: Number(p.xp), current_xp: into, need_xp: need, remaining_xp: Math.max(0, need - into), total_messages: Number(p.messageCount || 0), voice_time: Number(p.voiceSeconds || 0), rank, coins: Number(p.balance || 0), crystals: Number(p.crystals || 0) };
}

module.exports = {
  levelContext,
  xpForLevel,
  totalXpForLevel,
  levelFromXp,
  getOrCreateSettings,
  getOrCreateProfile,
  grantMessageXp,
  grantVoiceXp,
  grantVoiceXpBatch,
  grantBonusXp,
  getLeaderboard,
  applyGain,
  parseBoosts,
  boostFor,
  MAX_BOOST,
  computeLevelAdjust,
  MAX_LEVEL,
  levelsOf,
  TRACKS,
  TRACK_FIELDS
};
