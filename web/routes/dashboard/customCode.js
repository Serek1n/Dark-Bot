// «Свои команды» → «Код»: the server's own JavaScript or blocks (bot/modules/scripts.js runs it in a sandbox).
// The same people who may change custom commands may change the code (settings.core, web/utils/access.js).
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getGuildRoles } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');
const { rateLimit } = require('../../middleware/rateLimit');

const router = express.Router();
const sc = () => require('../../../bot/modules/scripts');
const db = () => require('../../../db');
const SNOW = /^\d{15,25}$/;
const PAGE = 'custom-code';
const testLimit = rateLimit({ windowMs: 60_000, max: 10, message: 'Слишком много проверок кода. Подождите минуту.' });

const TRIGGER_TEXT = { media: 'OCR / QR', board: 'Board · owner', command: 'Команда', message: 'Любое сообщение', join: 'Вход на сервер', leave: 'Выход с сервера', timer: 'По таймеру' };

/** The form → a row, or { error } with a sentence for the person. Pure except for building code from blocks. */
function scriptFromBody(body, prefix) {
  const { LIMITS, TRIGGERS, wordsOf } = sc();
  const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!name) return { error: 'Дайте коду название.' };
  const trigger = TRIGGERS.includes(body.trigger) ? body.trigger : 'command';
  let key = null;
  if (trigger === 'command') {
    const words = wordsOf(String(body.key || '').split(/[\s,]+/).map((w) => (prefix && w.startsWith(prefix) ? w.slice(prefix.length) : w)).join(','));
    if (!words.length) return { error: 'Укажите слово команды: буквы, цифры, «_» или «-», до 32 знаков.' };
    key = words.join(', ');
  } else if (trigger === 'timer') {
    const every = Math.trunc(Number(body.every));
    if (!(every >= LIMITS.TIMER_MIN && every <= LIMITS.TIMER_MAX)) return { error: `Таймер — от ${LIMITS.TIMER_MIN} минут до 7 дней.` };
    key = String(every);
  }
  const channelId = SNOW.test(String(body.channelId || '')) ? String(body.channelId) : null;
  if (['media', 'board'].includes(trigger) && !channelId) return { error: 'Выберите канал.' };
  if (trigger === 'timer' && !channelId) return { error: 'Выберите канал: таймеру некуда писать.' };
  const personaName = String(body.personaName || '').trim().slice(0, 80) || null;
  if (personaName && /discord|clyde/i.test(personaName)) return { error: 'Discord не разрешает имена со словами «discord» и «clyde».' };
  let personaAvatar = String(body.personaAvatar || '').trim() || null;
  if (personaAvatar) { try { const u = new URL(personaAvatar); if (u.protocol !== 'https:') throw new Error(); personaAvatar = u.toString().slice(0, 500); } catch { return { error: 'Аватар — ссылка на картинку, начинается с https://' }; } }
  let code = String(body.code || '').replace(/\r\n/g, '\n');
  let blocks = null;
  if (body.mode === 'blocks') {
    let parsed = null;
    try { parsed = JSON.parse(String(body.blocks || '{}')); } catch { return { error: 'Блоки не прочитались — обновите страницу.' }; }
    if (!parsed || !Array.isArray(parsed.steps) || !parsed.steps.length) return { error: 'Добавьте хотя бы один блок.' };
    blocks = JSON.stringify({ steps: parsed.steps });
    if (blocks.length > 30000) return { error: 'Слишком много блоков.' };
    code = require('../../public/js/script-blocks').generate(parsed); // what runs is built here, not taken from the browser
  }
  if (!code.trim()) return { error: 'Код пустой.' };
  if (code.length > LIMITS.CODE_CHARS) return { error: `Код длиннее ${LIMITS.CODE_CHARS} знаков.` };
  return { row: { name, trigger, key, channelId, personaName, personaAvatar, code, blocks, enabled: body.enabled !== 'off' } };
}

async function render(req, res, extra = {}) {
  const guildId = req.params.guildId;
  const history = require('../../../bot/modules/automationRuns');
  const [guild, rows, settings, channels, roles, runs, store] = await Promise.all([
    getGuild(guildId), db().GuildScript.findAll({ where: { guildId }, order: [['id', 'ASC']], raw: true }), getSettings(guildId),
    getGuildChannels(guildId).catch(() => []), getGuildRoles(guildId).catch(() => []),
    history.list(guildId, { kind: 'script', limit: 30 }).catch(() => []),
    db().ScriptStore.findAll({ where: { guildId }, attributes: ['key', 'value'], raw: true }).catch(() => [])
  ]);
  const scripts = rows.map((r) => ({ ...r, ...sc().normalize(r), runs: r.runs, fails: r.fails, lastError: r.lastError, lastErrorAt: r.lastErrorAt, blocks: r.blocks }));
  const want = extra.form ? null : req.query.edit;
  const edit = extra.form || (want === 'new' ? { id: null } : want ? scripts.find((s) => String(s.id) === String(want)) || null : null);
  const tpl = req.query.tpl ? require('../../utils/scriptTemplates').find((t) => t.key === req.query.tpl) : null;
  const storeBytes = store.reduce((n, r) => n + r.key.length + String(r.value || '').length, 0);
  const runUsers = runs.length ? await require('../../discordApi').getUsers([...new Set(runs.map((r) => r.userId).filter(Boolean))]).catch(() => ({})) : {};
  res.status(extra.status || 200).render('dashboard/custom-code', {
    guild, settings, scripts, edit, tpl, channels, roles: roles.filter((r) => r.name !== '@everyone' && !r.managed),
    templates: require('../../utils/scriptTemplates'), limits: sc().LIMITS, TRIGGER_TEXT, runs, runUsers,
    storeInfo: { keys: store.length, bytes: storeBytes }, formError: extra.error || null, active: PAGE
  });
}

router.get('/:guildId/custom-code', ensureGuildAccess, (req, res, next) => render(req, res).catch(next));

router.post('/:guildId/custom-code', ensureGuildAccess, async (req, res) => {
  const guildId = req.params.guildId;
  const settings = await getSettings(guildId);
  const r = scriptFromBody(req.body, settings.prefix || '!');
  const id = Number(req.body.id) || 0;
  // a form sent in the background (panel.js) gets the reason as JSON and keeps what was typed; a plain post gets the page again
  const back = (error) => (require('../../middleware/fetchProtocol').isFetch(req) ? res.status(400).json({ ok: false, error }) : render(req, res, { status: 400, error, form: { id: id || null, ...req.body, blocks: req.body.mode === 'blocks' ? req.body.blocks : null, key: req.body.trigger === 'timer' ? req.body.every : req.body.key } }));
  if (r.error) return back(r.error);
  const bad = await sc().syntaxError(r.row.code).catch((e) => e.message);
  if (bad) return back(`В коде ошибка: ${bad}`);
  const guard = await require('../../utils/automationGuard').automationGuard(guildId, req.user.id, true);
  const denied = guard.checkScript(r.row);
  if (denied) return back(denied);
  const { GuildScript, inTransaction } = db();
  const row = await inTransaction(async (transaction) => {
    const existing = id ? await GuildScript.findOne({ where: { id, guildId }, transaction }) : null;
    if (existing) return existing.update({ ...r.row, updatedBy: req.user.id, lastError: null, lastErrorAt: null }, { transaction });
    if ((await GuildScript.count({ where: { guildId }, transaction })) >= sc().LIMITS.SCRIPTS) return null;
    return GuildScript.create({ guildId, ...r.row, updatedBy: req.user.id }, { transaction });
  });
  if (!row) return back(`На сервере уже ${sc().LIMITS.SCRIPTS} скриптов — удалите ненужный.`);
  res.redirect(saved(guildId, PAGE));
});

router.post('/:guildId/custom-code/toggle/:id', ensureGuildAccess, async (req, res) => {
  const row = await db().GuildScript.findOne({ where: { id: Number(req.params.id) || 0, guildId: req.params.guildId } });
  if (row && !row.enabled) {
    const guard = await require('../../utils/automationGuard').automationGuard(req.params.guildId, req.user.id, true);
    if (!row.updatedBy || guard.checkScript(row)) return res.redirect(saved(req.params.guildId, PAGE, 'invalid'));
    await row.update({ enabled: true });
  } else if (row) await row.update({ enabled: false });
  res.redirect(saved(req.params.guildId, PAGE));
});

router.post('/:guildId/custom-code/delete/:id', ensureGuildAccess, async (req, res) => {
  await db().GuildScript.destroy({ where: { id: Number(req.params.id) || 0, guildId: req.params.guildId } });
  res.redirect(saved(req.params.guildId, PAGE, 'deleted'));
});

// «Очистить данные кода»: every value the scripts of this server stored
router.post('/:guildId/custom-code/store/clear', ensureGuildAccess, async (req, res) => {
  await sc().clearStore(req.params.guildId);
  res.redirect(saved(req.params.guildId, PAGE, 'deleted'));
});

// «Проверить»: runs the code on a made-up event from the person in the panel; nothing is sent and nothing is stored
router.post('/:guildId/custom-code/test', ensureGuildAccess, testLimit, async (req, res) => {
  const guildId = req.params.guildId;
  const settings = await getSettings(guildId);
  let code = String(req.body.code || '');
  if (req.body.mode === 'blocks') { try { code = require('../../public/js/script-blocks').generate(JSON.parse(String(req.body.blocks || '{}'))); } catch { return res.status(400).json({ ok: false, error: 'Блоки не прочитались' }); } }
  if (code.length > sc().LIMITS.CODE_CHARS) return res.status(400).json({ ok: false, error: 'Код слишком длинный' });
  const type = ['command', 'message', 'join', 'leave', 'timer', 'button'].includes(req.body.type) ? req.body.type : 'command';
  const text = String(req.body.text || '').slice(0, 2000);
  const guild = await getGuild(guildId).catch(() => ({ id: guildId, name: '' }));
  const live = require('../../botBridge').getClient()?.guilds.cache.get(guildId);
  const member = live?.members?.cache?.get(req.user.id) || null;
  const channel = SNOW.test(String(req.body.channelId || '')) ? (await getGuildChannels(guildId).catch(() => [])).find((c) => c.id === req.body.channelId) || null : null;
  const prefix = settings.prefix || '!';
  const words = text.startsWith(prefix) ? text.slice(prefix.length).trim().split(/\s+/) : [];
  const ids = (re) => [...text.matchAll(re)].map((m) => m[1]);
  const event = {
    type, time: Date.now(), prefix,
    guild: { id: guildId, name: guild?.name || '', memberCount: guild?.approximate_member_count || live?.memberCount || 0, ownerId: guild?.owner_id || null },
    user: type === 'timer' ? null : {
      id: req.user.id, name: req.user.username, displayName: member?.displayName || req.user.global_name || req.user.username, bot: false,
      avatar: req.user.avatar ? `https://cdn.discordapp.com/avatars/${req.user.id}/${req.user.avatar}.png?size=256` : null,
      roles: member ? [...member.roles.cache.keys()].filter((r) => r !== guildId) : [], permissions: member ? member.permissions.toArray() : [],
      joinedAt: member?.joinedTimestamp || null, createdAt: null
    },
    channel: channel ? { id: channel.id, name: channel.name } : null,
    message: type === 'command' || type === 'message' ? { id: '0', content: text, mentions: { users: ids(/<@!?(\d{15,25})>/g), roles: ids(/<@&(\d{15,25})>/g), channels: ids(/<#(\d{15,25})>/g) }, attachments: 0 } : null,
    command: type === 'command' ? String(words[0] || '').toLowerCase() : null, args: type === 'command' ? words.slice(1) : [],
    button: type === 'button' ? { id: String(req.body.button || '').replace(/[^\w-]/g, '').slice(0, 50), messageId: '0' } : null
  };
  try {
    let sample = event;
    if (req.body.sample) {
      try {
        if (String(req.body.sample).length > 8192) throw new Error();
        sample = JSON.parse(req.body.sample);
        if (!sample || Array.isArray(sample) || typeof sample !== 'object') throw new Error();
      } catch { return res.status(400).json({ ok: false, error: 'Invalid event JSON' }); }
    }
    const r = await sc().dryRun(guildId, code, sample);
    res.json({ ok: r.ok, effects: r.effects || [], store: r.store || {}, logs: r.logs || [], error: r.error || null, ms: r.ms, bytes: r.bytes, memoryLimitMb: sc().LIMITS.MEMORY_MB, checks: r.checks || [] });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = router;
module.exports._scriptFromBody = scriptFromBody;
