// Which invite a member came by: the server's invites are kept in memory with their counts of uses; when someone joins,
// the invites are fetched again and the one whose count went up is his (an invite used up at once disappears — then it is
// the one that was one use short of its limit). The server's own address (vanity URL) is compared the same way.
// Needs «Управлять сервером» to read the invites; without it the answer is null. Joins of one server are looked at one by
// one, so two members joining together do not both get the same invite.
const { PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');

const records = require('../utils/records');
async function save(guildId, s) {
  caches.set(guildId, s);
  await records.set(guildId, 'invites', 'config', { vanity: s.vanity, invites: [...s.invites] }, new Date(Date.now() + 86400000)).catch((e) => logger.warn(e.message));
}
const caches = new Map(); // guildId → { invites: Map(code → info), vanity: uses | null }
const queues = new Map(); // guildId → the promise of the last look

const infoOf = (inv) => ({
  code: inv.code, uses: Number(inv.uses) || 0, maxUses: Number(inv.maxUses) || 0, maxAge: Number(inv.maxAge) || 0,
  inviterId: inv.inviterId || inv.inviter?.id || null, channelId: inv.channelId || inv.channel?.id || null,
  temporary: Boolean(inv.temporary), createdTimestamp: inv.createdTimestamp || null, expiresTimestamp: inv.expiresTimestamp || null
});

const canRead = (guild) => {
  const me = guild?.members?.me;
  return !me || me.permissions.has(PermissionFlagsBits.ManageGuild);
};

async function snapshot(guild) {
  if (!guild?.invites?.fetch || !canRead(guild)) return null;
  const list = await guild.invites.fetch({ cache: false }).catch(() => null);
  if (!list) return null;
  const invites = new Map([...list.values()].map((i) => [i.code, infoOf(i)]));
  let vanity = null;
  if (guild.vanityURLCode) vanity = await guild.fetchVanityData().then((v) => Number(v.uses) || 0).catch(() => null);
  return { invites, vanity };
}

/** Reads the invites of a server into memory (at start, when the bot joins). Never throws. */
async function prime(guild) {
  try {
    const s = await snapshot(guild);
    if (s) await save(guild.id, s);
    if (caches.size > 5000) caches.delete(caches.keys().next().value);
    return Boolean(s);
  } catch (err) { logger.warn(`Invites: ${err.message}`); return false; }
}

/** A new invite: remembered at once (its first use may come in a second). */
function onCreate(invite) {
  const c = invite?.guild?.id && caches.get(invite.guild.id);
  if (c) c.invites.set(invite.code, infoOf(invite));
}
/** A deleted invite: forgotten; what was known about it (who made it, uses) or null. */
function onDelete(invite) {
  const c = invite?.guild?.id && caches.get(invite.guild.id);
  const known = c?.invites.get(invite.code) || null;
  if (c) c.invites.delete(invite.code);
  return known;
}
const known = (guildId, code) => caches.get(guildId)?.invites.get(code) || null;

/** Which invite was used between two snapshots: { code, inviterId, ... } | { vanity: true, code } | null. Pure. */
function diff(before, after, vanityCode = null) {
  if (!before || !after) return null;
  const up = [...after.invites.values()].filter((i) => i.uses > (before.invites.get(i.code)?.uses ?? 0));
  if (up.length === 1) return up[0];
  if (up.length > 1) return null; // several at once: unknown
  if (before.vanity != null && after.vanity != null && after.vanity > before.vanity) return { vanity: true, code: vanityCode };
  // used up at once: gone from the list, and it was one use short of its limit
  const gone = [...before.invites.values()].filter((i) => !after.invites.has(i.code) && i.maxUses && i.uses + 1 >= i.maxUses);
  return gone.length === 1 ? { ...gone[0], uses: gone[0].uses + 1 } : null;
}

/** A member joined: the invite he came by, or null (unknown, no right to read invites). Never throws. */
function usedBy(guild) {
  const prev = queues.get(guild.id) || Promise.resolve();
  const run = prev.then(async () => {
    try {
      let before = caches.get(guild.id);
      if (!before) {
        const saved = await records.get(guild.id, 'invites').catch(() => null);
        if (saved) before = { ...saved, invites: new Map(saved.invites) };
      }
      const after = await snapshot(guild);
      if (!after) return null;
      await save(guild.id, after);
      return diff(before, after, guild.vanityURLCode || null);
    } catch (err) { logger.warn(`Invites: ${err.message}`); return null; }
  });
  queues.set(guild.id, run.catch(() => null));
  return run;
}

const forgetGuild = (guildId) => { caches.delete(guildId); queues.delete(guildId); };

module.exports = { prime, onCreate, onDelete, known, usedBy, diff, forgetGuild, _test: { caches, infoOf } };
