// «Базовые настройки» → «Перенос настроек»: the server's settings as a file, loaded on another server with its
// channels and roles matched by name (an ID that this server has stays; a name found here takes its ID; the rest is
// left out and named in the result), and a module reset to its defaults.
// Format dark-settings/2 (JSON or YAML) also carries the server's own lists — custom commands and rules, scripts,
// achievements, roles for levels, shop items, panel access — merged by their natural key (a list item of the file
// updates the item of the same name here or is added; nothing here is deleted, so members keep what they earned).
// Files of dark-settings/1 load as before. Loading always shows what would change first (a dry run).
const { permitted, mayLoad } = require('./portableFields');
const SNOW = /^\d{15,25}$/;
// never carried over: who the server is, its money and seasons, secrets, the IDs of messages posted on that server
const SKIP = /^(guildId|createdAt|updatedAt|treasury|seasonNumber|seasonStartedAt|logWebhookId|logWebhookToken)$|Token$|Secret$|MessageId$/;
const JSON_COLUMNS = [...Object.values(require('../../bot/utils/moduleConfig').SPECS).map((s) => s.column),
  'moduleScope', 'appearance', 'botEvents', 'channelLanguages', 'tempVoiceTriggerAccess', 'tempVoiceAllowRoles', 'tempVoiceDenyRoles', 'tempVoiceTriggers'];

// The server's own lists in a file of dark-settings/2: the model, who may load it (the panel scope), the fields carried,
// which of them hold JSON text (carried as objects, so a YAML file reads well) and the key an item is matched by.
const COLLECTIONS = [
  { key: 'customCommands', model: 'CustomCommand', title: 'Свои команды и правила', scope: 'settings.core', match: ['trigger'],
    fields: ['trigger', 'response', 'embed', 'kind', 'conditionsJson', 'actionsJson', 'cooldownSec', 'enabled'], json: ['embed', 'conditionsJson', 'actionsJson'], fill: { createdBy: 'by', updatedBy: 'by' } },
  { key: 'scripts', model: 'GuildScript', title: 'Скрипты', scope: 'settings.core', match: ['name'],
    fields: ['name', 'trigger', 'key', 'channelId', 'code', 'blocks', 'personaName', 'personaAvatar', 'enabled'], json: ['blocks'], fill: { updatedBy: 'by' } },
  { key: 'achievements', model: 'Achievement', title: 'Достижения', scope: 'leveling.manage', match: ['name'],
    fields: ['name', 'description', 'emoji', 'imageUrl', 'category', 'rarity', 'condType', 'condValue', 'condRoleId', 'rewardCoins', 'rewardCrystals', 'rewardRoleId', 'enabled', 'hidden'], json: [], fill: { createdBy: 'by' } },
  { key: 'levelRoles', model: 'LevelRole', title: 'Роли за уровни', scope: 'leveling.manage', match: ['level', 'track', 'roleId'], fields: ['level', 'roleId', 'track', 'keep'], json: [] },
  { key: 'shopItems', model: 'ShopItem', title: 'Товары магазина', scope: 'shop.manage', match: ['name'],
    fields: ['name', 'description', 'price', 'currency', 'type', 'roleId', 'stock', 'minLevel', 'durationSeconds', 'deliveryMessage', 'oncePerUser', 'enabled'], json: [] },
  // who may do what in the panel: only someone with full access loads it
  { key: 'panelAccess', model: 'PanelRoleAccess', title: 'Права в панели', scope: 'full', match: ['targetType', 'targetId'], fields: ['targetType', 'targetId', 'scopes', 'presetId', 'syncWithPreset'], json: ['scopes'], fill: { updatedBy: 'by' } }
];
const MAX_ITEMS = 500; // per list of a file
const parseText = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };

/** The server's lists for the file: { key: [items] }. */
async function exportCollections(db, guildId, access) {
  const out = {};
  for (const c of COLLECTIONS) {
    if (!mayLoad(access, c.scope)) continue;
    const rows = await db[c.model].findAll({ where: { guildId }, order: [['id', 'ASC']], limit: MAX_ITEMS, raw: true });
    out[c.key] = rows.map((r) => Object.fromEntries(c.fields.map((f) => [f, c.json.includes(f) ? parseText(r[f]) : r[f]])));
  }
  return out;
}

/** A file's text (JSON or YAML) as an object. Throws a user error when it is neither. */
function parseFile(text) {
  const raw = String(text || '');
  if (Buffer.byteLength(raw, 'utf8') > 2 * 1024 * 1024) throw Object.assign(new Error('Файл больше 2 МБ.'), { user: true, status: 413 });
  try { return JSON.parse(raw); } catch { /* not JSON: YAML */ }
  try {
    // the default schema of js-yaml 4 makes plain data only (no functions, no custom tags)
    const v = require('js-yaml').load(raw, { json: true });
    if (v && typeof v === 'object') return v;
  } catch { /* neither */ }
  throw Object.assign(new Error('Это не файл настроек Dark.'), { user: true });
}
const FORMATS = ['dark-settings/1', 'dark-settings/2'];

/** The file: { format, exportedAt, guild, settings, collections (v2), names: { channels, roles } }. */
function exportSettings(settings, { access, guild, channels = [], roles = [], collections = null }) {
  const out = {};
  const values = settings.dataValues || settings;
  for (const [k, v] of Object.entries(values)) if (permitted(access, k) && !SKIP.test(k)) out[k] = v;
  for (const c of JSON_COLUMNS) if (typeof out[c] === 'string') { try { out[c] = JSON.parse(out[c]); } catch { /* left as text */ } }
  // IDs of messages inside the configs belong to the old server
  if (out.ticketConfig && typeof out.ticketConfig === 'object') { out.ticketConfig = { ...out.ticketConfig }; delete out.ticketConfig.panelMessageId; }
  return {
    format: collections ? 'dark-settings/2' : 'dark-settings/1', exportedAt: new Date().toISOString(), guild: guild ? { id: guild.id, name: guild.name } : null, settings: out,
    ...(collections ? { collections } : {}),
    names: { channels: Object.fromEntries(channels.map((c) => [c.id, { n: c.name, t: c.type }])), roles: Object.fromEntries(roles.map((r) => [r.id, r.name])) }
  };
}

/**
 * The values of a file for this server: { values, report: { kept, mapped, dropped: [{ field, id, name }] } }.
 * attributes: the model's columns (unknown keys of the file are left out); channels, roles: this server's.
 */
function importSettings(file, { access, attributes, channels = [], roles = [], map = null }) {
  if (!file || typeof file !== 'object' || !FORMATS.includes(file.format) || !file.settings || typeof file.settings !== 'object') throw Object.assign(new Error('Это не файл настроек Dark.'), { user: true });
  const names = file.names || { channels: {}, roles: {} };
  const here = { ch: new Set(channels.map((c) => c.id)), ro: new Set(roles.map((r) => r.id)) };
  const report = { kept: 0, mapped: 0, dropped: [] };
  const byName = (id) => {
    const c = names.channels?.[id];
    if (c) { const m = channels.find((x) => x.name === c.n && (c.t === undefined || x.type === c.t)); return m ? m.id : null; }
    const r = names.roles?.[id];
    if (r) { const m = roles.find((x) => x.name === r); return m ? m.id : null; }
    return null;
  };
  const fix = (id, field) => {
    if (here.ch.has(id) || here.ro.has(id)) { report.kept++; return id; }
    // chosen by a person on the matching step: a channel or a role of this server, or '' — left out
    if (map && Object.prototype.hasOwnProperty.call(map, id)) {
      const to = String(map[id] || '');
      if (to && (here.ch.has(to) || here.ro.has(to))) { report.mapped++; return to; }
      report.dropped.push({ field, id, name: names.channels?.[id]?.n || names.roles?.[id] || '' });
      return null;
    }
    const m = byName(id);
    if (m) { report.mapped++; return m; }
    // an ID that is not a channel or a role of the old server (a member on a blacklist): kept as it is
    if (!names.channels?.[id] && !names.roles?.[id]) return id;
    report.dropped.push({ field, id, name: names.channels?.[id]?.n || names.roles?.[id] || '' });
    return null;
  };
  const walk = (v, field) => {
    if (typeof v === 'string' && SNOW.test(v)) return fix(v, field);
    if (Array.isArray(v)) return v.map((x) => walk(x, field)).filter((x) => x !== null);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, `${field}.${k}`)]));
    return v;
  };
  const values = {};
  for (const [k, v] of Object.entries(file.settings)) {
    if (!permitted(access, k) || SKIP.test(k) || !Object.hasOwn(attributes, k)) continue;
    let x = walk(JSON_COLUMNS.includes(k) ? parseText(v) : v, k);
    // the language of channels is keyed by the channel: its keys are matched like values
    if (k === 'channelLanguages') {
      const obj = typeof v === 'string' ? parseText(v) : v;
      x = Object.fromEntries(Object.entries(obj && typeof obj === 'object' ? obj : {}).map(([id, lang]) => [SNOW.test(id) ? fix(id, k) : null, lang]).filter(([id]) => id));
    }
    if (JSON_COLUMNS.includes(k) && x && typeof x === 'object') x = JSON.stringify(x);
    values[k] = x;
  }
  // dark-settings/2: the lists, their IDs matched the same way; unknown fields left out
  const collections = {};
  if (file.format === 'dark-settings/2' && file.collections && typeof file.collections === 'object') {
    for (const c of COLLECTIONS) {
      const list = file.collections[c.key];
      if (!Array.isArray(list)) continue;
      if (!mayLoad(access, c.scope)) { collections[c.key] = []; continue; }
      collections[c.key] = list.slice(0, MAX_ITEMS).filter((it) => it && typeof it === 'object').map((it) => {
        const o = {};
        for (const f of c.fields) {
          if (it[f] === undefined) continue;
          let x = c.json.includes(f) ? walk(typeof it[f] === 'string' ? parseText(it[f]) : it[f], `${c.key}.${f}`) : walk(it[f], `${c.key}.${f}`);
          if (c.json.includes(f) && x !== null && typeof x === 'object') x = JSON.stringify(x);
          o[f] = x;
        }
        if (c.key === 'panelAccess' && /^custom:/.test(String(o.presetId || ''))) { o.presetId = null; o.syncWithPreset = false; } // a set of the old server
        return o;
      }).filter((o) => c.match.every((m) => o[m] !== undefined && o[m] !== null && o[m] !== ''));
    }
  }
  return { values, collections, report };
}

const short = (v) => { const t = v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v); return t.length > 80 ? `${t.slice(0, 77)}…` : t; };
const keyOf = (c, o) => c.match.map((m) => String(o[m])).join('\u0001');

/**
 * The dry run: what loading would change, nothing written. settings — the row now; lists — { key: [rows now] }.
 * Returns { settings: [{ field, before, after }], collections: [{ key, title, scope, added, changed, same }] }.
 */
function plan(result, settings, lists = {}) {
  const now = settings.dataValues || settings;
  const changes = [];
  for (const [k, v] of Object.entries(result.values)) {
    const a = now[k]; const same = (a === null || a === undefined ? '' : typeof a === 'object' ? JSON.stringify(a) : String(a)) === (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    if (!same) changes.push({ field: k, before: short(a), after: short(v) });
  }
  const collections = [];
  for (const c of COLLECTIONS) {
    const items = result.collections[c.key];
    if (!items) continue;
    const here = new Map((lists[c.key] || []).map((r) => [keyOf(c, r), r]));
    let added = 0; let changed = 0; let same = 0;
    for (const it of items) {
      const r = here.get(keyOf(c, it));
      if (!r) { added++; continue; }
      if (c.fields.some((f) => it[f] !== undefined && String(it[f] ?? '') !== String(r[f] ?? ''))) changed++; else same++;
    }
    collections.push({ key: c.key, title: c.title, scope: c.scope, added, changed, same, total: items.length });
  }
  return { settings: changes, collections };
}

function requireAllowed(ids, guard) {
  for (const id of ids) {
    if (id == null || id === '') continue;
    if (typeof id !== 'string' || !SNOW.test(id) || guard.check(id)) {
      throw Object.assign(new Error('Недоступная роль'), { importError: 'rolenotallowed' });
    }
  }
}

function checkSettingsRoles(values, guard) {
  const mc = require('../../bot/utils/moduleConfig');
  const mod = mc.read(values, 'mod');
  requireAllowed([values.autoRoleId, mc.read(values, 'onboard').passRoleId,
    mod.muteRoleId, mod.quarantineRoleId, ...mod.restrictRoles.map((p) => p.roleId),
    ...mod.punishRoles.map((p) => p.roleId), ...mod.ladder.map((p) => p.roleId)], guard);
}

function checkItem(key, item, guard) {
  if (key === 'customCommands') {
    const cc = require('../../bot/modules/customCommands');
    requireAllowed(cc.roleActions(cc.actionsOf(item.actionsJson, item.kind)), guard);
  } else if (key === 'scripts') {
    const problem = guard.checkScript(item);
    if (problem) throw Object.assign(new Error(problem), { importError: 'invalid' });
  } else if (key === 'achievements') requireAllowed([item.rewardRoleId], guard);
  else if (key === 'shopItems' || key === 'levelRoles') requireAllowed([item.roleId], guard);
}

/** Loads the chosen lists: an item updates the one with the same key or is added. Returns { key: { added, changed } }. */
async function applyCollections(db, guildId, result, keys, by, t, guard, access) {
  const done = {};
  for (const c of COLLECTIONS) {
    if (!keys.includes(c.key) || !result.collections[c.key]) continue;
    const Model = db[c.model];
    const rows = await Model.findAll({ where: { guildId }, transaction: t });
    const here = new Map(rows.map((r) => [keyOf(c, r), r]));
    const d = { added: 0, changed: 0 };
    for (const it of result.collections[c.key]) {
      const fill = Object.fromEntries(Object.entries(c.fill || {}).map(([f]) => [f, by]));
      const r = here.get(keyOf(c, it));
      // Validate the effective item: a partial update can retain a role or code from the old row.
      const effective = { ...r?.dataValues, ...it };
      if (c.key === 'achievements' && (effective.rewardCoins || effective.rewardCrystals || r?.rewardCoins || r?.rewardCrystals)
          && !mayLoad(access, 'economy.manage')) {
        throw Object.assign(new Error('Недостаточно прав.'), { requiredScope: 'economy.manage' });
      }
      checkItem(c.key, effective, guard);
      if (r) {
        // A toggle or partial file must never lend another person's code the importer's permissions.
        const edited = c.key === 'scripts' ? Object.hasOwn(it, 'code') : c.key !== 'customCommands' || Object.hasOwn(it, 'actionsJson');
        r.set({ ...it, ...(fill.updatedBy && edited ? { updatedBy: by } : {}) });
        if (r.changed()) { await r.save({ transaction: t }); d.changed++; }
      } else {
        const created = await Model.create({ ...it, ...fill, guildId }, { transaction: t });
        here.set(keyOf(c, it), created);
        d.added++;
      }
    }
    done[c.key] = d;
  }
  return done;
}

/**
 * What of a file this server has no match for: [{ id, kind: 'channel' | 'role', name, type, fields, guess }] — for the matching
 * step of the import, where a person picks this server's channel or role for each (guess: the same name in any case).
 */
function unresolved(file, { access, attributes, channels = [], roles = [] }) {
  const { report } = importSettings(file, { access, attributes, channels, roles });
  const names = file.names || { channels: {}, roles: {} };
  const by = new Map();
  for (const d of report.dropped) {
    const o = by.get(d.id) || { id: d.id, kind: names.channels?.[d.id] ? 'channel' : 'role', name: d.name, type: names.channels?.[d.id]?.t, fields: [] };
    if (!o.fields.includes(d.field.split('.')[0])) o.fields.push(d.field.split('.')[0]);
    by.set(d.id, o);
  }
  const low = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  for (const o of by.values()) {
    const pool = o.kind === 'channel' ? channels.filter((c) => o.type === undefined || c.type === o.type) : roles;
    o.guess = pool.find((x) => low(x.name) === low(o.name))?.id || null;
  }
  return [...by.values()];
}

// a module's own settings, for «Сбросить модуль»: its columns by name (its on/off switch is not touched)
const MODULE_COLUMNS = {
  tickets: /^ticket/, polls: /^pollConfig$/, fun: /^funConfig$/, reminders: /^reminderConfig$/, brand: /^brandConfig$/,
  economy: /^(currencyName|crystalName|dailyCoins|dailyStreakBonus|dailyStreakMax)$/,
  welcome: /^(welcome(?!Enabled)|leave|autoRole|restore)/, leveling: /^(xp|chatCoins|voice(Xp|Coins|Skip|Min)|levelUp|leaderboard|crystalsPerLevel|levelRoles)/,
  moderation: /^mod(?!erationEnabled|uleScope)/, tempVoice: /^tempVoice(?!Enabled)/, appearance: /^appearance$/, events: /^botEvents$/
};
const MODULE_TITLES = { tickets: 'Тикеты', polls: 'Голосования', fun: 'Мини-игры', reminders: 'Напоминания', brand: 'Ответы бота', welcome: 'Приветствие и автороль', leveling: 'Уровни', economy: 'Экономика', moderation: 'Наказания', tempVoice: 'Временные голосовые', appearance: 'Оформление', events: 'События бота' };

/** Puts a module's columns back to the model's defaults (and forgets where it works). Returns the columns reset. */
function resetModule(settings, module, attributes, access) {
  const re = MODULE_COLUMNS[module];
  if (!(re instanceof RegExp)) return [];
  const done = [];
  for (const [k, a] of Object.entries(attributes)) {
    if (!permitted(access, k) || !re.test(k) || /Enabled$/.test(k)) continue;
    settings[k] = a.defaultValue !== undefined ? (typeof a.defaultValue === 'function' ? null : a.defaultValue) : null;
    done.push(k);
  }
  if (!done.length) return done;
  if (!permitted(access, 'moduleScope')) return done;
  try { const all = JSON.parse(settings.moduleScope || '{}'); if (all[module]) { delete all[module]; settings.moduleScope = JSON.stringify(all); } } catch { /* nothing kept */ }
  return done;
}

module.exports = { checkSettingsRoles, exportSettings, exportCollections, parseFile, importSettings, plan, applyCollections, unresolved, resetModule, COLLECTIONS, FORMATS, MODULE_COLUMNS, MODULE_TITLES, SKIP };
