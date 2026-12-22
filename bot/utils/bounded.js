// A bound for a Map/Set of cooldowns and limits. Such a map used to be emptied whole when it grew too big, and in that
// moment every cooldown and hourly limit was forgotten for everyone. Now only the oldest tenth goes.

/** Writes `key` as the newest one and keeps `m` within `max` entries: beyond it the oldest go, down to 90 % of `max`. */
function put(m, key, value, max) {
  m.delete(key); // a Map keeps the place of a key that is only overwritten: written anew it becomes the newest
  if (m instanceof Set) m.add(key); else m.set(key, value);
  if (m.size <= max) return;
  let drop = m.size - Math.floor(max * 0.9);
  for (const k of m.keys()) { if (drop-- <= 0) break; m.delete(k); }
}

module.exports = { put };
