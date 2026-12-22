// A per-server cache (Map guildId -> …) kept fresh by the model's hooks: a change of one server's rows drops only that
// server's entry. Before, a save of any server emptied the whole cache, so one busy server made all the others read
// their rows from the database again. When the server can't be told (a bulk change without one plain guildId in its
// `where`), the whole cache is dropped, as before.
const idOf = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);

/** The servers a hook's first argument touches, or null when it can't be told. */
function guildsOf(first) {
  if (!first || typeof first !== 'object') return null;
  let ids;
  // afterBulkCreate gives the rows, afterUpsert — [row, created]
  if (Array.isArray(first)) ids = first.filter((r) => r && typeof r === 'object').map((r) => idOf(r.guildId));
  // a row is told by its dataValues, not by a missing `where`: every Sequelize row has a method where()
  else if (first.dataValues) ids = [idOf(first.guildId)];
  else ids = [idOf(first.where?.guildId)]; // afterBulkUpdate / afterBulkDestroy give the options
  return ids.length && ids.every(Boolean) ? ids : null;
}

/** The hooks of `Model` drop the changed servers from `cache` (a Map keyed by guildId). */
function dropOnChange(Model, hooks, cache) {
  for (const h of hooks) {
    Model.addHook(h, (first) => {
      const ids = guildsOf(first);
      if (ids) ids.forEach((id) => cache.delete(id)); else cache.clear();
    });
  }
}

module.exports = { dropOnChange, guildsOf };
