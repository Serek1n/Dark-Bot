// English: every Russian text of the bot and the panel has a translation; servers set to English get messages, embeds,
// buttons, modals and pictures in English; the panel renders in English for viewers who chose it; slash commands carry
// English descriptions for English Discord clients.
process.env.DATABASE_PATH = './data/test_i18n.sqlite';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const d = require('discord.js');
const G = '777000000000000001', CH = '800000000000000001', R1 = '600000000000000001';
const stub = (rel, exports) => { const f = require.resolve(path.join('..', 'web', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('middleware/ensureAuth.js', { ensureAuth: (q, s, n) => n() });
stub('middleware/ensureGuildAccess.js', { ensureGuildAccess: (q, s, n) => { q.guildAccess = { owner: true }; n(); } });
stub('discordApi.js', {
  getBotGuildIds: async () => new Set([G]), getBotGuilds: async () => new Map([[G, { id: G, name: 'Night Club', icon: null }]]), getUsers: async (ids) => Object.fromEntries(ids.map((id) => [id, { id, name: 'Alice' }])),
  getGuildChannels: async () => [{ id: CH, name: 'general', type: 0 }, { id: '800000000000000002', name: 'Lobby', type: 2 }, { id: '800000000000000003', name: 'Games', type: 4 }, { id: '800000000000000004', name: 'logs', type: 15 }],
  getGuildRoles: async () => [{ id: R1, name: 'Members', position: 1 }],
  getGuild: async (id) => ({ id, name: 'Night Club', icon: null, approximate_member_count: 10 }),
  botApi: { get: require('./ownerGuild').ownerGet(G, [R1]), post: async () => ({ data: {} }), delete: async () => ({}), put: async () => ({}) }
});
// stand-ins for Discord's own send/reply: the translator wraps whatever is there, so the payload it hands over can be checked
const sent = [];
for (const [cls, m] of [[d.BaseGuildTextChannel, 'send'], [d.DMChannel, 'send'], [d.CommandInteraction, 'reply'], [d.MessageComponentInteraction, 'update'], [d.CommandInteraction, 'showModal'], [d.MessageManager, 'edit']]) {
  cls.prototype[m] = async function (...args) { sent.push({ m, args }); return args; };
}
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }

(async () => {
  const db = require('../db'); await db.init();
  const i18n = require('../i18n');
  const client = { guilds: { cache: new Map([['GEN', { preferredLocale: 'en-US' }], ['GRU', { preferredLocale: 'ru' }]]) }, emit() { return true; } };
  require('../i18n/discord').install(client);

  await test('every Russian text of the bot, the panel and its scripts has an English translation', async () => {
    const m = require('../i18n/check').missing();
    assert.strictEqual(m.length, 0, m.slice(0, 5).map((x) => `${x.file}: ${x.text}`).join(' | '));
    const EN = require('../i18n/en.json');
    const tk = (s) => (s.match(/⟦\d+⟧|\{\d+\}|\{[a-zA-Z]+\}/g) || []).sort().join();
    const bad = Object.entries(EN).filter(([ru, en]) => tk(ru) !== tk(en));
    assert.strictEqual(bad.length, 0, 'placeholders kept: ' + bad.slice(0, 3).map(([k]) => k).join(' | '));
  });

  await test('no new orphaned keys in en.json (left from removed or renamed screens)', async () => {
    const { orphans } = require('../i18n/check');
    const base = require('../i18n/orphans-baseline.json').orphans;
    const now = orphans();
    assert(now.length <= base, `${now.length} orphaned keys, the baseline is ${base}: remove the keys of texts that are gone (node i18n/check.js --orphans)`);
  });

  await test('texts built from parts are translated: templates, joined lines, glued phrases; names stay', async () => {
    const t = (s) => i18n.toEnglish(s, true);
    const { formatDuration } = require('../bot/utils/duration');
    const enDuration = (ms) => i18n.runWith({ lang: 'en' }, () => formatDuration(ms));
    assert.strictEqual(enDuration(0), '0s');
    assert.strictEqual(t(`Розыгрыш №5 начался в <#1> и закончится через ${enDuration(86400000)}.`), 'Giveaway #5 has started in <#1> and ends in 1 d.');
    assert.strictEqual(t('Уровень <@1>: 3 → **5**.\nРоли за уровни обновлены.'), 'Level of <@1>: 3 → **5**.\nLevel roles updated.');
    assert.strictEqual(t('Добро пожаловать, <@1>, на сервере **Клуб**!'), 'Welcome, <@1>, to **Клуб**!', 'the server name stays');
    assert.strictEqual(t('⚠️ <@1>, сообщение удалено: запрещённое слово. Выдано: мут на 10 мин.'), '⚠️ <@1>, your message was deleted: a banned word. Given: mute for 10 min.');
    assert.strictEqual(t('Вася'), 'Вася'); assert.strictEqual(t('> магазин'), '> магазин', 'quoted words of people stay');
    assert.strictEqual(i18n.toEnglish('магазин', false), 'shop'); assert.strictEqual(i18n.toEnglish('Мой магазин', false), 'Мой магазин', 'without loose: only whole known texts');
  });

  await test('server language: chosen in the panel, or by the server\'s Discord language; defaults switch, own texts stay', async () => {
    i18n.setGuildLang('GEN', 'auto'); i18n.setGuildLang('GRU', 'auto'); i18n.setGuildLang('X', 'en'); i18n.setGuildLang('Y', 'ru');
    assert.deepStrictEqual(['GEN', 'GRU', 'X', 'Y'].map(i18n.langOf), ['en', 'ru', 'en', 'ru']);
    const row = await db.GuildSettings.create({ guildId: 'S1', welcomeMessage: 'Мой текст' });
    assert.strictEqual(row.language, 'auto', 'a new server follows Discord');
    const { switchDefaults } = require('../i18n/settings');
    const changed = switchDefaults(row, 'en');
    assert(changed.includes('leaveMessage') && changed.includes('currencyName') && row.currencyName === 'coins' && row.welcomeMessage === 'Мой текст', JSON.stringify(changed));
    switchDefaults(row, 'ru'); assert.strictEqual(row.currencyName, 'монеты');
    row.language = 'en'; await row.save(); assert.strictEqual(i18n.langOf('S1'), 'en', 'the map follows the database');
  });

  await test('everything the bot sends on an English server is English: embeds, buttons, menus, modals; names, links and typed values stay', async () => {
    sent.length = 0;
    const ch = Object.create(d.TextChannel.prototype); Object.defineProperty(ch, 'guildId', { value: 'X' });
    const embed = new d.EmbedBuilder().setTitle('Покупка совершена').setDescription('Ваш баланс: 10 монеты · 2 кристаллы').addFields({ name: 'Ваш товар', value: 'Ключ: абв' }).setFooter({ text: 'Остаток: 5 монеты' }).setURL('https://x.ru/путь');
    const row = new d.ActionRowBuilder().addComponents(new d.ButtonBuilder().setCustomId('shop:buy:1').setLabel('Купить').setStyle(1), new d.ButtonBuilder().setCustomId('c').setLabel('Отмена').setStyle(2));
    const menu = new d.ActionRowBuilder().addComponents(new d.StringSelectMenuBuilder().setCustomId('m').setPlaceholder('Выберите, что купить').addOptions({ label: 'Мои покупки', value: 'мои', description: 'Таблица лидеров' }));
    await ch.send({ content: 'Магазин', embeds: [embed], components: [row, menu] });
    const p = sent[0].args[0]; const e = p.embeds[0];
    assert(p.content === 'Shop' && e.title === 'Purchase complete' && e.description === 'Your balance: 10 coins · 2 crystals' && e.fields[0].name === 'Your item' && e.footer.text === 'Left: 5 coins' && e.url === 'https://x.ru/путь', JSON.stringify(p));
    assert(e.fields[0].value === 'Ключ: абв', 'what the admin wrote (a key) stays');
    assert(p.components[0].components[0].label === 'Buy' && p.components[0].components[0].custom_id === 'shop:buy:1' && p.components[1].components[0].placeholder === 'Choose what to buy' && p.components[1].components[0].options[0].value === 'мои', JSON.stringify(p.components));
    const ru = Object.create(d.TextChannel.prototype); Object.defineProperty(ru, 'guildId', { value: 'Y' });
    await ru.send({ content: 'Магазин' }); assert.strictEqual(sent[1].args[0].content, 'Магазин', 'Russian servers are untouched');
  });

  await test('interactions: the server\'s language; in DMs the person\'s Discord language; modal fields keep what was typed', async () => {
    sent.length = 0;
    const it = Object.create(d.ChatInputCommandInteraction.prototype); Object.defineProperty(it, 'guildId', { value: 'X' });
    await it.reply({ content: 'Участник не найден.', flags: 64 });
    const dm = Object.create(d.ChatInputCommandInteraction.prototype); Object.defineProperties(dm, { guildId: { value: null }, locale: { value: 'en-GB' } });
    await dm.reply('Эта команда работает только на сервере.');
    const modal = new d.ModalBuilder().setCustomId('m').setTitle('Новый вебхук').addComponents(new d.ActionRowBuilder().addComponents(new d.TextInputBuilder().setCustomId('n').setLabel('Имя (до 32 символов)').setStyle(1).setValue('Новости')));
    await it.showModal(modal);
    assert.strictEqual(sent[0].args[0].content, 'Member not found.');
    assert.strictEqual(sent[1].args[0], 'This command only works on a server.');
    const m = sent[2].args[0]; const input = m.components[0].components[0];
    assert(m.title === 'New webhook' && input.label === 'Name (up to 32 characters)' && input.value === 'Новости', JSON.stringify(m));
  });

  await test('events run "inside" their server: DMs and durations follow its language; pictures are drawn in English', async () => {
    const seen = [];
    const fake = { emit(event, ...a) { seen.push([i18n.currentLang(), require('../bot/utils/duration').formatDuration(90 * 60000)]); return true; }, guilds: client.guilds };
    require('../i18n/discord').install(fake);
    fake.emit('messageCreate', { guildId: 'X' }); fake.emit('messageCreate', { guildId: 'Y' });
    assert.deepStrictEqual(seen, [['en', '1 h 30 min'], ['ru', '1 ч 30 мин']]);
    const { createCanvas } = require('@napi-rs/canvas'); const ctx = createCanvas(10, 10).getContext('2d');
    const drawn = []; const realMeasure = Object.getPrototypeOf(ctx).measureText;
    i18n.runWith({ guildId: 'X', lang: null }, () => drawn.push(ctx.measureText('уровень').width, ctx.measureText('level').width));
    assert.strictEqual(drawn[0], drawn[1], 'the same width: the word was drawn in English');
    assert(realMeasure.__i18n);
  });

  await test('slash commands: English descriptions and choice names for English clients; Russian stays the default', async () => {
    const { localizeCommand } = require('../i18n/discord');
    const { loadCommands } = require('../bot/handlers/loadCommands');
    let checked = 0;
    for (const c of loadCommands().values()) {
      const j = localizeCommand(c.data.toJSON());
      const walk = (o) => {
        if (o.description && /[А-Яа-яЁё]/.test(o.description)) { assert(o.description_localizations?.['en-US'] && o.description_localizations['en-US'].length <= 100 && !/[А-Яа-яЁё]/.test(o.description_localizations['en-US']), `${j.name}: ${o.description}`); checked++; }
        (o.choices || []).forEach((ch) => { if (/[А-Яа-яЁё]/.test(ch.name)) assert(ch.name_localizations?.['en-US'], ch.name); });
        (o.options || []).forEach(walk);
      };
      walk(j);
    }
    assert(checked > 100, 'descriptions checked: ' + checked);
    // names stay English for everyone: no translated command, menu or option names
    for (const c of loadCommands().values()) {
      const j = localizeCommand(c.data.toJSON());
      const walk = (o) => { assert(!o.name_localizations || o.value !== undefined, `${j.name}: name ${o.name} is localized`); assert(!/[А-Яа-яЁё]/.test(o.name) || o.value !== undefined, o.name); (o.options || []).forEach(walk); };
      walk(j);
    }
  });

  await test('commands: Russian names for a Russian Discord, English for the rest — one set each, no copies', async () => {
    const names = require('../i18n/commandNames');
    const { loadCommands } = require('../bot/handlers/loadCommands');
    const cmds = loadCommands();
    assert.deepStrictEqual(names.problems([...cmds.values()]), [], 'valid, unique names');
    const bodies = require('../bot/modules/commandSync').guildBodies(cmds, 'auto');
    assert.strictEqual(bodies.length, cmds.size, 'each command once');
    assert(!bodies.some((b) => /[А-Яа-яЁё]/.test(b.name)), 'the names themselves stay English');
    const bal = bodies.find((b) => b.name === 'balance'); assert.strictEqual(bal.name_localizations.ru, 'баланс');
    const warn = bodies.find((b) => b.name === 'mod').options.find((o) => o.name === 'warn');
    assert.strictEqual(warn.name_localizations.ru, 'предупреждение');
    assert.strictEqual(warn.options.find((o) => o.name === 'user').name_localizations.ru, 'участник');
    // English is the base for every Discord language but Russian: no English names over Russian descriptions
    assert(!/[А-Яа-яЁё]/.test(warn.description) && /[А-Яа-яЁё]/.test(warn.description_localizations?.ru || ''), 'English description, Russian in ru: ' + warn.description);
    const cyrBase = []; const walkBase = (o, p) => { if (/[А-Яа-яЁё]/.test(o.description || '')) cyrBase.push(p + o.name); (o.choices || []).forEach((ch) => { if (/[А-Яа-яЁё]/.test(ch.name)) cyrBase.push(p + o.name + ':' + ch.name); }); (o.options || []).forEach((x) => walkBase(x, p + o.name + ' ')); };
    bodies.forEach((b) => walkBase(b, ''));
    assert.deepStrictEqual(cyrBase, [], 'no Russian left in the base texts');
    assert(!JSON.stringify(bodies).includes('"en-US"'), 'English is the base, not a locale');
    assert.strictEqual(bodies.find((b) => b.name === 'level').options.find((o) => o.name === 'add').options.find((o) => o.name === 'amount').name_localizations.ru, 'количество');
    assert.strictEqual(bodies.find((b) => b.name === 'Profile').name_localizations.ru, 'Профиль', 'menus too');
    // every command, subcommand and option has its Russian name
    const walk = (o, path) => { assert(o.name_localizations?.ru || o.name === 'id', 'no Russian name: ' + [...path, o.name].join(' ')); (o.options || []).filter((x) => x.type !== undefined).forEach((x) => walk(x, [...path, o.name])); };
    bodies.filter((b) => !b.type || b.type === 1).forEach((b) => walk(b, []));
  });

  await test('commands: the server chooses the command language — Russian or English for everyone, names come back English', async () => {
    const names = require('../i18n/commandNames');
    const sync = require('../bot/modules/commandSync');
    const { loadCommands } = require('../bot/handlers/loadCommands');
    const cmds = loadCommands();
    const ru = sync.guildBodies(cmds, 'ru');
    const en = sync.guildBodies(cmds, 'en');
    assert.strictEqual(ru.length, cmds.size); assert.strictEqual(en.length, cmds.size);
    const has = (o, key) => JSON.stringify(o).includes(`"${key}"`);
    // ru: Russian names everywhere, no localizations (an English Discord sees the same)
    assert(ru.some((b) => b.name === 'баланс') && !ru.some((b) => b.name === 'balance'));
    assert(ru.some((b) => b.name === 'Профиль'), 'menus in Russian');
    assert(!ru.some((b) => has(b, 'name_localizations') || has(b, 'description_localizations')), 'no localizations in ru');
    // en: English names and descriptions, nothing Russian left in names or descriptions
    const bal = en.find((b) => b.name === 'balance');
    assert(bal && !/[А-Яа-яЁё]/.test(bal.description), 'English description: ' + bal.description);
    assert(!en.some((b) => has(b, 'name_localizations')), 'no Russian names in en');
    const cyr = []; const walk = (o, p) => { if (/[А-Яа-яЁё]/.test(o.name)) cyr.push(p + o.name); (o.options || []).forEach((x) => walk(x, p + o.name + ' ')); };
    en.forEach((b) => walk(b, ''));
    assert.deepStrictEqual(cyr, [], 'English names');
    // no global-only fields on server commands; the global set is only the DM commands, for DMs
    assert(![...ru, ...en].some((b) => b.contexts || b.integration_types));
    const glob = sync.globalBodies(cmds);
    assert(glob.length >= 1 && glob.every((b) => JSON.stringify(b.contexts) === '[1]'), 'global: DMs only');
    // the interaction from a Russian server runs as the English command
    names.resetReverse();
    const { CommandInteractionOptionResolver } = require('discord.js');
    const warnRu = ru.find((b) => b.name === names.COMMANDS.mod);
    const sub = warnRu.options.find((o) => o.name === 'предупреждение');
    const userOpt = sub.options.find((o) => o.name === 'участник');
    const i = { commandName: warnRu.name, client: null, isContextMenuCommand: () => false,
      options: new CommandInteractionOptionResolver(null, [{ name: sub.name, type: 1, options: [{ name: userOpt.name, type: 6, value: '42' }] }], {}) };
    assert.strictEqual(names.normalize(i, cmds), true);
    assert.strictEqual(i.commandName, 'mod');
    assert.strictEqual(i.options.getSubcommand(), 'warn');
    assert.strictEqual(i.options.get('user').value, '42');
    const menu = { commandName: 'Профиль', isContextMenuCommand: () => true };
    assert.strictEqual(names.normalize(menu, cmds), true); assert.strictEqual(menu.commandName, 'Profile');
    const plain = { commandName: 'balance' }; assert.strictEqual(names.normalize(plain, cmds), false);
  });

  await test('commands: each server gets its set once, a changed language is sent again, others untouched', async () => {
    const sync = require('../bot/modules/commandSync');
    const fs = require('fs');
    const { loadCommands } = require('../bot/handlers/loadCommands');
    const saved = fs.existsSync(sync.file) ? fs.readFileSync(sync.file) : null;
    try { fs.unlinkSync(sync.file); } catch { /* none */ }
    const sent = {}; let globalSent = null;
    const guild = (id) => ({ id, commands: { set: async (b) => { sent[id] = b; } } });
    const client = { commands: loadCommands(), application: { commands: { set: async (b) => { globalSent = b; } } },
      guilds: { cache: new Map([['cs1', guild('cs1')], ['cs2', guild('cs2')]]) } };
    await db.GuildSettings.findOrCreate({ where: { guildId: 'cs1' } });
    await db.GuildSettings.update({ commandLang: 'ru' }, { where: { guildId: 'cs1' } });
    try {
      assert.strictEqual(await sync.syncCommands(client, { spacing: 0 }), 3);
      assert(sent.cs1.some((b) => b.name === 'баланс'), 'ru server'); assert(sent.cs2.some((b) => b.name === 'balance' && b.name_localizations?.ru), 'auto server');
      assert(globalSent.length >= 1);
      for (const k of Object.keys(sent)) delete sent[k]; globalSent = null;
      assert.strictEqual(await sync.syncCommands(client, { spacing: 0 }), 0, 'nothing changed — nothing sent');
      await db.GuildSettings.update({ commandLang: 'en' }, { where: { guildId: 'cs1' } });
      assert.strictEqual(await sync.syncCommands(client, { spacing: 0 }), 1);
      assert(sent.cs1 && !sent.cs2 && !globalSent, 'only the changed server');
      assert(!sent.cs1.some((b) => b.name_localizations));
    } finally {
      if (saved) fs.writeFileSync(sync.file, saved); else try { fs.unlinkSync(sync.file); } catch { /* none */ }
    }
  });

  // ---------- panel ----------
  const express = require('express');
  const app = express(); app.set('view engine', 'ejs'); app.set('views', path.join(__dirname, '..', 'web', 'views'));
  Object.assign(app.locals, { assetV: 'x', tplRef: require('../bot/utils/replacers').REFERENCE, termText: require('../bot/utils/duration').formatTerm, errorTexts: require('../bot/utils/discordErrors').ERROR_TEXT });
  const pi = require('../web/i18n');
  app.use(pi.englishScripts); app.use(express.static(path.join(__dirname, '..', 'web', 'public')));
  app.use((q, r, n) => { r.locals.reqPath = q.originalUrl; n(); });
  app.use(pi.panelLanguage); app.get('/lang/:lang', pi.switchLanguage);
  app.use(express.urlencoded({ extended: true })); app.use(require('./ownerGuild').asOwner);
  app.use('/dashboard', require('../web/routes/dashboard'));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  const get = (p, lang) => fetch(base + p, { headers: lang ? { cookie: `lang=${lang}` } : {} }).then(async (r) => ({ status: r.status, text: await r.text() }));
  await db.GuildSettings.findOrCreate({ where: { guildId: G } });

  await test('panel in English: every page renders, with no Russian left outside names of the server', async () => {
    const pages = ['overview', 'features', 'leveling', 'economy', 'channel-boosts', 'shop', 'moderation', 'moderation-punishments', 'moderation-warnings', 'moderation-auto', 'moderation-reports', 'moderation-appeals', 'moderation-log', 'moderation-settings', 'logs', 'automod', 'welcome', 'custom-commands', 'temp-voice', 'temp-voice-rooms', 'temp-voice-panel', 'temp-voice-access', 'temp-voice-roles', 'temp-voice-auto', 'temp-voice-stats', 'temp-voice-settings', 'achievements', 'achievements-catalog', 'achievements-edit', 'achievements-members', 'achievements-settings', 'alerts', 'webhooks', 'events', 'music', 'community', 'changelog'];
    const left = {};
    for (const p of pages) {
      const r = await get(`/dashboard/${G}${p === 'overview' ? '' : '/' + p}`, 'en');
      assert.strictEqual(r.status, 200, p + ' ' + (r.text.match(/<pre>[\s\S]*?<\/pre>|Error[^<]{0,400}/) || [r.text.slice(0, 300)])[0]);
      const visible = r.text.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
      const words = visible.match(/[А-Яа-яЁё][А-Яа-яЁё\s.,«»—-]*/g) || [];
      const real = words.map((w) => w.trim()).filter((w) => w && !/^Русский$/.test(w));
      if (real.length) left[p] = real.slice(0, 4);
    }
    // the changelog is history written in Russian (data), the rest must be clean
    delete left.changelog;
    assert.deepStrictEqual(left, {}, JSON.stringify(left));
  });

  await test('panel: Russian by default for Russian browsers, English for others; the switch remembers and only goes back to this site', async () => {
    const ru = await fetch(`${base}/dashboard/${G}/features`, { headers: { 'accept-language': 'ru-RU,ru;q=0.9' } }).then((r) => r.text());
    const en = await fetch(`${base}/dashboard/${G}/features`, { headers: { 'accept-language': 'en-US,en;q=0.9' } }).then((r) => r.text());
    const enGeneral = await fetch(`${base}/dashboard/${G}/settings`, { headers: { 'accept-language': 'en-US,en;q=0.9' } }).then((r) => r.text());
    assert(ru.includes('Модули') && en.includes('<html lang="en">') && enGeneral.includes('Bot language on the server'), 'by browser');
    const r = await fetch(`${base}/lang/en?next=/dashboard/${G}/shop`, { redirect: 'manual' });
    assert(r.headers.get('set-cookie').includes('lang=en') && r.headers.get('location') === `/dashboard/${G}/shop`);
    for (const evil of ['//evil.com', 'https://evil.com', '/\\evil.com']) assert.strictEqual((await fetch(`${base}/lang/en?next=${encodeURIComponent(evil)}`, { redirect: 'manual' })).headers.get('location'), '/', evil);
    assert(en.includes('/lang/ru?next=') && ru.includes('/lang/en?next='), 'the switch link');
  });

  await test('panel: scripts in English for English pages, the language of the bot is saved with the default texts', async () => {
    const js = await get('/js/ui-nav.js?v=x-en'); const jsRu = await get('/js/ui-nav.js?v=x');
    assert(js.text.includes('Section or setting: shop, pause, swearing') && jsRu.text.includes('Раздел или настройка: магазин'), 'translated script');
    const page = await get(`/dashboard/${G}/features`, 'en'); assert(page.text.includes('/js/ui-nav.js?v=x-en'), 'English pages ask for English scripts');
    const loc = await fetch(`${base}/dashboard/${G}/language`, { method: 'POST', body: new URLSearchParams({ language: 'en' }), redirect: 'manual' }).then((x) => x.headers.get('location'));
    assert(loc.includes('saved'));
    const s = await db.GuildSettings.findByPk(G);
    assert(s.language === 'en' && s.welcomeMessage === 'Welcome, {user}, to **{server}**!' && s.crystalName === 'crystals', s.welcomeMessage);
    assert.strictEqual(i18n.langOf(G), 'en');
    // the command language is saved with it; anything else falls back to «by Discord language»
    await fetch(`${base}/dashboard/${G}/language`, { method: 'POST', body: new URLSearchParams({ language: 'en', commandLang: 'ru' }), redirect: 'manual' });
    assert.strictEqual((await db.GuildSettings.findByPk(G)).commandLang, 'ru');
    await fetch(`${base}/dashboard/${G}/language`, { method: 'POST', body: new URLSearchParams({ language: 'en', commandLang: 'xx' }), redirect: 'manual' });
    assert.strictEqual((await db.GuildSettings.findByPk(G)).commandLang, 'auto');
    assert((await get(`/dashboard/${G}/settings`)).text.includes('name="commandLang"'), 'the setting is on the page');
  });

  await test('panel: every English copy of a template compiles (a translated quote never breaks the code of a page)', async () => {
    const ejs = require('ejs'); const fs = require('fs'); const path = require('path');
    const { translateTemplate } = require('../web/i18n');
    const root = path.join(__dirname, '..', 'web', 'views'); const bad = [];
    const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.ejs')) { try { ejs.compile(translateTemplate(fs.readFileSync(p, 'utf8')), { filename: p }); } catch (e) { bad.push(path.relative(root, p) + ': ' + String(e.message).split('\n').pop()); } } } };
    walk(root);
    assert.deepStrictEqual(bad, []);
    // the case that broke «Levels → Leaderboard»: an apostrophe in an attribute inside a JS string
    const out = translateTemplate(`<%- x ? ' data-drawer="Изменить уровень участника"' : '' %>`);
    assert.strictEqual(ejs.render(out, { x: true, __t: (v) => v }), ' data-drawer="Change a member\'s level"');
  });

  await test('panel: the string reader of web/i18n.js never loses its place in a panel script (a quote inside a /regex/ would hide every text after it from the English panel)', async () => {
    const { jsLiterals } = require('../i18n/templateUnits');
    const dir = path.join(__dirname, '..', 'web', 'public', 'js'); const bad = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
      const code = fs.readFileSync(path.join(dir, f), 'utf8');
      // a '…' or "…" string never spans lines in these scripts: one that does means the reader took a quote in a regex for a string
      for (const l of jsLiterals(code)) if (l.quote !== '`' && l.text.includes('\n')) { bad.push(f + ':' + code.slice(0, l.start).split('\n').length); break; }
    }
    assert.deepStrictEqual(bad, []);
  });

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
