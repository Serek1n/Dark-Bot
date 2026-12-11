// «Изменить плитки»: a person's own arrangement of the tiles on the settings pages of the panel (web/public/js/tiles.js).
// Per page (the address after /dashboard/<server>/, so «Уровни» look the same on every server): the order of the tiles,
// the wide ones and the hidden ones. A tile is named by its first form field (or its title) — the page decides that, not
// the person. Nothing here changes a setting of a server: it is only how the page is laid out for this one person.
// Stored in user_prefs.tileLayout (JSON { page: { o: [...], w: [...], h: [...] } }).
const db = () => require('../../db');

const MAX_PAGES = 80; // older pages drop out first
const MAX_KEYS = 200; // tiles on one page
const KEY_MAX = 80;
const cache = new Map(); // userId → { at, all }
const TTL = 60_000;

/** The page of an address: «leveling», «moderation-settings», «tickets/…» — null for what is not a settings page. */
function pageKey(path) {
  const m = /^\/dashboard\/\d{5,25}\/?([a-z0-9][a-z0-9/-]{0,59})?\/?$/i.exec(String(path || ''));
  if (!m) return null;
  return (m[1] || 'overview').toLowerCase().replace(/\/+$/, '');
}

const cleanKeys = (raw) => {
  const out = []; const seen = new Set();
  for (const v of Array.isArray(raw) ? raw : []) {
    const k = String(v ?? '').replace(/[<>"\\\u0000-\u001f]/g, '').trim().slice(0, KEY_MAX);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(k);
    if (out.length >= MAX_KEYS) break;
  }
  return out;
};

/** A layout kept: known lists, strings only, wide and hidden only of tiles in the order. null when it changes nothing. */
function clean(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const o = cleanKeys(raw.o);
  const inO = new Set(o);
  const w = cleanKeys(raw.w).filter((k) => inO.has(k));
  const h = cleanKeys(raw.h).filter((k) => inO.has(k));
  if (!o.length) return null;
  return { o, w, h };
}

const parse = (text) => { try { const v = JSON.parse(text || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };

async function all(userId) {
  const id = String(userId || '');
  if (!id) return {};
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL) return hit.all;
  const row = await db().UserPref.findByPk(id, { attributes: ['userId', 'tileLayout'] }).catch(() => null);
  const v = parse(row?.tileLayout);
  cache.set(id, { at: Date.now(), all: v });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return v;
}

/** The layout of one page for a person, or null. */
async function get(userId, page) {
  if (!page) return null;
  const v = (await all(userId))[page];
  return v ? clean(v) : null;
}

/** Keep (or with null remove) the layout of a page. Returns what was kept. */
async function set(userId, page, layout) {
  const id = String(userId || '');
  if (!id || !page) throw new Error('no page');
  const next = { ...(await all(id)) };
  delete next[page];
  const c = layout ? clean(layout) : null;
  if (c) next[page] = c; // the page just changed goes last — the oldest drop out first
  const keys = Object.keys(next);
  while (keys.length > MAX_PAGES) delete next[keys.shift()];
  const text = Object.keys(next).length ? JSON.stringify(next) : null;
  const [row] = await db().UserPref.findOrCreate({ where: { userId: id }, defaults: { userId: id } });
  await row.update({ tileLayout: text });
  cache.delete(id);
  return c;
}

module.exports = { pageKey, clean, get, set, MAX_PAGES, MAX_KEYS, _reset: () => cache.clear() };
