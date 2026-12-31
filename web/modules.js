// The panel's modules: one description of every part of the bot, read by the top menu ("Модули ▾"), the home page,
// the module switches and each module page's header. The on/off flags themselves live in bot/utils/features.js (the bot
// reads the same flags); this file adds what only the panel needs: the group, the icon, the pages, what depends on what,
// and the numbers shown on the home page.
//
// Adding a module = one entry here (+ its flag in features.js if it can be switched off) — the menu, the home page and the
// switch appear by themselves.
const { Op } = require('sequelize');
const { FEATURES } = require('../bot/utils/features');

// Four groups of modules and, apart from them, «Настройки панели»: what belongs to the whole panel, not to a module.
const GROUPS = [
  ['activity', 'Активность и экономика'],
  ['moderation', 'Модерация и безопасность'],
  ['server', 'Сервер и общение'],
  ['tools', 'Инструменты и медиа']
];
const SYSTEM_GROUP = ['system', 'Настройки панели'];

// the icons live in shared/icons.js (one set for the menu, headers, empty lists and the overview)
const { ICONS, svg: icon, badge, channelIcon } = require('../shared/icons');

const where = (guildId, extra) => ({ where: { guildId, ...(extra || {}) } });
const db = () => require('../db');
const n = (v) => Number(v || 0);

// pages: the panel pages of the module, each page belongs to exactly one module (the first is where its name leads);
// [] = commands only. parts: other switches that live inside this module, each with the tab it owns (Магазин inside
// Экономика); a part has no card of its own and no pages of its own. depends: switching this one off is offered for
// these too (they lose their sense without it). stats: the numbers on the home page — [{ value, label }], the first
// one also goes into the module list. field: the on/off flag when the module is not in bot/utils/features.js.
const MOD_PAGES = ['moderation', 'moderation-punishments', 'moderation-warnings', 'moderation-auto', 'moderation-verdicts', 'moderation-log', 'moderation-cluster', 'moderation-settings'];
const LOOK_PAGES = ['appearance', 'appearance-levels', 'appearance-community', 'appearance-fun', 'appearance-mod', 'appearance-cards', 'appearance-panel', 'appearance-members'];
const VOICE_PAGES = ['temp-voice', 'temp-voice-rooms', 'temp-voice-panel', 'temp-voice-access', 'temp-voice-roles', 'temp-voice-auto', 'temp-voice-stats', 'temp-voice-spaces', 'temp-voice-sessions', 'temp-voice-settings'];
const LAYOUT = [
  // ---- Активность и экономика ----
  { key: 'leveling', group: 'activity', pages: ['leveling', 'leveling-rewards', 'channel-boosts', 'leveling-notify', 'leaderboard', 'leveling-data', 'leveling-kudos'],
    keywords: 'опыт xp уровень ранг топ лидерборд множитель благодарность польза kudos навык',
    stats: async (g) => {
      const { MemberProfile, LevelRole } = db();
      const [members, roles] = await Promise.all([MemberProfile.count(where(g)), LevelRole.count(where(g))]);
      return [{ value: members, label: 'участников в системе' }, { value: roles, label: 'ролей за уровни' }];
    } },
  { key: 'achievements', group: 'activity', pages: ['achievements', 'achievements-catalog', 'achievements-edit', 'achievements-members', 'achievements-settings'],
    keywords: 'ачивки награды значки',
    stats: async (g) => {
      const { MemberAchievement } = db();
      const [total, members] = await Promise.all([MemberAchievement.count(where(g)), MemberAchievement.count({ ...where(g), distinct: true, col: 'userId' })]);
      return [{ value: total, label: 'достижений открыто' }, { value: members, label: 'участников с достижениями' }];
    } },
  { key: 'economy', group: 'activity', pages: ['economy', 'shop', 'economy-quests', 'economy-bank', 'economy-treasury', 'economy-deals', 'economy-journal'],
    parts: [{ key: 'shop', tab: 'shop' }], keywords: 'монеты кристаллы валюта деньги баланс магазин банк казна квесты задания аукцион ставки перк',
    stats: async (g) => {
      const { MemberProfile } = db();
      const [coins, crystals, holders] = await Promise.all([MemberProfile.sum('balance', where(g)), MemberProfile.sum('crystals', where(g)),
        MemberProfile.count(where(g, { balance: { [Op.gt]: 0 } }))]);
      return [{ value: n(coins), label: 'монет в обороте' }, { value: n(crystals), label: 'кристаллов' }, { value: holders, label: 'участников с деньгами' }];
    } },
  { key: 'shop', depends: ['economy'],
    stats: async (g) => {
      const { ShopItem, Purchase } = db();
      const [items, bought] = await Promise.all([ShopItem.count(where(g)), Purchase.count(where(g))]);
      return [{ value: items, label: 'товаров' }, { value: bought, label: 'покупок' }];
    } },
  { key: 'giveaways', group: 'activity', pages: ['giveaways'], keywords: 'призы конкурс победитель',
    stats: async (g) => {
      const { Giveaway } = db();
      const [live, all] = await Promise.all([Giveaway.count(where(g, { ended: false })), Giveaway.count(where(g))]);
      return [{ value: live, label: 'идёт сейчас' }, { value: all, label: 'всего' }];
    } },
  { key: 'polls', group: 'activity', pages: ['polls'], keywords: 'опрос голосование',
    stats: async (g) => { const { Poll } = db(); return [{ value: await Poll.count(where(g, { ended: false })), label: 'идёт сейчас' }]; } },
  { key: 'fun', group: 'activity', pages: ['fun'], keywords: 'игры кубик монетка' },
  // gathering groups (/lfg), live queues (/queue), tournaments, /meet and the board: one switch for all (groupsEnabled)
  { key: 'groups', group: 'activity', title: 'Сбор групп и очереди', desc: 'Карточки сбора с местами по ролям, резервом и перекличкой; живые очереди к ведущим; турниры с сеткой; подбор общего времени и доска задач в форумах: /lfg, /queue, /tournament, /meet, /board',
    pages: ['groups', 'groups-tournaments', 'groups-meet'], keywords: 'lfg сбор пати группа рейд очередь ментор турнир сетка встреча время канбан доска задачи форум',
    stats: async (g) => {
      const { LfgGroup, QueueEntry } = db();
      const [open, waiting] = await Promise.all([LfgGroup.count(where(g, { status: { [Op.in]: ['open', 'checkin'] } })), QueueEntry.count(where(g, { status: 'waiting' }))]);
      return [{ value: open, label: 'сборов идёт' }, { value: waiting, label: 'ждут в очередях' }];
    } },
  // ---- Модерация и безопасность ----
  { key: 'moderation', group: 'moderation', pages: MOD_PAGES, keywords: 'бан мут варн предупреждение кик наказание журнал кластер серверы общие баны',
    stats: async (g) => {
      const { Warning, ModLog } = db();
      const [warns, actions] = await Promise.all([Warning.count({ where: { guildId: g, revokedAt: null } }), ModLog.count(where(g))]);
      return [{ value: warns, label: 'предупреждений' }, { value: actions, label: 'действий модераторов' }];
    } },
  { key: 'automod', group: 'moderation', pages: ['automod', 'automod-image-api'], keywords: 'спам ссылки фильтр слова капс изображения ии api' },
  { key: 'appeals', group: 'moderation', pages: ['moderation-appeals'], keywords: 'обжалование снять бан разбан',
    stats: async (g) => { const { Appeal } = db(); return [{ value: await Appeal.count(where(g, { status: { [Op.in]: ['new', 'review'] } })), label: 'ждут решения' }]; } },
  { key: 'tickets', group: 'moderation', title: 'Жалобы и тикеты', desc: 'Жалобы на сообщения и участников и приватные обращения к команде сервера: /ticket, «Report message»',
    pages: ['tickets', 'tickets-list', 'moderation-reports'], parts: [{ key: 'report', tab: 'moderation-reports' }], keywords: 'тикет обращение жалоба репорт report',
    stats: async (g) => {
      const { Ticket, Report } = db();
      const [tickets, reports] = await Promise.all([Ticket.count(where(g, { status: 'open' })), Report.count(where(g, { status: 'open' }))]);
      return [{ value: reports, label: 'новых жалоб' }, { value: tickets, label: 'открытых обращений' }];
    } },
  { key: 'report' },
  { key: 'logs', group: 'moderation', pages: ['logs'], keywords: 'логи аудит события форум' },
  // ---- Сервер и общение ----
  // the newcomer tour and the knowledge base: one switch for both (onboardingEnabled); each part also has its own in its settings
  { key: 'onboarding', group: 'server', title: 'Тур новичка и база знаний', desc: 'Ветвящийся тур с ролями за ответы и проверкой правил; статьи /wiki с оценками, видные в тикетах',
    pages: ['onboarding', 'onboarding-wiki'], keywords: 'онбординг тур новичок квиз правила вики wiki faq база знаний статьи',
    stats: async (g) => {
      const { OnboardRun, WikiArticle } = db();
      const [passed, articles] = await Promise.all([OnboardRun.count(where(g, { status: 'passed' })), WikiArticle.count(where(g))]);
      return [{ value: passed, label: 'прошли тур' }, { value: articles, label: 'статей' }];
    } },
  // «ИИ-собеседник»: the bot talks in the chat (bot/modules/chatAi.js); today's numbers are in memory only
  { key: 'chatAi', group: 'server', pages: ['chat-ai'], keywords: 'ии ai нейросеть собеседник болталка чат-бот нейрохам хам общение',
    stats: async (g) => { const t = require('../bot/modules/chatAi').todayOf(g); return [{ value: t.answers, label: 'ответов сегодня' }]; } },
  { key: 'welcome', group: 'server', pages: ['welcome', 'welcome-rejoin', 'welcome-links'], keywords: 'приветствие прощание автороль вход github twitch steam привязка' },
  { key: 'tempVoice', group: 'server', pages: VOICE_PAGES, parts: [{ key: 'voiceRoles', tab: 'temp-voice-roles' }], keywords: 'голос войс комнаты приватные',
    stats: async (g) => { const { TempVoiceChannel } = db(); return [{ value: await TempVoiceChannel.count(where(g)), label: 'комнат сейчас' }]; } },
  // works in any voice channel, temporary or not
  { key: 'voiceRoles' },
  { key: 'serverStats', group: 'server', pages: ['server-stats', 'server-stats-depth', 'server-stats-staff', 'server-stats-channels'], keywords: 'статистика счётчики график',
    stats: async (g) => {
      const ss = require('../bot/modules/serverStats');
      const week = await ss.history(g, 7);
      const { GuildSettings } = db();
      const counters = ss.read(await GuildSettings.findOne(where(g))).counters.length;
      return [{ value: week.reduce((s, d) => s + d.messages, 0), label: 'сообщений за неделю' }, { value: counters, label: 'счётчиков в каналах' }];
    } },
  { key: 'customCommands', group: 'server', pages: ['custom-commands', 'custom-code'], keywords: 'префикс ответы автоответ код скрипт javascript бот',
    stats: async (g) => { const { CustomCommand, GuildScript } = db(); return [{ value: await CustomCommand.count(where(g)), label: 'команд' }, { value: await GuildScript.count(where(g)), label: 'скриптов' }]; } },
  // ---- Инструменты и медиа ----
  { key: 'webhooks', group: 'tools', title: 'Сообщения и вебхуки', desc: 'Конструктор сообщений с эмбедами и кнопками, отправка от бота или через вебхук, черновики и расписание',
    pages: ['webhooks', 'webhooks-inbound', 'webhooks-outbound', 'api-keys'], keywords: 'эмбед конструктор сообщение рассылка расписание входящий исходящий вебхук github интеграция json api ключ сайт игровой сервер' },
  { key: 'alerts', group: 'tools', pages: ['alerts'], keywords: 'youtube twitch reddit стрим видео уведомления',
    stats: async (g) => { const { Alert } = db(); return [{ value: await Alert.count(where(g)), label: 'подписок' }]; } },
  { key: 'events', group: 'tools', pages: ['events'], keywords: 'объявления анонсы',
    stats: async (g) => {
      const { GuildSettings } = db();
      const s = await GuildSettings.findOne(where(g));
      const be = require('../bot/modules/botEvents');
      const r = be.read(s);
      return [{ value: be.TYPES.filter((t) => r.types[t.key].on).length, label: 'событий включено' }];
    } },
  { key: 'music', group: 'tools', pages: ['music'], keywords: 'плеер плейлист трек',
    stats: async () => { const { Playlist } = db(); return [{ value: await Playlist.count(), label: 'плейлистов у участников' }]; } },
  { key: 'reminders', group: 'tools', pages: ['reminders'], keywords: 'напомнить таймер',
    stats: async (g) => { const { Reminder } = db(); return [{ value: await Reminder.count(where(g)), label: 'напоминаний ждут' }]; } },
  // the server's card in the public catalog «Сообщества DARK» (no switch: not listing it is the off state)
  { key: 'listing', group: 'tools', title: 'Сообщество в каталоге', desc: 'Карточка сервера в публичном каталоге «Сообщества DARK»: описание, категории, голоса, статистика, продвижение', pages: ['community'],
    keywords: 'каталог продвижение голоса',
    stats: async (g) => { const { Community } = db(); const c = await Community.findOne(where(g)); return [{ value: c ? c.votes : 0, label: c ? 'голосов в каталоге' : 'не в каталоге' }]; } },
  // ---- Настройки панели (not modules: no switch, not counted) ----
  // the theme and the look of the bot's messages (bot/modules/appearance.js); the defaults are the look
  { key: 'appearance', group: 'system', title: 'Оформление', desc: 'Единый стиль бота: палитра, карточки, приветствие, игры, музыка, голосования и модерация', pages: LOOK_PAGES,
    keywords: 'тема цвета палитра карточка картинка фон скругление аватар приветствие прощание музыка модерация',
    stats: async (g) => {
      const { GuildSettings } = db();
      const ap = require('../bot/modules/appearance');
      const look = ap.read(await GuildSettings.findOne(where(g)));
      return [{ value: (ap.THEMES[look.theme] || ap.THEMES.dark).title, label: 'тема' }, { value: ap.TARGETS.filter((t) => look.targets[t.key].card).length, label: 'с картинкой' }];
    } },
  { key: 'access', group: 'system', title: 'Права доступа', desc: 'Кому открыть панель без права «Управлять сервером»: роли и участники, их права, журнал', pages: ['access', 'audit'],
    keywords: 'доступ права роли модераторы rbac журнал изменений откат версия было стало' },
  { key: 'core', group: 'system', title: 'Базовые настройки', desc: 'Язык бота на сервере и то, что относится ко всему боту', pages: ['settings'], keywords: 'язык language english' }
];

// the module each part lives in (shop → economy), from the owners' `parts`
const PART_OF = new Map(LAYOUT.flatMap((m) => (m.parts || []).map((p) => [p.key, { owner: m.key, tab: p.tab }])));

const MODULES = LAYOUT.map((m) => {
  const f = FEATURES.find((x) => x.key === m.key);
  const part = PART_OF.get(m.key);
  const owner = part ? LAYOUT.find((x) => x.key === part.owner) : null;
  return {
    key: m.key,
    group: m.group || owner?.group,
    title: m.title || f?.title || m.key,
    desc: m.desc || f?.desc || '',
    field: m.field || f?.field || null, // null: always on
    commands: f?.commands || [], // slash commands only; the menu commands are f.contextCommands
    contextCommands: f?.contextCommands || [],
    pages: part ? [] : (m.pages || []),
    page: part ? part.tab : (m.pages || [])[0] || null,
    depends: m.depends || [],
    system: (m.group || owner?.group) === 'system',
    partOf: part ? part.owner : null, // a switch inside another module: no card, no pages of its own
    keywords: m.keywords || '',
    stats: m.stats || null
  };
});
const BY_KEY = new Map(MODULES.map((m) => [m.key, m]));

// Pages that are not a module's: what to show in their header instead.
const PAGE_TITLES = { calendar: 'Календарь', pulse: 'Пульс', overview: 'Главная', features: 'Модули', changelog: 'Обновления' };
// The tabs of a module with several pages (its header shows them; the search finds each).
const PAGE_LABELS = { webhooks: 'Отправка', 'webhooks-inbound': 'Входящие', 'webhooks-outbound': 'Исходящие', 'api-keys': 'API-ключи', 'leveling-kudos': 'Благодарности', onboarding: 'Тур новичка', 'onboarding-wiki': 'База знаний', groups: 'Сбор и очереди', 'groups-tournaments': 'Турниры', 'groups-meet': 'Встречи и задачи', 'custom-commands': 'Правила', 'custom-code': 'Код', leveling: 'Начисление', 'leveling-rewards': 'Награды и роли', 'channel-boosts': 'Множители', 'leveling-notify': 'Уведомления и топ', leaderboard: 'Лидерборд', 'leveling-data': 'Данные и участники', welcome: 'Сообщения', 'welcome-rejoin': 'Автороль и возврат', 'welcome-links': 'Привязанные аккаунты',
  moderation: 'Обзор', 'moderation-punishments': 'Наказания', 'moderation-warnings': 'Предупреждения', 'moderation-auto': 'Автонаказания', 'moderation-verdicts': 'Вердикты',
  automod: 'Правила', 'automod-image-api': 'API для изображений',
  'moderation-reports': 'Жалобы', tickets: 'Тикеты', 'tickets-list': 'Обращения', 'moderation-log': 'Журнал', 'moderation-cluster': 'Кластер', 'moderation-settings': 'Настройки',
  'temp-voice': 'Обзор', 'temp-voice-rooms': 'Создание комнат', 'temp-voice-panel': 'Панель управления', 'temp-voice-access': 'Права доступа',
  'temp-voice-roles': 'Голосовые роли', 'temp-voice-auto': 'Автоматизация', 'temp-voice-stats': 'Статистика', 'temp-voice-spaces': 'Пространства и уборка', 'temp-voice-sessions': 'Группы, фокус и сцены', 'temp-voice-settings': 'Настройки',
  achievements: 'Обзор', 'achievements-catalog': 'Каталог', 'achievements-edit': 'Создать', 'achievements-members': 'Участники', 'achievements-settings': 'Настройки',
  appearance: 'Палитра и стиль', 'appearance-levels': 'Профиль, уровни и достижения', 'appearance-community': 'Сообщество и вход', 'appearance-fun': 'Игры, медиа и события', 'appearance-mod': 'Служебные и модерация', 'appearance-cards': 'Конструктор карточек', 'appearance-panel': 'Тема панели', 'appearance-members': 'Для участников',
  access: 'Кто и что может', audit: 'Журнал изменений',
  'server-stats': 'Обзор', 'server-stats-depth': 'Удержание и каналы', 'server-stats-staff': 'Работа команды', 'server-stats-channels': 'Каналы-счётчики',
  economy: 'Валюты и награды', shop: 'Магазин', 'economy-bank': 'Центробанк', 'economy-treasury': 'Казна и цели', 'economy-quests': 'Квесты', 'economy-deals': 'Сделки, коды, аукционы', 'economy-journal': 'Журнал' };
// A page shown only while one of these economy sections is on (bot/modules/econ/config.js).
const PAGE_NEEDS = { 'economy-bank': ['bank', 'seasons'], 'economy-treasury': ['treasury', 'goals'], 'economy-deals': ['deals', 'gifts', 'auctions', 'bounties'] };
// Tabs whose pages are not built yet in this version (they appear as soon as their stage ships).
const PAGE_LATER = new Set([]);
const pageVisible = (page, settings) => !PAGE_LATER.has(page) && (!PAGE_NEEDS[page] || PAGE_NEEDS[page].some((k) => require('../bot/modules/econ/config').isOn(settings, k)));

// The grid of each page (99-layout.css): .layout-form — settings as rows in a reading-width column (the default);
// .layout-wide — tables, journals, lists, catalogs and charts across the width; .layout-split-custom — a builder with
// its preview beside it (the messages builder turns to it itself while its preview is open, see js/ui-forms.js).
const WIDE_PAGES = new Set(['overview', 'features', 'calendar', 'changelog', 'leaderboard', 'leveling-data', 'channel-boosts', 'achievements', 'achievements-catalog',
  'achievements-members', 'alerts', 'community', 'custom-commands', 'custom-code', 'economy-deals', 'economy-journal', 'logs', 'moderation', 'moderation-punishments',
  'moderation-warnings', 'moderation-verdicts', 'moderation-log', 'tickets-list', 'music', 'server-stats', 'server-stats-depth', 'server-stats-staff', 'server-stats-channels', 'shop', 'temp-voice', 'temp-voice-stats', 'temp-voice-spaces', 'temp-voice-sessions', 'giveaways', 'polls', 'appearance', 'appearance-cards', 'appearance-panel', 'appearance-members', 'audit']);
const SPLIT_PAGES = new Set([]);
const layoutOf = (page) => (SPLIT_PAGES.has(page) ? 'layout-split-custom' : WIDE_PAGES.has(page) ? 'layout-wide' : 'layout-form');

/** The module a page belongs to (each page has exactly one), or null. */
const moduleOfPage = (page) => MODULES.find((m) => !m.partOf && m.pages.includes(page)) || null;
/** The module of the page first, then the switches that live on this very tab (Экономика, then Магазин on «Магазин»). */
const modulesOfPage = (page) => {
  const main = moduleOfPage(page);
  if (!main) return [];
  return [main, ...MODULES.filter((m) => m.partOf === main.key && m.page === page)];
};

const isOn = (settings, m) => (m.field ? Boolean(settings && settings[m.field]) : true);

/** The menu's view of the modules for one server: groups with their modules and on/off. */
function moduleState(settings) {
  const list = MODULES.map((m) => ({ key: m.key, title: m.title, desc: m.desc, group: m.group, page: m.page, pages: m.pages, system: m.system,
    configurable: Boolean(m.field), switchable: Boolean(m.field), on: isOn(settings, m), depends: m.depends, commands: m.commands, partOf: m.partOf, keywords: m.keywords }));
  // the parts of a module are in `list` (for their switches) but have no card and are not counted on their own
  const top = list.filter((m) => !m.partOf);
  for (const m of top) m.parts = list.filter((x) => x.partOf === m.key);
  const groups = GROUPS.map(([id, title]) => ({ id, title, modules: top.filter((m) => m.group === id) }));
  const system = { id: SYSTEM_GROUP[0], title: SYSTEM_GROUP[1], modules: top.filter((m) => m.system) };
  const counted = top.filter((m) => !m.system);
  const on = counted.filter((m) => m.on).length;
  return { list, groups, system, on, total: counted.length };
}

// ---- «Права доступа»: what a member with delegated rights sees (res.locals.access: { full, scopes }) ----
/** May this viewer open this page? */
function canOpen(access, page) {
  if (access?.reason === 'manage' && (page === 'webhooks-outbound' || page === 'api-keys')) return false;
  if (!access || access.full) return true;
  const need = require('./utils/access').scopeFor('GET', page === 'overview' ? '' : '/' + page);
  return Boolean(need && need.some((x) => access.scopes.includes(x)));
}
/** The table of scopes and their names for the page (js/ui-forms.js). */
const accessForClient = () => { const A = require('./utils/access'); return { rules: A.rulesForClient(), titles: A.SCOPE_TITLE }; };
/** May this viewer switch modules on and off (the «Модули» page and every switch)? */
const canSwitch = (access) => !access || access.full || access.scopes.includes('settings.core');
/** The menu's view of the modules for this viewer: only the modules with a page he may open, only those pages. */
function forViewer(state, access) {
  if (!access || (access.full && access.reason !== 'manage')) return state;
  const keep = (m) => { const pages = m.pages.filter((p) => canOpen(access, p)); return pages.length ? { ...m, pages, page: pages[0], switchable: m.switchable && canSwitch(access) } : null; };
  const groups = state.groups.map((g) => ({ ...g, modules: g.modules.map(keep).filter(Boolean) })).filter((g) => g.modules.length);
  const system = { ...state.system, modules: state.system.modules.map(keep).filter(Boolean) };
  const list = state.list.map((m) => ({ ...m, switchable: m.switchable && canSwitch(access) }));
  return { ...state, list, groups, system, limited: !access.full };
}

/** Modules that depend on this one (the ones offered to switch off with it). */
const dependentsOf = (key) => MODULES.filter((m) => m.depends.includes(key)).map((m) => m.key);

/**
 * The home page's numbers of every module that has them; a failing count shows as nothing, never breaks the page.
 * About twenty counts and sums over the server's tables: kept for 10 seconds, so admins opening the home page again and
 * again (or several at once) on a big server don't repeat them.
 */
const STATS_TTL = 10_000;
const statsCache = new Map(); // guildId -> { at, promise }
async function countModuleStats(guildId) {
  const out = {};
  await Promise.all(MODULES.filter((m) => m.stats).map(async (m) => {
    try { out[m.key] = await m.stats(guildId); } catch (_) { out[m.key] = null; }
  }));
  return out;
}
function moduleStats(guildId) {
  const hit = statsCache.get(guildId);
  if (hit && Date.now() - hit.at < STATS_TTL) return hit.promise;
  const promise = countModuleStats(guildId);
  statsCache.set(guildId, { at: Date.now(), promise });
  if (statsCache.size > 200) statsCache.delete(statsCache.keys().next().value);
  return promise;
}
/** Forget the numbers of a server (after a change the admin made, so the home page shows it at once). */
const forgetStats = (guildId) => statsCache.delete(guildId);

module.exports = { GROUPS, SYSTEM_GROUP, MODULES, layoutOf, canOpen, canSwitch, forViewer, accessForClient, BY_KEY, ICONS, icon, badge, channelIcon, PAGE_TITLES, PAGE_LABELS, PAGE_NEEDS, pageVisible, moduleOfPage, modulesOfPage, moduleState, dependentsOf, moduleStats, forgetStats, isOn };

// Templates read the modules as `M` (app.locals.M); a template rendered on its own (tests, error pages) finds them here.
global.__darkModules = module.exports;
