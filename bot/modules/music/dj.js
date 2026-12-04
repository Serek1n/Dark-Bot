// The DJ role and the vote to skip («Музыка» in the panel → musicConfig).
//   DJ: a member with the DJ role, or with «Manage Server» / «Move Members», or who is alone with the bot in the channel.
//   «Только DJ»: skip, stop, volume, repeat, shuffle and the queue's menus are for DJs; the others vote to skip.
//   Vote to skip: the one who asked for the track, or a DJ, skips at once; anyone else adds a vote, and the track is skipped
//   when the votes reach the server's share of the listeners (rounded up). Votes belong to the track that plays.
const { PermissionFlagsBits: P } = require('discord.js');
const mc = require('../../utils/moduleConfig');

const cfgOf = (settings) => mc.read(settings, 'music');

function isDj(member, settings, queue = null) {
  if (!member) return false;
  const cfg = cfgOf(settings);
  if (cfg.djRoleId && member.roles?.cache?.has?.(cfg.djRoleId)) return true;
  const perms = member.permissions;
  if (perms?.has?.(P.ManageGuild) || perms?.has?.(P.MoveMembers) || perms?.has?.(P.Administrator)) return true;
  const people = queue?.listeners?.();
  return people !== null && people !== undefined && people <= 1; // alone with the bot
}

/** May this member use a control (other than the vote)? */
function canControl(member, settings, queue) {
  return !cfgOf(settings).djOnly || isDj(member, settings, queue);
}

const keyOfTrack = (t) => String(t?.url || t?.query || t?.title || '');

/**
 * A press of «skip»: { skip: true } when it skips now (the caller skips), { skip: false, votes, needed } after a vote,
 * or { refused: true } when only DJs may skip and voting is off. The votes are kept on the queue, for the track that plays.
 */
function decideSkip(queue, member, settings) {
  const cfg = cfgOf(settings);
  const now = queue.playing;
  const forced = isDj(member, settings, queue) || Boolean(now && member && String(now.requestedBy) === String(member.id));
  if (forced || !cfg.voteSkip) {
    if (!forced && cfg.djOnly) return { refused: true };
    queue._votes = null;
    return { skip: true };
  }
  const key = keyOfTrack(now);
  if (!queue._votes || queue._votes.key !== key) queue._votes = { key, users: new Set() };
  queue._votes.users.add(String(member.id));
  const people = Math.max(1, queue.listeners?.() || 1);
  const needed = Math.max(1, Math.ceil((people * cfg.voteSkipPct) / 100));
  const votes = queue._votes.users.size;
  if (votes >= needed) { queue._votes = null; return { skip: true, votes, needed }; }
  return { skip: false, votes, needed };
}

/** The text of a vote that did not skip yet. */
const voteText = (r) => `🗳 Голос за пропуск: ${r.votes} из ${r.needed}.`;
const DJ_ONLY = 'Управлять музыкой на этом сервере может DJ: роль DJ или право «Управлять сервером». Остальные голосуют за пропуск.';

module.exports = { isDj, canControl, decideSkip, voteText, DJ_ONLY, cfgOf };
