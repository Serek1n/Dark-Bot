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
    assert.strictEqual(t('Розыгрыш №5 начался в <#1> и закончится через 1 д.'), 'Giveaway #5 has started in <#1> and ends in 1 д.'.replace(' д', ' д'));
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

  await test('commands in Russian too: /баланс next to /balance, Russian subcommands and options; they run as the English ones', async () => {
    const names = require('../i18n/commandNames');
    const { loadCommands } = require('../bot/handlers/loadCommands');
    const cmds = loadCommands();
    assert.deepStrictEqual(names.problems([...cmds.values()]), [], 'valid, unique names');
    const bodies = require('../bot/modules/commandSync').commandBodies(cmds);
    const chat = bodies.filter((b) => !b.type || b.type === 1); const menus = bodies.filter((b) => b.type === 2 || b.type === 3);
    assert(chat.length <= 100, 'Discord allows 100 slash commands: ' + chat.length);
    assert(menus.filter((b) => b.type === 2).length <= 5 && menus.filter((b) => b.type === 3).length <= 5, 'context menus are not doubled');
    assert(chat.some((b) => b.name === 'balance') && chat.some((b) => b.name === 'баланс'), 'both');
    const english = [...cmds.values()].filter((c) => { const j = c.data.toJSON(); return !j.type || j.type === 1; });
    assert.strictEqual(chat.length, english.length * 2, 'every slash command has its Russian copy');
    const mod = chat.find((b) => b.name === 'модерация');
    const warn = mod.options.find((o) => o.name === 'предупреждение');
    assert(warn && warn.options.some((o) => o.name === 'участник') && warn.options.some((o) => o.name === 'причина'), 'subcommand and options in Russian');
    assert(warn.description_localizations?.['en-US'], 'English descriptions on the copy too');
    assert(menus.find((m) => m.name === 'Profile').name_localizations.ru === 'Профиль', 'menus: a Russian name for Russian clients');
    // /модерация предупреждение участник:@x причина:спам → mod warn user reason
    const user = { id: '42', username: 'x' };
    const i = {
      commandName: 'модерация', client: {},
      options: { data: [{ name: 'предупреждение', type: 1, options: [{ name: 'участник', type: 6, value: '42', user }, { name: 'причина', type: 3, value: 'спам' }] }], resolved: {} }
    };
    assert(names.normalize(i, cmds));
    assert.strictEqual(i.commandName, 'mod');
    assert.strictEqual(i.options.getSubcommand(), 'warn');
    assert.strictEqual(i.options.getUser('user').id, '42');
    assert.strictEqual(i.options.getString('reason'), 'спам');
    const en = { commandName: 'balance', options: { data: [] } };
    assert.strictEqual(names.normalize(en, cmds), false, 'English ones are left alone');
    // a level's amount is «количество», the voice room's limit «мест»
    const lvl = chat.find((b) => b.name === 'уровень').options.find((o) => o.name === 'добавить');
    assert(lvl.options.some((o) => o.name === 'количество'));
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
    const pages = ['overview', 'features', 'leveling', 'economy', 'channel-boosts', 'shop', 'moderation', 'moderation-punishments', 'moderation-warnings', 'moderation-auto', 'moderation-reports', 'moderation-appeals', 'moderation-log', 'moderation-settings', 'logs', 'automod', 'welcome', 'reaction-roles', 'interactive', 'custom-commands', 'temp-voice', 'temp-voice-rooms', 'temp-voice-panel', 'temp-voice-access', 'temp-voice-roles', 'temp-voice-auto', 'temp-voice-stats', 'temp-voice-settings', 'achievements', 'achievements-catalog', 'achievements-edit', 'achievements-members', 'achievements-settings', 'alerts', 'webhooks', 'events', 'music', 'community', 'changelog'];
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

  server.close();
  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
