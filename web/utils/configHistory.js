// «Журнал изменений» of the key settings (Master TZ, stage 6): every change made through the panel to the punishments,
// the automod, the look, the mini-games or the access to the panel keeps the whole section before and after it
// (panel_audit.beforeJson / afterJson). The page shows «Было → Стало» field by field; «Восстановить» puts the section back as it
// was before that change — the restore is itself a change in the journal (rollbackOfId), so it can be undone too.
// The panel's own middleware takes the snapshots around each request (web/middleware/panelAudit.js), whatever route saved.
const logger = require('../../bot/utils/logger');

const SECTIONS = {
  mod: { title: 'Наказания', cols: ['modConfig', 'modDmEnabled', 'modRequireReason', 'modWarnExpireDays', 'modEscalateNeedsPerm', 'modWarnThresholds', 'modLogChannelId'] },
  automod: { title: 'Автомодерация', cols: null, prefix: 'automod' }, // every automod* column
  appearance: { title: 'Оформление', cols: ['appearance', 'brandConfig', 'pollConfig', 'levelUpEmbed', 'welcomeCard'] },
  fun: { title: 'Мини-игры', cols: ['funConfig', 'funEnabled'] },
  quests: { title: 'Квесты', cols: ['questConfig'] },
  music: { title: 'Музыка', cols: ['musicConfig'] },
  access: { title: 'Права доступа', cols: ['panelStrict', 'panelAuditChannelId'], rows: true }
};
const KEEP = 300; // config rows kept per server

const db = () => require('../../db');
const colsOf = (key) => {
  const s = SECTIONS[key];
  if (s.cols) return s.cols.filter((c) => c in db().GuildSettings.rawAttributes);
  return Object.keys(db().GuildSettings.rawAttributes).filter((c) => c.startsWith(s.prefix));
};
/** JSON text columns read as objects, so the diff can go into them. */
const value = (v) => {
  if (typeof v === 'string' && /^[[{]/.test(v.trim())) { try { return JSON.parse(v); } catch { return v; } }
  return v instanceof Date ? v.toISOString() : v;
};

/** The state of every tracked section now: { mod: {...}, automod: {...}, … }. */
async function snapshot(guildId) {
  const { GuildSettings, PanelRoleAccess } = db();
  const sections = Object.keys(SECTIONS).map((key) => [key, colsOf(key)]);
  const attributes = [...new Set(sections.flatMap(([, cols]) => cols))];
  const [row, rules] = await Promise.all([
    GuildSettings.findByPk(guildId, { attributes, raw: true }),
    PanelRoleAccess.findAll({
      where: { guildId },
      attributes: ['targetType', 'targetId', 'scopes', 'presetId', 'syncWithPreset'],
      order: [['targetType', 'ASC'], ['targetId', 'ASC']],
      raw: true
    }).catch(() => [])
  ]);
  const out = Object.fromEntries(sections.map(([key, cols]) => [
    key, Object.fromEntries(cols.map((c) => [c, value(row ? row[c] : null)]))
  ]));
  out.access.rules = rules.map((r) => ({ targetType: r.targetType, targetId: r.targetId, scopes: value(r.scopes), presetId: r.presetId || null, syncWithPreset: Boolean(r.syncWithPreset) }));
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Records the sections that changed between two snapshots. Returns the rows written. */
async function recordChanges(guildId, userId, before, after, { rollbackOfId = null, path = '' } = {}) {
  const { PanelAudit } = db();
  const written = [];
  for (const key of Object.keys(SECTIONS)) {
    if (!before?.[key] || !after?.[key] || same(before[key], after[key])) continue;
    const n = diff(before[key], after[key]).length;
    const detail = rollbackOfId ? `${SECTIONS[key].title}: восстановлена прежняя версия` : `${SECTIONS[key].title}: изменено полей — ${n}${path ? ` (${path})` : ''}`;
    written.push(await PanelAudit.create({ guildId, userId, action: rollbackOfId ? 'config.restore' : 'config', detail: detail.slice(0, 500), targetSection: key,
      beforeJson: JSON.stringify(before[key]), afterJson: JSON.stringify(after[key]), rollbackOfId }));
  }
  if (written.length) prune(guildId).catch(() => {});
  return written;
}
async function prune(guildId) {
  const { PanelAudit } = db();
  const { Op } = require('sequelize');
  const old = await PanelAudit.findAll({ where: { guildId, targetSection: { [Op.ne]: null } }, order: [['id', 'DESC']], offset: KEEP, attributes: ['id'], raw: true });
  if (old.length) await PanelAudit.destroy({ where: { id: old.map((r) => r.id) } });
}

/** The changed fields: [{ path: 'funConfig.pvpMoveSec', before, after }] (arrays are compared whole). */
function diff(a, b, base = '') {
  const out = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const x = a ? a[k] : undefined; const y = b ? b[k] : undefined;
    const path = base ? `${base}.${k}` : k;
    if (same(x, y)) continue;
    const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
    if (obj(x) && obj(y)) out.push(...diff(x, y, path));
    else out.push({ path, before: x === undefined ? null : x, after: y === undefined ? null : y });
  }
  return out;
}
const show = (v) => {
  if (v === null || v === undefined || v === '') return '—';
  if (v === true) return 'вкл.'; if (v === false) return 'выкл.';
  const t = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return t.length > 160 ? `${t.slice(0, 159)}…` : t;
};

/** Puts a section back as it is in `state` (the «before» of an entry). */
async function apply(guildId, key, state) {
  const { GuildSettings, PanelRoleAccess, inTransaction } = db();
  const s = SECTIONS[key];
  if (!s || !state || typeof state !== 'object') throw new Error('unknown section');
  await inTransaction(async (t) => {
    const row = await GuildSettings.findByPk(guildId, { transaction: t });
    if (!row) throw new Error('no settings');
    for (const c of colsOf(key)) {
      if (!(c in state)) continue;
      const v = state[c];
      row[c] = v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
    }
    await row.save({ transaction: t });
    if (s.rows && Array.isArray(state.rules)) {
      await PanelRoleAccess.destroy({ where: { guildId }, transaction: t });
      for (const r of state.rules) {
        await PanelRoleAccess.create({ guildId, targetType: r.targetType, targetId: r.targetId, scopes: JSON.stringify(r.scopes || []), presetId: r.presetId, syncWithPreset: Boolean(r.syncWithPreset) }, { transaction: t });
      }
    }
  });
  try { require('../../bot/modules/branding').forget(guildId); } catch { /* the cache of the look */ }
}

/** Restores the state before an entry; the restore is written to the journal by the middleware around the request. */
async function restore(guildId, entryId, access) {
  if (!access?.full) return { ok: false, denied: true };
  const { PanelAudit } = db();
  const e = await PanelAudit.findOne({ where: { id: entryId, guildId } });
  if (!e || !e.targetSection || !e.beforeJson) return { ok: false, why: 'Эта запись не хранит прежнюю версию.' };
  if (e.targetSection === 'access' && !require('./access').canStrict(access)) return { ok: false, denied: true };
  let state;
  try { state = JSON.parse(e.beforeJson); } catch { return { ok: false, why: 'Прежняя версия повреждена.' }; }
  await apply(guildId, e.targetSection, state);
  if (e.targetSection === 'access') require('./access').forgetGuild(guildId);
  logger.info(`Config ${e.targetSection} of ${guildId} restored to before #${e.id}`);
  return { ok: true, section: e.targetSection };
}

module.exports = { SECTIONS, snapshot, recordChanges, diff, show, apply, restore, colsOf };
