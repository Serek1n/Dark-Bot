const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const access = require('../../utils/access');
const audit = require('../../utils/audit');

// ---- A server's own presets («+ Создать пресет»): a named set of values of one form, kept in GuildPreset ----
// The page saves what its form holds now (payload: { field: value, __lists: { list: [rows] } }); applying it fills the
// form again on the page, nothing is saved until «Сохранить». Every answer is JSON: the page never reloads.
const router = express.Router();
const MAX_PER_SCOPE = 50;
const MAX_PAYLOAD = 64 * 1024;
// who may keep the presets of a form: the same right as saving that form
const RIGHT = { mod_auto: 'moderation.act', mod_reasons: 'moderation.act', automod: 'settings.core', economy: 'economy.manage', appearance: 'settings.core', access_role: 'access.manage' };

const shape = (p) => ({ id: p.id, scope: p.scope, name: p.name, description: p.description || '', payload: parse(p.payloadJson), sortOrder: p.sortOrder, createdBy: p.createdBy, updatedAt: p.updatedAt });
function parse(s) { try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } }
const fail = (res, status, error, fieldErrors) => res.status(status).json({ ok: false, error, code: status === 403 ? 'forbidden' : status === 404 ? 'not_found' : 'invalid', ...(fieldErrors ? { fieldErrors } : {}) });

/** The scope of the request, when this person may use it; otherwise the answer is already sent. */
function scopeOf(req, res, scope) {
  if (!RIGHT[scope]) { fail(res, 422, 'Неизвестный раздел пресетов.'); return null; }
  if (!access.allows(req.access, [RIGHT[scope]])) { fail(res, 403, `Нет права «${access.SCOPE_TITLE[RIGHT[scope]]}» в панели этого сервера.`); return null; }
  return scope;
}
/** The payload from the form (a JSON string), checked; a text of the error otherwise. */
function payloadOf(raw, scope) {
  const s = typeof raw === 'string' ? raw : JSON.stringify(raw || {});
  if (s.length > MAX_PAYLOAD) return { error: 'Пресет слишком большой: уберите часть записей.' };
  let v; try { v = JSON.parse(s); } catch { return { error: 'Не удалось прочитать значения формы.' }; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'Не удалось прочитать значения формы.' };
  if (scope === 'access_role') {
    const scopes = [...new Set([].concat(v.scopes || []).map(String).filter((k) => access.SCOPE_KEYS.includes(k)))];
    if (!scopes.length) return { error: 'Отметьте хотя бы одно право.' };
    return { value: { scopes } };
  }
  if (!Object.keys(v).length) return { error: 'В форме нет значений для пресета.' };
  return { value: v };
}
function nameOf(raw) {
  const name = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!name) return { error: 'Укажите название пресета.' };
  if (name.length > 64) return { error: 'Название — до 64 символов.' };
  return { value: name };
}

/**
 * A role preset changed: the roles that follow it (syncWithPreset) get its rights. Returns how many entries changed.
 * The escalation guard applies as for a manual change: an entry this person may not edit stays as it was.
 */
async function syncRoles(req, preset, scopes) {
  const { PanelRoleAccess } = require('../../../db');
  const rows = await PanelRoleAccess.findAll({ where: { guildId: preset.guildId, presetId: 'custom:' + preset.id, syncWithPreset: true } });
  let roles = null; let n = 0; const skipped = [];
  for (const row of rows) {
    if (!roles && row.targetType === 'role') roles = await require('../../discordApi').getGuildRoles(preset.guildId).catch(() => []);
    const role = row.targetType === 'role' ? (roles || []).find((r) => r.id === row.targetId) : null;
    const ok = access.mayEdit({ ...req.access, userId: req.user.id }, { type: row.targetType, id: row.targetId, position: role?.position, scopes, old: access.parseScopes(row.scopes) });
    if (!ok.ok) { skipped.push(row.targetId); continue; }
    row.scopes = JSON.stringify(scopes); row.updatedBy = req.user.id; await row.save(); n += 1;
  }
  if (n) access.forgetGuild(preset.guildId);
  return { synced: n, skipped: skipped.length };
}

router.get('/:guildId/presets', ensureGuildAccess, async (req, res) => {
  const scope = scopeOf(req, res, String(req.query.scope || '')); if (!scope) return;
  const { GuildPreset } = require('../../../db');
  const rows = await GuildPreset.findAll({ where: { guildId: req.params.guildId, scope }, order: [['sortOrder', 'ASC'], ['id', 'ASC']] });
  res.json({ ok: true, presets: rows.map(shape) });
});

router.post('/:guildId/presets', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const scope = scopeOf(req, res, String(req.body.scope || '')); if (!scope) return;
  const { GuildPreset } = require('../../../db');
  const name = nameOf(req.body.name);
  const payload = payloadOf(req.body.payload, scope);
  const fieldErrors = {};
  if (name.error) fieldErrors.name = name.error;
  if (payload.error) return fail(res, 422, payload.error, fieldErrors);
  if (name.value && await GuildPreset.findOne({ where: { guildId, scope, name: name.value } })) fieldErrors.name = 'Пресет с таким названием уже есть.';
  if (Object.keys(fieldErrors).length) return fail(res, 422, fieldErrors.name, fieldErrors);
  const count = await GuildPreset.count({ where: { guildId, scope } });
  if (count >= MAX_PER_SCOPE) return fail(res, 422, `Не больше ${MAX_PER_SCOPE} своих пресетов в одном разделе.`);
  const p = await GuildPreset.create({ guildId, scope, name: name.value, description: String(req.body.description || '').trim().slice(0, 200) || null, payloadJson: JSON.stringify(payload.value), sortOrder: count, createdBy: req.user.id });
  await audit.record(guildId, req.user.id, 'preset.save', `создал пресет «${p.name}»`).catch(() => {});
  res.json({ ok: true, message: `Пресет «${p.name}» создан`, preset: shape(p) });
});

/** Rename, describe, or take the form's current values (payload). A role preset then offers its roles the new rights. */
router.post('/:guildId/presets/:id(\\d+)', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { GuildPreset } = require('../../../db');
  const p = await GuildPreset.findOne({ where: { id: Number(req.params.id), guildId } });
  if (!p) return fail(res, 404, 'Такого пресета уже нет: обновите страницу.');
  if (!scopeOf(req, res, p.scope)) return;
  const what = [];
  if ('name' in req.body) {
    const name = nameOf(req.body.name);
    if (name.error) return fail(res, 422, name.error, { name: name.error });
    if (name.value !== p.name) {
      if (await GuildPreset.findOne({ where: { guildId, scope: p.scope, name: name.value } })) return fail(res, 422, 'Пресет с таким названием уже есть.', { name: 'Пресет с таким названием уже есть.' });
      what.push(`переименовал «${p.name}» в «${name.value}»`); p.name = name.value;
    }
  }
  if ('description' in req.body) p.description = String(req.body.description || '').trim().slice(0, 200) || null;
  let sync = null;
  if ('payload' in req.body) {
    const payload = payloadOf(req.body.payload, p.scope);
    if (payload.error) return fail(res, 422, payload.error);
    p.payloadJson = JSON.stringify(payload.value); what.push(`обновил пресет «${p.name}»`);
    if (p.scope === 'access_role' && req.body.sync === '1') sync = payload.value.scopes;
  }
  await p.save();
  const out = sync ? await syncRoles(req, p, sync) : null;
  if (what.length) await audit.record(guildId, req.user.id, 'preset.save', what.join('; ') + (out?.synced ? `, роли обновлены: ${out.synced}` : '')).catch(() => {});
  res.json({ ok: true, message: out ? `Пресет обновлён, ролей обновлено: ${out.synced}${out.skipped ? `, пропущено: ${out.skipped}` : ''}` : 'Пресет сохранён', preset: shape(p), ...(out || {}) });
});

router.post('/:guildId/presets/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { GuildPreset, PanelRoleAccess } = require('../../../db');
  const p = await GuildPreset.findOne({ where: { id: Number(req.params.id), guildId } });
  if (!p) return fail(res, 404, 'Такого пресета уже нет: обновите страницу.');
  if (!scopeOf(req, res, p.scope)) return;
  await p.destroy();
  // the roles keep their rights; they no longer follow a preset that is gone
  if (p.scope === 'access_role') await PanelRoleAccess.update({ presetId: null, syncWithPreset: false }, { where: { guildId, presetId: 'custom:' + p.id } });
  await audit.record(guildId, req.user.id, 'preset.delete', `удалил пресет «${p.name}»`).catch(() => {});
  res.json({ ok: true, message: `Пресет «${p.name}» удалён` });
});

/** A new order of the presets of one scope: ids = "3,1,2". */
router.post('/:guildId/presets/reorder', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const scope = scopeOf(req, res, String(req.body.scope || '')); if (!scope) return;
  const { GuildPreset } = require('../../../db');
  const ids = String(req.body.ids || '').split(',').map(Number).filter(Boolean);
  const rows = await GuildPreset.findAll({ where: { guildId, scope } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const order = [...ids.filter((id) => byId.has(id)), ...rows.map((r) => r.id).filter((id) => !ids.includes(id))];
  for (let i = 0; i < order.length; i++) { const r = byId.get(order[i]); if (r.sortOrder !== i) { r.sortOrder = i; await r.save(); } }
  res.json({ ok: true, message: 'Порядок сохранён' });
});

module.exports = router;
module.exports.RIGHT = RIGHT;
module.exports.syncRoles = syncRoles;
