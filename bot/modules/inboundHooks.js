// Incoming webhooks (COL-07, variant B of DEC-11: only incoming for now — no outgoing requests, no outside API keys).
// A server gets a secret address /hooks/in/<slug>/<token>; an outside service (GitHub, a shop, a game server, a form)
// posts JSON there and the bot turns it into a Discord message by the admin's map:
//   · the map is plain text with {{path.to.field}} marks — no code is run, a path walks only the JSON's own fields;
//   · a filter can let through only some values of one field (or of a header: «header.x-github-event»);
//   · «forum» mode keeps one post per outside item (keyPath, e.g. issue.number): updates go into the same post, the item's
//     state (statePath) picks the post's tags by name, and the states listed in «close» archive the post;
//   · nothing the sender writes pings anyone (allowed_mentions: none), links must be http(s).
// Only a hash of the token is stored (the address is shown once); a signing secret, when set, is checked with HMAC-SHA256
// over the raw body and kept encrypted. Every address has its own limit per minute.
const crypto = require('crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } = require('discord.js');
const db = require('../../db');
const logger = require('../utils/logger');
const { encrypt, decrypt } = require('../../db/crypto');

const PER_MINUTE = 30;
const MAX_FREE = 5;
const MAX_SP = 25;
const KEEP_THREADS_DAYS = 180;
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const PRESETS = {
  custom: { title: 'Своя карта', template: { title: '{{title}}', description: '{{text}}', url: '{{url}}' }, filter: {}, bridge: {} },
  github_issues: {
    title: 'GitHub: задачи (issues) → посты форума',
    template: { title: '#{{issue.number}} {{issue.title}}', description: '**{{sender.login}}**: {{action}}\n{{comment.body}}', url: '{{issue.html_url}}', footer: '{{repository.full_name}}', buttonLabel: 'Открыть на GitHub', buttonUrl: '{{issue.html_url}}' },
    filter: { path: 'header.x-github-event', values: ['issues', 'issue_comment'] },
    bridge: { keyPath: 'issue.number', statePath: 'issue.state', tags: { open: 'Открыта', closed: 'Закрыта' }, close: ['closed'] }
  },
  github_pulls: {
    title: 'GitHub: pull requests → посты форума',
    template: { title: 'PR #{{pull_request.number}} {{pull_request.title}}', description: '**{{sender.login}}**: {{action}}', url: '{{pull_request.html_url}}', footer: '{{repository.full_name}}', buttonLabel: 'Открыть на GitHub', buttonUrl: '{{pull_request.html_url}}' },
    filter: { path: 'header.x-github-event', values: ['pull_request'] },
    bridge: { keyPath: 'pull_request.number', statePath: 'pull_request.state', tags: { open: 'Открыт', closed: 'Закрыт' }, close: ['closed'] }
  },
  github_push: {
    title: 'GitHub: коммиты (push) → сообщение',
    template: { title: '{{repository.full_name}}: новые коммиты', description: '**{{pusher.name}}** → `{{ref}}`\n{{head_commit.message}}', url: '{{compare}}' },
    filter: { path: 'header.x-github-event', values: ['push'] }, bridge: {}
  }
};

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const parse = (t) => { try { const v = JSON.parse(t || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const cut = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// ---------------------------------------------------------------- the map
/** The value at «a.b.0.c» in the JSON (own fields only), or undefined. «header.x» reads a header. */
function pick(data, path, headers = {}) {
  const parts = String(path || '').trim().split('.').filter(Boolean);
  if (!parts.length || parts.length > 12) return undefined;
  if (parts[0] === 'header' && parts.length === 2) return headers[parts[1].toLowerCase()];
  let cur = data;
  for (const p of parts) {
    if (FORBIDDEN.has(p) || cur === null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}
const asText = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? '' : String(v));

/** Fills {{path}} marks; unknown paths become empty. */
function fill(text, data, headers, max) {
  const out = String(text || '').replace(/\{\{\s*([\w$.-]{1,120})\s*\}\}/g, (_, p) => asText(pick(data, p, headers)));
  return cut(out.replace(/\n{3,}/g, '\n\n').trim(), max);
}
const httpUrl = (u) => { try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.toString() : null; } catch { return null; } };

/** «Название = {{путь}}» lines → [{ name, value }] (up to 10). */
function parseFields(text) {
  return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 10).map((l) => {
    const i = l.indexOf('=');
    return i > 0 ? { name: l.slice(0, i).trim().slice(0, 100), value: l.slice(i + 1).trim().slice(0, 300) } : null;
  }).filter(Boolean);
}
/** «значение = тег» lines → { value: tag }. */
function parseTags(text) {
  const out = {};
  for (const l of String(text || '').split('\n').slice(0, 20)) { const i = l.indexOf('='); if (i > 0) { const k = l.slice(0, i).trim().slice(0, 60); const v = l.slice(i + 1).trim().slice(0, 20); if (k && v) out[k] = v; } }
  return out;
}
const list = (text) => String(Array.isArray(text) ? text.join(',') : text || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20).map((s) => s.slice(0, 60));

/** The Discord message built from the JSON; null when it would be empty. */
function build(hook, data, headers = {}) {
  const t = parse(hook.template);
  const title = fill(t.title, data, headers, 256);
  const description = fill(t.description, data, headers, 3500);
  const fields = (Array.isArray(t.fields) ? t.fields : []).map((f) => ({ name: fill(f.name, data, headers, 100) || '—', value: fill(f.value, data, headers, 300) })).filter((f) => f.value).slice(0, 10).map((f) => ({ ...f, inline: f.value.length <= 40 }));
  const content = fill(t.content, data, headers, 1500);
  const footer = fill(t.footer, data, headers, 200);
  if (!title && !description && !fields.length && !content) return null;
  const embed = { color: /^#?[0-9a-f]{6}$/i.test(String(t.color || '')) ? parseInt(String(t.color).replace('#', ''), 16) : 0x9a93ff };
  if (title) embed.title = title;
  const url = httpUrl(fill(t.url, data, headers, 500));
  if (url && title) embed.url = url;
  if (description) embed.description = description;
  if (fields.length) embed.fields = fields;
  if (footer) embed.footer = { text: footer };
  const out = { embeds: [embed], allowedMentions: { parse: [] } };
  if (content) out.content = content;
  const bUrl = httpUrl(fill(t.buttonUrl, data, headers, 500));
  const bLabel = fill(t.buttonLabel, data, headers, 80);
  if (bUrl && bLabel) out.components = [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(bUrl).setLabel(bLabel))];
  return out;
}

/** Does the filter let this delivery through? */
function passes(hook, data, headers = {}) {
  const f = parse(hook.filter);
  if (!f.path || !Array.isArray(f.values) || !f.values.length) return true;
  return f.values.includes(asText(pick(data, f.path, headers)));
}

// ---------------------------------------------------------------- the address
const tokens = () => ({ slug: crypto.randomBytes(9).toString('hex'), token: crypto.randomBytes(24).toString('base64url') });
const urlOf = (slug, token) => `${String(process.env.WEB_BASE_URL || '').replace(/\/+$/, '')}/hooks/in/${slug}/${token}`;

async function maxFor(guildOwnerId) { return (await require('./supportPack').ownerHasSp(guildOwnerId, { fresh: true }).catch(() => false)) ? MAX_SP : MAX_FREE; }

/** Reads the panel form into the stored fields. Throws an Error with Russian text on a bad value. */
function fromForm(body) {
  const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (name.length < 2) throw new Error('Название — хотя бы 2 символа.');
  const channelId = /^\d{15,25}$/.test(String(body.channelId || '')) ? String(body.channelId) : null;
  if (!channelId) throw new Error('Выберите канал.');
  const template = {
    content: String(body.content || '').slice(0, 1500), title: String(body.title || '').slice(0, 300), description: String(body.description || '').slice(0, 3500),
    url: String(body.url || '').slice(0, 500), color: /^#?[0-9a-f]{6}$/i.test(String(body.color || '')) ? String(body.color) : '', footer: String(body.footer || '').slice(0, 200),
    fields: parseFields(body.fields), buttonLabel: String(body.buttonLabel || '').slice(0, 80), buttonUrl: String(body.buttonUrl || '').slice(0, 500)
  };
  if (!template.title && !template.description && !template.content && !template.fields.length) throw new Error('Заполните хотя бы заголовок, текст или поля сообщения.');
  const filter = String(body.filterPath || '').trim() ? { path: String(body.filterPath).trim().slice(0, 120), values: list(body.filterValues) } : {};
  const bridge = String(body.keyPath || '').trim() ? { keyPath: String(body.keyPath).trim().slice(0, 120), statePath: String(body.statePath || '').trim().slice(0, 120), tags: parseTags(body.tags), close: list(body.close) } : {};
  const header = String(body.signatureHeader || '').trim().toLowerCase();
  return { name, channelId, template: JSON.stringify(template), filter: JSON.stringify(filter), bridge: JSON.stringify(bridge), signatureHeader: /^[a-z0-9-]{1,60}$/.test(header) ? header : 'x-hub-signature-256', enabled: body.enabled === undefined ? true : [].concat(body.enabled).some((x) => ['on', '1', 'true'].includes(String(x))) };
}

/** A new hook; returns { hook, url } — the only moment the address is known in full. */
async function create(guildId, ownerId, values, { createdBy = null, secret = '' } = {}) {
  const max = await maxFor(ownerId);
  if ((await db.InboundHook.count({ where: { guildId } })) >= max) throw new Error(`На сервере уже ${max} входящих вебхуков — это предел${max === MAX_FREE ? ` (с Support Pack владельца — ${MAX_SP})` : ''}.`);
  const { slug, token } = tokens();
  const hook = await db.InboundHook.create({ guildId, ...values, slug, tokenHash: sha256(token), signingSecret: secret ? encrypt(String(secret).slice(0, 200)) : null, createdBy });
  return { hook, url: urlOf(slug, token) };
}

/** A new address for a hook (the old one stops working at once). */
async function rotate(guildId, id) {
  const hook = await db.InboundHook.findOne({ where: { guildId, id: Number(id) } });
  if (!hook) return null;
  const { slug, token } = tokens();
  await hook.update({ slug, tokenHash: sha256(token) });
  return { hook, url: urlOf(slug, token) };
}

async function remove(guildId, id) {
  const hook = await db.InboundHook.findOne({ where: { guildId, id: Number(id) } });
  if (!hook) return false;
  await db.InboundThread.destroy({ where: { hookId: hook.id } });
  await hook.destroy();
  return true;
}

// ---------------------------------------------------------------- receiving
const windows = new Map(); // slug → { n, reset }
function limited(slug, now = Date.now()) {
  if (windows.size > 5000) for (const [k, v] of windows) if (v.reset <= now) windows.delete(k);
  const w = windows.get(slug);
  if (!w || w.reset <= now) { windows.set(slug, { n: 1, reset: now + 60000 }); return false; }
  w.n += 1;
  return w.n > PER_MINUTE;
}
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function signatureOk(hook, headers, raw) {
  if (!hook.signingSecret) return true;
  const secret = decrypt(hook.signingSecret);
  if (!secret) return false;
  const sent = String(headers[hook.signatureHeader] || '').trim().replace(/^sha256=/i, '').toLowerCase();
  const want = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return Boolean(sent) && same(sent, want);
}

async function note(hook, status, deliveredNow = false) {
  await db.InboundHook.update({ lastAt: new Date(), lastStatus: status, received: db.sequelize.literal('received + 1'), ...(deliveredNow ? { delivered: db.sequelize.literal('delivered + 1') } : {}) }, { where: { id: hook.id } }).catch(() => {});
}

/**
 * One POST to /hooks/in/<slug>/<token>. headers: lower-case names; raw: the body as a Buffer.
 * Returns { code, body } for the HTTP answer. Never throws.
 */
async function receive({ slug, token, headers = {}, raw = Buffer.alloc(0), client = null, now = Date.now() }) {
  try {
    if (!/^[0-9a-f]{18}$/.test(String(slug || '')) || !token) return { code: 404, body: { ok: false } };
    if (limited(slug, now)) return { code: 429, body: { ok: false, error: 'too many requests' } };
    const hook = await db.InboundHook.findOne({ where: { slug } });
    if (!hook || !same(hook.tokenHash, sha256(token))) return { code: 404, body: { ok: false } };
    if (!hook.enabled) { await note(hook, 'disabled'); return { code: 410, body: { ok: false, error: 'disabled' } }; }
    if (!signatureOk(hook, headers, raw)) { await note(hook, 'bad_signature'); return { code: 401, body: { ok: false, error: 'bad signature' } }; }
    let data;
    try { data = JSON.parse(raw.toString('utf8') || '{}'); } catch { await note(hook, 'bad_json'); return { code: 400, body: { ok: false, error: 'body is not JSON' } }; }
    if (!data || typeof data !== 'object') { await note(hook, 'bad_json'); return { code: 400, body: { ok: false, error: 'body is not a JSON object' } }; }
    if (!passes(hook, data, headers)) { await note(hook, 'filtered'); return { code: 202, body: { ok: true, delivered: false } }; }
    if (!client) { await note(hook, 'bot_offline'); return { code: 503, body: { ok: false, error: 'try again later' } }; }
    const status = await deliver(client, hook, data, headers);
    await note(hook, status, status === 'ok');
    return status === 'ok' ? { code: 200, body: { ok: true, delivered: true } } : { code: status === 'empty' ? 422 : 502, body: { ok: false, error: status } };
  } catch (err) {
    logger.warn(`Inbound webhook ${slug}: ${err.message}`);
    return { code: 500, body: { ok: false } };
  }
}

// ---------------------------------------------------------------- delivering
const FORUMS = [ChannelType.GuildForum, ChannelType.GuildMedia];
async function channelOf(client, id) { return client.channels?.cache?.get(id) || (await client.channels?.fetch?.(id).catch(() => null)); }

/** Sets the post's tags for the item's state: tags named in the map are swapped, the others stay. */
async function applyTags(forum, thread, bridge, state) {
  const names = Object.values(bridge.tags || {});
  if (!names.length || !Array.isArray(forum.availableTags)) return;
  const norm = (s) => String(s).trim().toLowerCase();
  const mapped = new Set(forum.availableTags.filter((t) => names.some((n) => norm(n) === norm(t.name))).map((t) => t.id));
  const want = bridge.tags?.[state] ? forum.availableTags.find((t) => norm(t.name) === norm(bridge.tags[state])) : null;
  const next = [...(thread.appliedTags || []).filter((id) => !mapped.has(id)), ...(want ? [want.id] : [])].slice(0, 5);
  const cur = [...(thread.appliedTags || [])].sort().join();
  if (next.slice().sort().join() !== cur) await thread.setAppliedTags(next, 'Входящий вебхук: состояние').catch((err) => logger.warn(`Inbound tags ${thread.id}: ${err.message}`));
}

/** Posts one delivery. Returns 'ok' or a short reason. */
async function deliver(client, hook, data, headers = {}) {
  const payload = build(hook, data, headers);
  if (!payload) return 'empty';
  const channel = await channelOf(client, hook.channelId);
  if (!channel) return 'no_channel';
  const bridge = parse(hook.bridge);
  try {
    if (!FORUMS.includes(channel.type)) { await channel.send(payload); return 'ok'; }
    const title = cut(payload.embeds[0].title || payload.content || hook.name, 100);
    const key = bridge.keyPath ? cut(asText(pick(data, bridge.keyPath, headers)), 100) : '';
    const state = bridge.statePath ? cut(asText(pick(data, bridge.statePath, headers)), 60) : '';
    if (!key) { await channel.threads.create({ name: title, message: payload }); return 'ok'; }
    const row = await db.InboundThread.findOne({ where: { hookId: hook.id, itemKey: key } });
    let thread = row ? await channel.threads.fetch(row.threadId).catch(() => null) : null;
    if (!thread) {
      thread = await channel.threads.create({ name: title, message: payload });
      if (row) await row.update({ threadId: thread.id, state }); else await db.InboundThread.create({ hookId: hook.id, itemKey: key, threadId: thread.id, state });
    } else {
      if (thread.archived) await thread.setArchived(false, 'Входящий вебхук: обновление').catch(() => {});
      await thread.send(payload);
      await row.update({ state });
    }
    await applyTags(channel, thread, bridge, state);
    if (state && (bridge.close || []).includes(state)) await thread.setArchived(true, 'Входящий вебхук: закрыто').catch(() => {});
    return 'ok';
  } catch (err) {
    logger.warn(`Inbound webhook ${hook.id} to ${hook.channelId}: ${err.message}`);
    return 'send_failed';
  }
}

/** The panel's «Проверить»: what this JSON would give (no message is sent). */
function preview(hook, sample, headers = {}) {
  let data;
  try { data = JSON.parse(String(sample || '{}')); } catch { return { error: 'Пример — не JSON.' }; }
  if (!data || typeof data !== 'object') return { error: 'Пример должен быть JSON-объектом.' };
  const bridge = parse(hook.bridge);
  return {
    passes: passes(hook, data, headers),
    message: build(hook, data, headers),
    key: bridge.keyPath ? asText(pick(data, bridge.keyPath, headers)) : '',
    state: bridge.statePath ? asText(pick(data, bridge.statePath, headers)) : '',
    data
  };
}

async function prune(now = Date.now()) {
  return db.InboundThread.destroy({ where: { updatedAt: { [require('sequelize').Op.lt]: new Date(now - KEEP_THREADS_DAYS * 86400000) } } });
}

module.exports = { PRESETS, PER_MINUTE, MAX_FREE, MAX_SP, pick, fill, build, passes, parseFields, parseTags, fromForm, create, rotate, remove, receive, deliver, preview, prune, urlOf, sha256, _windows: windows };
