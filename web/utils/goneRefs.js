/**
 * { field: { id, kind } } of the saved channels and roles a page must keep in its lists (js/ui-select.js adds them as a
 * chosen option, so saving the form does not drop them):
 *   - the lists came from Discord: only the ones the server no longer has («Удалённый канал / роль»);
 *   - the lists did not come (Discord did not answer): every saved one, marked `unknown` — nothing is known to be gone,
 *     but a list without the saved value would otherwise save «не выбрано» over it.
 * Read from the columns of GuildSettings (…ChannelId, …RoleId) and from the module settings (bot/utils/moduleConfig.js,
 * fields of type id named …ChannelId / …RoleId; their names are unique across the modules, so the field name is enough).
 */
function savedRefs(settings) {
  const out = {};
  const values = settings.dataValues || settings;
  const put = (k, v) => {
    if (typeof v !== 'string' || !/^\d{15,25}$/.test(v)) return;
    if (/ChannelId$/.test(k)) out[k] = { id: v, kind: 'channel' };
    else if (/RoleId$/.test(k)) out[k] = { id: v, kind: 'role' };
  };
  for (const [k, v] of Object.entries(values)) put(k, v);
  try {
    const mc = require('../../bot/utils/moduleConfig');
    for (const [key, spec] of Object.entries(mc.SPECS)) {
      const ids = Object.entries(spec.fields || {}).filter(([, f]) => f.type === 'id').map(([k]) => k);
      if (!ids.length) continue;
      const cfg = mc.read(settings, key);
      for (const k of ids) put(k, cfg[k]);
    }
  } catch (_) { /* the columns are enough */ }
  return out;
}

function goneRefs(settings, channels, roles) {
  const refs = savedRefs(settings);
  const known = channels && channels.length && roles && roles.length;
  if (!known) {
    for (const r of Object.values(refs)) r.unknown = true;
    return refs;
  }
  const ch = new Set(channels.map((c) => c.id)); const ro = new Set(roles.map((r) => r.id));
  const out = {};
  for (const [k, r] of Object.entries(refs)) if (!(r.kind === 'channel' ? ch : ro).has(r.id)) out[k] = r;
  return out;
}

module.exports = goneRefs;
