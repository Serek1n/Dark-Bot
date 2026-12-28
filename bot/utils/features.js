// The list of features an admin can switch on and off in the web panel ("Функции").
// One place for both sides: the panel draws the switches from it, the bot checks the same flags.
// Moderation (/mod) and the server logs can be switched off too: the switch is in the panel, so an admin can always turn
// them back on there.
const FEATURES = [
  { key: 'leveling', field: 'levelingEnabled', title: 'Уровни', desc: 'Опыт за чат и голос, команды /profile, /top, /calc и /level', commands: ['profile', 'top', 'calc', 'level', 'kudos', 'passport'], contextCommands: ['Profile', 'Mark helpful'], page: 'leveling' },
  { key: 'achievements', field: 'achievementsEnabled', title: 'Достижения', desc: 'Награды за сообщения, голос, уровни, экономику и участие, свои достижения сервера: /achievements', commands: ['achievements'], page: 'achievements' },
  { key: 'economy', field: 'economyEnabled', title: 'Экономика', desc: 'Ежедневная награда, баланс и переводы: /daily, /balance, /pay', commands: ['daily', 'balance', 'pay', 'work', 'gift', 'deal', 'quests', 'auction', 'bounty'], page: 'economy' },
  { key: 'shop', field: 'shopEnabled', title: 'Магазин', desc: 'Покупка ролей и предметов за валюту: /shop', commands: ['shop'], page: 'shop' },
  { key: 'music', field: 'musicEnabled', title: 'Музыка', desc: 'Команда /play. Уже играющая музыка продолжит играть, пока её не остановят кнопкой', commands: ['play', 'repeat', 'playlist'], page: 'music' },
  { key: 'automod', field: 'automodEnabled', title: 'Автомодерация', desc: 'Удаление спама, ссылок, приглашений, запрещённых слов и крика, с наказанием нарушителей', commands: [], page: 'automod' },
  { key: 'welcome', field: 'welcomeEnabled', title: 'Приветствие и автороль', desc: 'Сообщение и роль для новых участников', commands: [], page: 'welcome' },
  { key: 'serverStats', field: 'serverStatsEnabled', title: 'Статистика сервера', desc: 'Участники, приходы и уходы, сообщения и голос по дням; счётчики в названиях каналов; команда /stats', commands: ['stats'], page: 'server-stats' },
  { key: 'customCommands', field: 'customCommandsEnabled', title: 'Свои команды', desc: 'Ответы на сообщения с префиксом, например !правила', commands: [], page: 'custom-commands' },
  { key: 'tempVoice', field: 'tempVoiceEnabled', title: 'Временные голосовые', desc: 'Личные комнаты по входу в специальный канал, кнопки управления ими и команда /voice', commands: ['voice', 'stage', 'space'], page: 'temp-voice' },
  { key: 'alerts', field: 'alertsEnabled', title: 'Оповещения', desc: 'Уведомления о новых видео YouTube, стримах Twitch и релизах GitHub', commands: [], page: 'alerts' },
  { key: 'polls', field: 'pollsEnabled', title: 'Голосования', desc: 'Команда /poll: голосование с вариантами ответа', commands: ['poll'], page: 'polls' },
  { key: 'giveaways', field: 'giveawaysEnabled', title: 'Розыгрыши', desc: 'Команда /giveaway: призы с таймером и случайными победителями; монеты, кристаллы или роль бот выдаёт сам', commands: ['giveaway'], page: 'giveaways' },
  { key: 'tickets', field: 'ticketsEnabled', title: 'Обращения (тикеты)', desc: 'Кнопка создаёт приватный канал с командой сервера: /ticket', commands: ['ticket'], page: 'tickets' },
  { key: 'reminders', field: 'remindersEnabled', title: 'Напоминания', desc: 'Команда /remind: бот упомянет вас через заданное время', commands: ['remind'], page: 'reminders' },
  { key: 'fun', field: 'funEnabled', title: 'Мини-игры', desc: 'Кубик, монетка, шар предсказаний, камень-ножницы-бумага, крестики-нолики и блэкджек: /dice, /coinflip, /8ball, /rps, /tictactoe, /blackjack, /gamestats', commands: ['dice', 'coinflip', '8ball', 'rps', 'tictactoe', 'blackjack', 'gamestats'], page: 'fun' },
  { key: 'webhooks', field: 'webhooksEnabled', title: 'Вебхуки', desc: 'Команда /webhook: создание вебхуков и отправка сообщений через них (нужно право «Управлять вебхуками»)', commands: ['webhook'], page: 'webhooks' },
  { key: 'voiceRoles', field: 'voiceRolesEnabled', title: 'Голосовые роли', desc: 'Роль, пока участник сидит в голосовом канале', commands: [], page: 'temp-voice' },
  { key: 'moderation', field: 'moderationEnabled', title: 'Наказания', desc: 'Предупреждения, муты, баны и журнал наказаний: /mod', commands: ['mod'], page: 'moderation' },
  { key: 'appeals', field: 'appealsEnabled', title: 'Апелляции', desc: 'Наказанный участник просит снять бан, мут или предупреждение; модераторы решают в панели', commands: ['appeal'], page: 'moderation-appeals' },
  { key: 'events', field: 'botEventsEnabled', title: 'События бота', desc: 'Что бот объявляет на сервере: общие цели, голосования казны, конец сезона, новые разделы экономики', commands: [], page: 'events' },
  { key: 'logs', field: 'logsEnabled', title: 'Логи сервера', desc: 'События сервера в отдельном форуме', commands: [], page: 'logs' },
  { key: 'groups', field: 'groupsEnabled', title: 'Сбор групп и очереди', desc: 'Сбор групп, живые очереди, турниры, подбор времени и доска задач: /lfg, /queue, /tournament, /meet, /board', commands: ['lfg', 'queue', 'tournament', 'meet', 'board'], page: 'groups' },
  { key: 'onboarding', field: 'onboardingEnabled', title: 'Тур новичка и база знаний', desc: 'Тур для новичков с ролями за ответы и статьи /wiki', commands: ['wiki'], page: 'onboarding' },
  { key: 'chatAi', field: 'chatAiEnabled', title: 'ИИ-собеседник', desc: 'Бот болтает в чате: обычный собеседник или нейрохам', commands: [], page: 'chat-ai', defaultOn: false },
  { key: 'report', field: 'reportEnabled', title: 'Жалобы', desc: 'Пункт «Report message» в меню сообщения', commands: ['report'], contextCommands: ['Report message', 'Report member'], page: 'moderation' }
];

// slash commands and the commands of the message / member menu («Приложения»): both are switched off with their feature
const byCommand = new Map(FEATURES.flatMap((f) => [...f.commands, ...(f.contextCommands || [])].map((c) => [c, f])));

/** The feature a slash/context command belongs to, or undefined for commands that can't be switched off. */
const featureForCommand = (name) => byCommand.get(name);

/** True when the feature is on for these settings (a missing row counts as the defaults: on). */
function isEnabled(settings, key) {
  const f = FEATURES.find((x) => x.key === key);
  if (!f) return true;
  if (!settings) return f.key !== 'automod' && f.defaultOn !== false;
  return Boolean(settings[f.field]);
}

/** What to tell a person who tried a feature that is off. */
function disabledText(settings, key) {
  const f = FEATURES.find((x) => x.key === key);
  return `Функция «${f ? f.title : key}» отключена администрацией сервера.`;
}

module.exports = { FEATURES, featureForCommand, isEnabled, disabledText };
