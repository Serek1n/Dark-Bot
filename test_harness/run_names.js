// Slash command names (English, flat): registration shape and that each name reaches the right action.
process.env.DATABASE_PATH = './data/test_names.sqlite';
const fs = require('fs');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const { makeInteraction, makeUser } = require('./mock');
(async () => {
  await require('../db').init();
  const cmds = require('../bot/handlers/loadCommands').loadCommands();
  const results = [];
  const test = async (l, f) => { try { await f(); results.push({ l, ok: true }); } catch (e) { results.push({ l, ok: false, e: e.message }); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const text = (i) => JSON.stringify(i._replies);
  const run = async (name, opts = {}) => { const i = makeInteraction({ subcommand: 'IGNORED', ...opts }); await cmds.get(name).execute(i); return i; };

  await test('exactly the expected commands are registered, old names are gone', async () => {
    const names = [...cmds.keys()].sort();
    assert(names.join() === ['8ball', 'Allow picture', 'Ban picture', 'Mark helpful', 'Profile', 'Report member', 'Report message', 'Shared verdict', 'achievements', 'appeal', 'assistant', 'auction', 'balance', 'blackjack', 'board', 'bounty', 'calc', 'coinflip', 'daily', 'deal', 'diagnostics', 'dice', 'gamestats', 'gift', 'giveaway', 'help', 'history', 'kudos', 'level', 'lfg', 'lockdown', 'meet', 'mod', 'pay', 'platform', 'play', 'playlist', 'poll', 'profile', 'queue', 'remind', 'repeat', 'report', 'rps', 'quests', 'serverinfo', 'setup', 'shop', 'space', 'stage', 'stats', 'temprole', 'passport', 'ticket', 'tictactoe', 'top', 'tournament', 'userinfo', 'verdict', 'voice', 'vote', 'webhook', 'wiki', 'work'].sort().join(), names.join());
  });
  await test('all names/options are valid for Discord (lowercase, 1-32 chars) and descriptions <= 100', async () => {
    const re = /^[-_\p{L}\p{N}]{1,32}$/u;
    for (const [n, c] of cmds) {
      const j = c.data.toJSON(); if (j.type === 2 || j.type === 3) { /* right-click menu entries: capitals and spaces are allowed */ assert(j.name.length <= 32, 'ctx name'); continue; }
      const walk = (o) => { assert(re.test(o.name) && o.name === o.name.toLowerCase(), 'bad name ' + o.name); assert(!o.description || o.description.length <= 100, 'long description ' + o.name); (o.options || []).forEach(walk); };
      walk(j);
    }
  });
  await test('/daily, /balance, /pay', async () => {
    assert(text(await run('daily', { user: makeUser('n1') })).includes('Награда получена'), 'daily');
    const bal = await run('balance', { user: makeUser('n1') }); // the card (a picture), or the embed when drawing fails
    assert(bal._replies.some((r) => r.files && r.files.length) || text(bal).includes('Баланс'), 'balance');
    const pay = await run('pay', { user: makeUser('n1'), options: { 'user': makeUser('n2'), 'amount': 10 } });
    assert(text(pay).includes('Перевод выполнен'), text(pay));
  });
  await test('/profile and /top', async () => {
    const p = await run('profile'); assert(p._replies.length > 0, 'profile no reply');
    const t = await run('top', { options: { 'rating': 'total' } }); assert(t._replies.length > 0, 'top no reply');
  });
  await test('/play asks to join a voice channel when the user is not in one', async () => {
    assert(text(await run('play', { options: { 'query': 'x' } })).includes('голосовой канал'), 'music');
  });
  await test('/mod subcommands reach the actions', async () => {
    const g = require('./mock').makeGuild();
    const w = makeInteraction({ guild: g, subcommand: 'warn', options: { 'user': makeUser('victim'), 'reason': 'x' } });
    await cmds.get('mod').execute(w); assert(text(w).includes('предупреждение'), text(w));
    const l = makeInteraction({ guild: g, subcommand: 'warnings', options: { 'user': makeUser('victim') } });
    await cmds.get('mod').execute(l); assert(l._replies.length > 0, 'list');
    const s = makeInteraction({ subcommand: 'ban', options: { 'user': makeUser('user1') } });
    await cmds.get('mod').execute(s); assert(text(s).includes('самого себя'), text(s));
  });
  await test('/assistant answers privately with a localized guide and mascot avatar', async () => {
    const { MessageFlags } = require('discord.js');
    const interaction = makeInteraction({ options: { question: 'Как пользоваться вебхуками?' } });
    interaction.guildId = interaction.guild.id;
    interaction.locale = 'ru';
    const defer = interaction.deferReply;
    interaction.deferReply = function (payload) {
      assert(payload.flags === MessageFlags.Ephemeral, 'private response');
      return defer.call(this);
    };
    await cmds.get('assistant').execute(interaction);
    const reply = interaction._replies[0];
    const embed = reply.embeds[0].toJSON();
    assert(interaction.deferred && embed.description.includes('Управлять вебхуками'), 'knowledge base answer');
    assert(embed.author.name === 'Даск — помощник Dark-Bot', 'localized mascot name');
    assert(embed.author.icon_url === 'attachment://wave.png' && fs.existsSync(reply.files[0]), 'mascot avatar');
    assert(reply.allowedMentions.parse.length === 0, 'no pings');
  });
  await test('Dusk resolves commands, exact panel settings and follow-ups from product sources', async () => {
    const mascot = require('../bot/modules/mascot');
    const product = require('../bot/modules/productKnowledge');
    const panel = require('../bot/modules/panelKnowledge');
    for (const [page] of panel.pages()) assert(product.get('dark-page-' + page)?.body, 'page guide: ' + page);
    const command = await mascot.ask('/модерация предупреждение', { lang: 'en', commandLang: 'ru' });
    assert(command.article.title === '/модерация предупреждение' && command.article.body.includes('required'), 'command options and localized naming');
    assert(product.get(command.article.slug, 'en', 'ru').title === command.article.title, 'deep command topic can reopen');
    const setting = await mascot.ask('Where can I change the command language?', { lang: 'en' });
    assert(setting.article.page === 'settings' && setting.article.setting === 'Command language', 'index finds the actual field');
    const followup = await mascot.ask('where do i find it?', { lang: 'en', previous: setting.article.slug, previousSetting: setting.article.setting });
    assert(followup.article.setting === 'Command language', 'follow-up keeps the anchor');
    const together = await mascot.ask('Как пользоваться вебхуками и проверять логи?');
    assert(together.article.slug === 'dark-webhooks' && together.sections[0]?.slug === 'dark-logs', 'both questions get an answer');
    const current = await mascot.ask('What is the current version?', { lang: 'en' });
    assert(current.article.body.includes(require('../version.json').bot), 'release comes from current files');
    assert((await mascot.ask('Что нового?')).article?.slug === 'dark-updates' && !product.findFor('Что нового?'), 'short release question is specific to Dusk');
    assert((await mascot.ask('Что добавили в последнем обновлении?')).article?.slug === 'dark-updates', 'inflected release question');
    assert((await mascot.ask('Где настроить лимит токенов?')).article?.slug === 'dark-ai-budget', 'token limit points to its guide');
    assert((await mascot.ask('Почему бот выдал предупреждение, но не удалил сообщение?')).article?.slug === 'dark-automod', 'failed deletion points to automod');
    const context = await mascot.ask('Где контекстное меню?', { commandLang: 'ru' });
    assert(context.article.body.includes('Пожаловаться на участника'), 'current Discord context menu inventory');
    const outside = await mascot.ask('Сколько спутников у Нептуна?', { previous: setting.article.slug });
    assert(!outside.article && outside.topics.length, 'context is not forced onto unrelated questions');
  });

  await test('Dusk recognizes article titles and everyday questions across modules', async () => {
    const { ask } = require('../bot/modules/mascot');
    const { findFor } = require('../bot/modules/productKnowledge');
    for (const article of require('../knowledge/dark-bot.json')) {
      for (const [lang, prefix] of [['ru', 'Расскажи про '], ['en', 'Tell me about ']]) {
        const query = prefix + article[lang].title + '?';
        assert((await ask(query, { lang })).article?.slug === 'dark-' + article.key, query);
      }
    }
    for (const [query, key] of [
      ['как работает ии?.', 'ai-overview'], ['How does AI work?', 'ai-overview'],
      ['How can I enable the AI companion?', 'chat-ai'], ['как работает ии для модерации?', 'ai-moderation'],
      ['как работает антиспам?', 'automod'], ['как начисляется xp?', 'levels'],
      ['как пользоваться панелью?', 'panel'], ['где настройки?', 'basic-settings'],
      ['как работают временные войсы?', 'voice'], ['как настроить роли?', 'roles'],
      ['как настроить уведомления о стриме?', 'alerts'], ['как управлять доступом?', 'panel-access'],
      ['как запланировать отправку?', 'message-scheduling']
    ]) assert((await ask(query)).article?.slug === 'dark-' + key, query);
    assert(!findFor('Как работает ИИ?'), 'general chat does not take the Dusk-only shortcut');
  });

  await test('Dusk can open topic buttons and limits private server diagnostics to administrators', async () => {
    const { PermissionFlagsBits } = require('discord.js');
    const create = (admin) => {
      const i = makeInteraction({ options: { question: 'Почему не работают логи?' } });
      i.guildId = i.guild.id;
      i.locale = 'ru';
      i.memberPermissions = { has: (permission) => admin && permission === PermissionFlagsBits.ManageGuild };
      return i;
    };
    const command = cmds.get('assistant');
    const viewer = create(false);
    await command.execute(viewer);
    assert(!viewer._replies[0].embeds[0].toJSON().fields, 'ordinary member receives general help');
    const admin = create(true);
    await command.execute(admin);
    assert(admin._replies[0].embeds[0].toJSON().fields?.some((item) => item.name === 'На этом сервере'), 'administrator sees server status');
    const button = create(false);
    button.customId = 'dusk:dark-page-settings';
    button.deferUpdate = async () => { button.deferred = true; };
    await command.handleTopicButton(button);
    assert(button.deferred && button._replies[0].embeds[0].toJSON().description.includes('В веб-панели'), 'topic button replaces the answer');
  });
  await test('/help answers', async () => { assert((await run('help'))._replies.length > 0, 'help'); });

  results.forEach((r) => console.log(r.ok ? '✅' : '❌', r.l, r.ok ? '' : '\n   ' + r.e));
  console.log(`\nИтого: ${results.filter((r) => r.ok).length}/${results.length} прошли успешно`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
