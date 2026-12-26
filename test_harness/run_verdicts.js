// «Общий вердикт» (bot/modules/verdicts.js) and «История участника» (bot/modules/memberHistory.js): who may vote for
// what, the quorum, the answer applied once, the cancel and the end of time; the history gathered from cases, reports,
// verdicts and pictures, each moderator's own view of it; the panel pages and their access — Discord replaced by fakes.
process.env.DATABASE_PATH = './data/test_verdicts.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000041';
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.user = q.user || { id: '100000000000000009', username: 'admin' }; q.access = q.access || { full: true, scopes: new Set(), reason: 'owner' }; n(); } });
stub('discordApi.js', {
  getBotGuildIds: async () => new Set([G]), getBotGuilds: async () => new Map(), getUsers: async () => ({}),
  getGuildChannels: async () => [{ id: '800000000000000041', name: 'вердикты', type: 0 }], getGuildRoles: async () => [],
  getGuild: async (id) => ({ id, name: 'T', icon: null }), botApi: { get: async () => ({ data: [] }) }
});
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const { PermissionFlagsBits } = require('discord.js');
  const vd = require('../bot/modules/verdicts');
  const h = require('../bot/modules/memberHistory');
  const mc = require('../bot/utils/moduleConfig');
  const leveling = require('../bot/modules/leveling');
  const moderation = require('../bot/modules/moderation');

  const perms = (...p) => ({ has: (x) => p.includes(x) });
  const MM = PermissionFlagsBits.ManageMessages; const BAN = PermissionFlagsBits.BanMembers;
  const TO = PermissionFlagsBits.ModerateMembers; const MG = PermissionFlagsBits.ManageGuild;

  await test('кто может голосовать: модератор сообщений или роль вердиктов; бан — только с правом банить', () => {
    const cfg = { verdictRoles: ['R1'] };
    assert.ok(vd.mayVote(cfg, perms(MM), new Set(), 'warn'));
    assert.ok(!vd.mayVote(cfg, perms(), new Set(), 'none'), 'без права и роли нельзя');
    assert.ok(vd.mayVote(cfg, perms(), new Set(['R1']), 'delete'), 'роль вердиктов');
    assert.ok(vd.mayVote(cfg, perms(), new Set(['R1']), 'mute'), 'роль вердиктов может голосовать за мут');
    assert.ok(!vd.mayVote(cfg, perms(MM), new Set(), 'mute'), 'за мут — только кто может мутить');
    assert.ok(vd.mayVote(cfg, perms(MM, TO), new Set(), 'mute'));
    assert.ok(!vd.mayVote(cfg, perms(), new Set(['R1']), 'ban'), 'за бан роли мало');
    assert.ok(vd.mayVote(cfg, perms(MM, BAN), new Set(), 'ban'));
    assert.ok(!vd.mayVote({}, null, null, 'none'));
  });

  await test('кворум: решение — первый вариант, набравший нужное число голосов', () => {
    const votes = [{ choice: 'warn', moderatorId: 'a' }, { choice: 'mute', moderatorId: 'b' }];
    assert.strictEqual(vd.decided(votes, 2), null);
    assert.strictEqual(vd.decided([...votes, { choice: 'warn', moderatorId: 'c' }], 2), 'warn');
    assert.strictEqual(vd.decided([{ choice: 'none', moderatorId: 'a' }], 1), 'none');
    assert.deepStrictEqual(vd.tally(votes).who, { warn: ['a'], mute: ['b'] });
  });

  await test('карточка: кнопки вариантов, история и отмена; мут показан со сроком; после решения только история', () => {
    const v = { id: 5, guildId: G, targetId: 'U', createdBy: 'M', source: 'ai_text', reason: 'угроза (ИИ, 98%)', evidence: 'я тебя найду', channelId: 'C', messageId: 'X', score: 0.98, status: 'open', expiresAt: new Date(Date.now() + 3600_000) };
    const c = vd.card(v, [{ choice: 'ban', moderatorId: 'A' }], { quorum: 2, muteMinutes: 60 });
    const ids = c.components.flatMap((r) => r.components.map((b) => b.data.custom_id));
    assert.deepStrictEqual(ids, ['vd:5:none', 'vd:5:delete', 'vd:5:warn', 'vd:5:mute', 'vd:5:ban', 'vd:5:hist', 'vd:5:cancel']);
    const labels = c.components[0].components.map((b) => b.data.label);
    assert.ok(labels.includes('Мут на 1 ч'), labels.join());
    const text = JSON.stringify(c.embeds[0].data);
    assert.ok(text.includes('ИИ (текст) · 98%') && text.includes('я тебя найду') && text.includes('<@A>'));
    assert.deepStrictEqual(c.allowedMentions, { parse: [] }, 'карточка никого не пингует');
    const done = vd.card({ ...v, status: 'decided', decision: 'warn', caseNumber: 3 }, [], { quorum: 2, muteMinutes: 60 });
    assert.deepStrictEqual(done.components.flatMap((r) => r.components.map((b) => b.data.custom_id)), ['vd:5:hist']);
  });

  await test('настройки вердиктов: значения по умолчанию и границы', () => {
    const d = mc.read({}, 'mod');
    assert.strictEqual(d.verdictQuorum, 2); assert.strictEqual(d.verdictHours, 24); assert.strictEqual(d.verdictMuteMinutes, 60);
    assert.deepStrictEqual(d.verdictRoles, []);
    const { fieldErrors } = mc.fromForm('mod', { _fields: 'verdictQuorum', verdictQuorum: '99' });
    assert.ok(Object.keys(fieldErrors).length, 'кворум 99 не принимается');
  });

  // ---- a fake Discord server ----
  const sent = []; const edits = []; const deleted = [];
  const cardMsg = (id) => ({ id, edit: async (p) => { edits.push(p); return true; } });
  const channels = {
    '800000000000000041': { id: '800000000000000041', isTextBased: () => true, send: async (p) => { sent.push(p); return cardMsg(`9${sent.length}`); }, messages: { fetch: async (id) => cardMsg(id) } },
    C1: { id: 'C1', isTextBased: () => true, messages: { fetch: async (id) => ({ id, delete: async () => { deleted.push(id); } }) } }
  };
  const guild = {
    id: G, client: { user: { id: 'BOT' }, users: { fetch: async (id) => ({ id }) } },
    channels: { fetch: async (id) => channels[id] || null },
    members: { fetch: async (id) => ({ id }) }
  };
  const settings = await leveling.getOrCreateSettings(G);
  mc.write(settings, 'mod', { verdictChannelId: '800000000000000041', verdictQuorum: 2, verdictHours: 24, verdictMuteMinutes: 30 });
  await settings.save();
  const applied = [];
  moderation.warnMember = async (g, user, o) => { applied.push(['warn', user.id, o.reason]); return { entry: { caseNumber: 11 } }; };
  moderation.muteMember = async (g, member, ms, o) => { applied.push(['mute', member.id, ms]); return { caseNumber: 12 }; };
  moderation.banUser = async (g, id, o) => { applied.push(['ban', id]); return { caseNumber: 13 }; };

  const press = (v, who, action, p = perms(MM, TO, BAN)) => {
    const out = { replies: [], deferred: false };
    const i = {
      customId: `vd:${v.id}:${action}`, guild, user: { id: who }, memberPermissions: p, member: { roles: { cache: new Map() } },
      isButton: () => true,
      reply: async (x) => { out.replies.push(x); }, deferUpdate: async () => { out.deferred = true; }
    };
    return vd.handleButton(i).then(() => out);
  };
  const say = (out) => JSON.stringify(out.replies.map((r) => r.embeds?.[0]?.data?.description || r.embeds?.[0]?.data));

  await test('нет канала для карточек — вердикт не открывается', async () => {
    const bare = { ...guild, id: '777000000000000042', channels: { fetch: async () => null } };
    const r = await vd.open(bare, {}, { targetId: 'U9', createdBy: 'M1', reason: 'тест' });
    assert.deepStrictEqual(r, { ok: false, why: 'nochannel' });
    assert.strictEqual(await db.Verdict.count({ where: { guildId: bare.id } }), 0);
  });

  await test('модератор не может вынести вердикт о себе', async () => {
    assert.deepStrictEqual(await vd.open(guild, settings, { targetId: 'M1', createdBy: 'M1', reason: 'x' }), { ok: false, why: 'self' });
  });

  let v1;
  await test('вердикт открывается: карточка в канал вердиктов, срок по настройке', async () => {
    const r = await vd.open(guild, settings, { targetId: 'U1', createdBy: 'M1', reason: 'грубит в чате', evidence: 'ты никто', channelId: 'C1', messageId: 'MSG1' });
    assert.ok(r.ok); v1 = r.verdict;
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(v1.cardChannelId, '800000000000000041'); assert.ok(v1.cardMessageId);
    const hours = (new Date(v1.expiresAt) - Date.now()) / 3600_000;
    assert.ok(hours > 23.9 && hours <= 24);
    const again = await vd.open(guild, settings, { targetId: 'U1', createdBy: 'M2', reason: 'ещё', channelId: 'C1', messageId: 'MSG1' });
    assert.deepStrictEqual(again, { ok: false, why: 'open' }, 'о том же сообщении второй не открывается');
  });

  await test('ИИ открывает не больше одного вердикта об участнике за 10 минут', async () => {
    const a = await vd.open(guild, settings, { targetId: 'U5', createdBy: 'BOT', source: 'ai_text', reason: 'угроза', messageId: 'A1', channelId: 'C1' });
    const b = await vd.open(guild, settings, { targetId: 'U5', createdBy: 'BOT', source: 'ai_text', reason: 'угроза', messageId: 'A2', channelId: 'C1' });
    assert.ok(a.ok); assert.deepStrictEqual(b, { ok: false, why: 'open' });
    const m = await vd.open(guild, settings, { targetId: 'U5', createdBy: 'M1', reason: 'вручную', messageId: 'A3', channelId: 'C1' });
    assert.ok(m.ok, 'модератор вручную — может');
  });

  await test('за наказание голосует только тот, чья роль выше роли участника; за «ничего» и «удалить» — любой модератор', async () => {
    const role = (n) => ({ position: n, comparePositionTo: (o) => n - o.position });
    const high = { id: 'U7', user: { id: 'U7' }, roles: { highest: role(8) } };
    const g2 = { ...guild, ownerId: 'OWNER7', members: { fetch: async (id) => (id === 'U7' ? high : { id }) } };
    const r = await vd.open(g2, settings, { targetId: 'U7', createdBy: 'M1', reason: 'админ грубит', channelId: 'C1', messageId: 'MSG7' });
    assert.ok(r.ok);
    const vote = async (who, action, rank) => {
      const out = { replies: [] };
      await vd.handleButton({ customId: `vd:${r.verdict.id}:${action}`, guild: g2, user: { id: who }, memberPermissions: perms(MM, TO, BAN),
        member: { id: who, guild: g2, roles: { highest: role(rank), cache: new Map() } }, isButton: () => true,
        reply: async (x) => { out.replies.push(x); }, deferUpdate: async () => {} });
      return out;
    };
    const low = await vote('M7', 'ban', 5);
    assert.ok(say(low).includes('не засчитан') && say(low).includes('не ниже вашей'), say(low));
    const low2 = await vote('M8', 'mute', 5);
    assert.ok(say(low2).includes('не засчитан'));
    assert.strictEqual(await db.VerdictVote.count({ where: { verdictId: r.verdict.id } }), 0, 'голоса за наказание не записаны');
    await vote('M7', 'none', 5);
    assert.strictEqual(await db.VerdictVote.count({ where: { verdictId: r.verdict.id } }), 1, 'за «ничего не делать» — можно');
    const up = await vote('M9', 'warn', 9);
    assert.strictEqual(up.replies.length, 0, 'старший модератор голосует: ' + say(up));
    const owner = await vote('OWNER7', 'ban', 1);
    assert.strictEqual(owner.replies.length, 0, 'владелец сервера — всегда');
    assert.ok(!applied.some(([, id]) => id === 'U7'), 'кворум 2 не набран одним видом наказания — ничего не выполнено');
    await db.VerdictVote.destroy({ where: { verdictId: r.verdict.id } });
    await db.Verdict.destroy({ where: { id: r.verdict.id } });
  });

  await test('без права модератора голосовать нельзя; о себе — нельзя; за бан без права банить — нельзя', async () => {
    let out = await press(v1, 'X1', 'warn', perms());
    assert.ok(say(out).includes('модераторы')); assert.strictEqual(await db.VerdictVote.count(), 0);
    out = await press(v1, 'U1', 'none');
    assert.ok(say(out).includes('о себе'));
    out = await press(v1, 'M3', 'ban', perms(MM));
    assert.ok(say(out).includes('Банить участников')); assert.strictEqual(await db.VerdictVote.count(), 0);
  });

  await test('голос можно поменять; решение применяется один раз при кворуме', async () => {
    let out = await press(v1, 'M1', 'mute');
    assert.ok(out.deferred); assert.strictEqual(await db.VerdictVote.count({ where: { verdictId: v1.id } }), 1);
    await press(v1, 'M1', 'warn'); // changed the mind
    assert.strictEqual(await db.VerdictVote.count({ where: { verdictId: v1.id } }), 1);
    assert.strictEqual(applied.length, 0);
    out = await press(v1, 'M2', 'warn');
    await v1.reload();
    assert.strictEqual(v1.status, 'decided'); assert.strictEqual(v1.decision, 'warn'); assert.strictEqual(v1.caseNumber, 11);
    assert.deepStrictEqual(applied.map((a) => a.slice(0, 2)), [['warn', 'U1']]);
    assert.ok(applied[0][2].startsWith(`Общий вердикт #${v1.id} (2 из 2): грубит в чате`), applied[0][2]);
    assert.deepStrictEqual(deleted, ['MSG1'], 'сообщение удалено');
    assert.ok(v1.note.includes('сообщение удалено'));
    out = await press(v1, 'M3', 'ban');
    assert.ok(say(out).includes('уже закончено')); assert.strictEqual(applied.length, 1, 'второй раз не применяется');
    assert.ok(edits.length >= 2, 'карточка перерисовывается');
  });

  await test('старый вердикт ИИ сохраняет исправленный текст', async () => {
    const previous = channels.C1.messages.fetch;
    let removed = false;
    channels.C1.messages.fetch = async (options) => {
      assert.deepEqual(options, { message: 'EDITED', force: true });
      return { content: 'Исправлено', delete: async () => { removed = true; } };
    };
    try {
      const r = await vd.open(guild, settings, { targetId: 'EDIT_AUTHOR', createdBy: 'BOT',
        source: 'ai_text', evidence: 'Исходный текст', channelId: 'C1', messageId: 'EDITED' });
      await press(r.verdict, 'M1', 'delete');
      await press(r.verdict, 'M2', 'delete');
      await r.verdict.reload();
      assert.equal(removed, false);
      assert(/версия сообщения изменилась/.test(r.verdict.note));
    } finally { channels.C1.messages.fetch = previous; }
  });

  await test('мут — на срок из настроек; «ничего не делать» — заметка в истории без наказания', async () => {
    applied.length = 0;
    const a = (await vd.open(guild, settings, { targetId: 'U2', createdBy: 'M1', reason: 'флуд' })).verdict;
    await press(a, 'M1', 'mute'); await press(a, 'M2', 'mute');
    assert.deepStrictEqual(applied, [['mute', 'U2', 30 * 60_000]]);
    const b = (await vd.open(guild, settings, { targetId: 'U3', createdBy: 'M1', reason: 'спорно' })).verdict;
    await press(b, 'M1', 'none'); await press(b, 'M2', 'none');
    await b.reload();
    assert.strictEqual(b.decision, 'none');
    const note = await db.ModLog.findOne({ where: { guildId: G, userId: 'U3', action: 'note' } });
    assert.ok(note && note.reason.includes('ничего не делать'), note?.reason);
  });

  await test('отменить может автор или администратор, остальные — нет', async () => {
    const c = (await vd.open(guild, settings, { targetId: 'U4', createdBy: 'M1', reason: 'тест отмены' })).verdict;
    let out = await press(c, 'M2', 'cancel');
    assert.ok(say(out).includes('Отменить может')); await c.reload(); assert.strictEqual(c.status, 'open');
    out = await press(c, 'ADMIN', 'cancel', perms(MM, MG));
    await c.reload(); assert.strictEqual(c.status, 'cancelled'); assert.ok(c.note.includes('ADMIN'));
  });

  await test('время вышло — вердикт закрывается без решения', async () => {
    const e = (await vd.open(guild, settings, { targetId: 'U6', createdBy: 'M1', reason: 'старое' })).verdict;
    await e.update({ expiresAt: new Date(Date.now() - 1000) });
    const n = await vd.expireDue({ guilds: { cache: new Map([[G, guild]]) } });
    assert.ok(n >= 1); await e.reload(); assert.strictEqual(e.status, 'expired');
    const out = await press(e, 'M1', 'warn');
    assert.ok(say(out).includes('время вышло'));
  });

  await test('кнопка «История участника» показывает историю только нажавшему', async () => {
    const out = await press(v1, 'M1', 'hist');
    const r = out.replies[0];
    assert.ok(r.flags); assert.strictEqual(r.embeds[0].data.title, 'История участника');
    assert.ok(r.embeds[0].data.description.includes(`Общий вердикт #${v1.id}`));
  });

  // ---- history ----
  await test('вид истории: мусор из формы и базы заменяется значениями по умолчанию', () => {
    assert.deepStrictEqual(h.cleanView('не json'), h.DEFAULT_VIEW);
    const v = h.cleanView({ kinds: ['punish', 'взлом', 'punish'], period: '30', limit: 999, order: 'old', style: 'detailed', summary: 'false' });
    assert.deepStrictEqual(v, { kinds: ['punish'], period: '30', limit: 15, order: 'old', style: 'detailed', summary: false });
    assert.deepStrictEqual(h.cleanView({ kinds: [] }).kinds, h.DEFAULT_VIEW.kinds, 'пустой выбор — всё');
    const f = h.viewFromForm({ kinds: 'reports', period: '7', limit: '25', summary: 'on' });
    assert.deepStrictEqual([f.kinds, f.period, f.limit, f.summary], [['reports'], '7', 25, true]);
    assert.strictEqual(h.viewFromForm({}).summary, false, 'снятый флажок — без сводки');
  });

  await test('история собирает дела, жалобы, вердикты и картинки ИИ', async () => {
    const { createCase } = require('../bot/utils/modlog');
    await createCase(G, { userId: 'U1', moderatorId: 'M1', action: 'mute', reason: 'спам', duration: 3600_000 });
    await createCase(G, { userId: 'U1', moderatorId: 'M1', action: 'unmute', reason: 'исправился' });
    await createCase(G, { userId: 'U1', moderatorId: 'BOT', action: 'automod', reason: 'мат' });
    await createCase(G, { userId: 'OTHER', moderatorId: 'M1', action: 'ban', reason: 'чужое' });
    await db.Report.create({ guildId: G, targetId: 'U1', reporterId: 'R1', category: 'other', reason: 'оскорбил', status: 'open' });
    await db.ImageModEvent.create({ guildId: G, userId: 'U1', channelId: 'C1', category: 'gore', score: 0.91, threshold: 0.8, flagged: true, verdict: 'ok' });
    const r = await h.entries(G, 'U1', h.DEFAULT_VIEW);
    const kinds = r.items.map((x) => x.kind);
    for (const k of ['punish', 'lifted', 'automod', 'reports', 'verdicts', 'ai']) assert.ok(kinds.includes(k), `нет ${k}: ${kinds}`);
    assert.ok(!r.items.some((x) => x.text === 'чужое'), 'чужие дела не попадают');
    assert.strictEqual(r.counts.punish, 1, 'мут (наказания вердикта здесь подменены)'); assert.strictEqual(r.counts.reports, 1);
    const times = r.items.map((x) => new Date(x.at).getTime());
    assert.deepStrictEqual(times, [...times].sort((a, b) => b - a), 'сначала новые');
    assert.ok(r.items.find((x) => x.kind === 'punish' && x.text.includes('спам (1 ч)')));
    assert.ok(r.items.find((x) => x.kind === 'ai').extra.includes('верно'));
  });

  await test('вид модератора: только выбранные виды, сначала старые, ограничение числа', async () => {
    const r = await h.entries(G, 'U1', { kinds: ['punish', 'lifted'], order: 'old', limit: 10 });
    assert.ok(r.items.every((x) => x.kind === 'punish' || x.kind === 'lifted'));
    const times = r.items.map((x) => new Date(x.at).getTime());
    assert.deepStrictEqual(times, [...times].sort((a, b) => a - b));
    for (let i = 0; i < 12; i++) await require('../bot/utils/modlog').createCase(G, { userId: 'U7', moderatorId: 'M1', action: 'warn', reason: `w${i}` });
    const lim = await h.entries(G, 'U7', { limit: 10 });
    assert.strictEqual(lim.items.length, 10); assert.ok(lim.more);
    const none = await h.entries(G, 'U7', { kinds: ['reports'], summary: false });
    assert.strictEqual(none.items.length, 0); assert.deepStrictEqual(none.counts, {});
  });

  await test('вид сохраняется у каждого модератора свой', async () => {
    await h.saveView('M1', { kinds: ['verdicts'], style: 'detailed' });
    assert.deepStrictEqual((await h.viewOf('M1')).kinds, ['verdicts']);
    assert.deepStrictEqual(await h.viewOf('M2'), h.DEFAULT_VIEW);
    const e = await h.embedFor(guild, 'U1', await h.viewOf('M1'));
    const d = e.embeds[0].data;
    assert.ok(d.description.includes('Общий вердикт') && !d.description.includes('спам'));
    assert.ok(d.footer.text.includes('подробно'));
  });

  await test('/history view сохраняет вид, reset — возвращает по умолчанию', async () => {
    const cmd = require('../bot/commands/moderation/history');
    const replies = [];
    const opts = { order: 'old', style: 'detailed', period: '90', limit: 25, summary: false, kinds: 'punish, reports', reset: null };
    const i = {
      guild, guildId: G, user: { id: 'M5' }, memberPermissions: perms(MM),
      options: {
        getSubcommand: () => 'view', getUser: () => null,
        getString: (k) => opts[k] ?? null, getInteger: (k) => opts[k] ?? null, getBoolean: (k) => opts[k] ?? null
      },
      reply: async (x) => { replies.push(x); }, deferReply: async () => {}, editReply: async (x) => { replies.push(x); }
    };
    await cmd.execute(i);
    const v = await h.viewOf('M5');
    assert.deepStrictEqual([v.order, v.style, v.period, v.limit, v.summary, v.kinds], ['old', 'detailed', '90', 25, false, ['punish', 'reports']]);
    Object.keys(opts).forEach((k) => { opts[k] = null; }); opts.reset = true;
    await cmd.execute(i);
    assert.deepStrictEqual(await h.viewOf('M5'), h.DEFAULT_VIEW);
  });

  await test('точность ИИ текста: по решениям на его карточках, без ответов — без чисел', async () => {
    assert.deepStrictEqual(await vd.aiAccuracy('777000000000000099'), {});
    const mk = async (category, status, decision) => db.Verdict.create({ guildId: G, targetId: 'U8', createdBy: 'BOT', source: 'ai_text', category, status, decision, expiresAt: new Date() });
    await mk('insult', 'decided', 'warn'); await mk('insult', 'decided', 'delete'); await mk('insult', 'decided', 'none');
    await mk('threat', 'expired', null); await mk('threat', 'decided', 'ban');
    const a = await vd.aiAccuracy(G);
    assert.deepStrictEqual(a.insult, { right: 2, wrong: 1, open: 0 });
    assert.deepStrictEqual(a.threat, { right: 1, wrong: 0, open: 1 });
  });

  await test('карточка ИИ показывает, что его смутило в длинном сообщении', () => {
    const c = vd.card({ id: 9, guildId: G, targetId: 'U', createdBy: 'BOT', source: 'ai_text', reason: 'оскорбление (ИИ, 97%)', evidence: 'длинный текст', part: 'а ты ничтожество', status: 'open', expiresAt: new Date(Date.now() + 1000) }, [], { quorum: 2, muteMinutes: 60 });
    assert.ok(c.embeds[0].data.description.includes('**Что смутило ИИ:** «а ты ничтожество»'));
  });

  await test('список вердиктов для панели: с голосами, по участнику и статусу', async () => {
    const all = await vd.list(G);
    assert.ok(all.length >= 5);
    const mine = await vd.list(G, { targetId: 'U1', status: 'decided' });
    assert.strictEqual(mine.length, 1); assert.strictEqual(mine[0].votes.length, 2);
  });

  await test('доступ в панели: смотреть — право модерации, отменять — право действий', () => {
    const access = require('../web/utils/access');
    assert.deepStrictEqual([].concat(access.scopeFor('GET', '/moderation-verdicts')), ['moderation.read']);
    assert.deepStrictEqual([].concat(access.scopeFor('GET', '/moderation-member/123456789012345678')), ['moderation.read']);
    assert.deepStrictEqual([].concat(access.scopeFor('POST', '/moderation-member/view')), ['moderation.read']);
    assert.deepStrictEqual([].concat(access.scopeFor('POST', '/moderation-verdicts/5/cancel')), ['moderation.act']);
    assert.strictEqual(access.scopeFor('POST', '/moderation-verdicts/abc/cancel'), null);
  });

  await test('страницы панели: вердикты, участник, сохранение вида и отмена', async () => {
    const express = require('express');
    const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
    app.use(express.urlencoded({ extended: true }));
    app.use((q, r, n) => { q.user = { id: '100000000000000009', username: 'admin' }; r.locals.user = q.user; n(); });
    app.use('/dashboard', require('../web/routes/dashboard'));
    const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/dashboard/${G}`;
    try {
      let r = await fetch(`${base}/moderation-verdicts`); let html = await r.text();
      assert.strictEqual(r.status, 200); assert.ok(html.includes('грубит в чате'), 'вердикт в таблице');
      r = await fetch(`${base}/moderation-verdicts?status=open`); html = await r.text();
      assert.ok(!html.includes('грубит в чате'), 'фильтр по статусу');
      r = await fetch(`${base}/moderation-member/U1`.replace('U1', '123')); assert.strictEqual(r.status, 404);
      const open = (await vd.open(guild, settings, { targetId: '300000000000000001', createdBy: 'M1', reason: 'через панель' })).verdict;
      r = await fetch(`${base}/moderation-member/300000000000000001`); html = await r.text();
      assert.strictEqual(r.status, 200); assert.ok(html.includes('через панель'));
      r = await fetch(`${base}/moderation-member/view`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'kinds=verdicts&period=30&limit=10&order=old&style=detailed&userId=300000000000000001', redirect: 'manual' });
      assert.ok(r.status === 302 || r.status === 303 || r.status === 200, `status ${r.status}`);
      const saved = await h.viewOf('100000000000000009');
      assert.deepStrictEqual([saved.kinds, saved.period, saved.limit, saved.order], [['verdicts'], '30', 10, 'old']);
      r = await fetch(`${base}/moderation-verdicts/${open.id}/cancel`, { method: 'POST', redirect: 'manual' });
      await open.reload(); assert.strictEqual(open.status, 'cancelled');
    } finally { srv.close(); }
  });

  console.log(results.join('\n'));
  const total = results.length;
  console.log(`\n${total - failed}/${total} passed`);
  await db.sequelize.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
