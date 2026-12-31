// Code names of releases (changelog.json → "codename"). Every release from 4.0.0 on carries one, picked by what the release
// is about. The name is shown in the bot's update note in Discord, on the panel's «Обновления» page and in CHANGELOG.md.
// Each: key (as written in changelog.json), Russian name, and what kind of release it suits — in Russian and English.

const CODENAMES = [
  ['Almanac', 'Альманах', 'календарь и розыгрыши', 'calendar and giveaways'],
  ['Beacon', 'Маяк', 'новые источники оповещений', 'new alert sources'],
  ['Aegis', 'Эгида', 'модерация и защита сервера', 'moderation and server safety'],
  ['Tempo', 'Темп', 'оптимизация ИИ и статистика API', 'AI optimization and API statistics'],
  ['Dusk', 'Даск', 'интерактивная помощь по панели', 'interactive dashboard help'],
  ['Pulse', 'Пульс', 'диагностика и уведомления', 'diagnostics and notifications'],
  ['Syzygy', 'Сизигия', 'бот, панель и скрипты сходятся в одну систему', 'the bot, the panel and scripts come together as one system'],
  ['Umbra', 'Умбра', 'тихое защитное обновление: анти-рейд и модерация', 'a quiet protective update: anti-raid and moderation'],
  ['Penumbra', 'Полутень', 'тихое защитное обновление: анти-рейд и модерация', 'a quiet protective update: anti-raid and moderation'],
  ['Occultation', 'Покрытие', 'перезапуск старых модулей и скрытых механик', 'old modules and hidden mechanics made anew'],
  ['Nadir', 'Надир', 'глубокая оптимизация и переработка ядра', 'deep optimization and a reworked core'],
  ['Lagrange', 'Лагранж', 'баланс экономики, квот и производительности', 'balance of the economy, quotas and performance'],
  ['Aphelion', 'Афелий', 'большая или экспериментальная ветка', 'a long, large or experimental branch'],
  ['Parallax', 'Параллакс', 'интерфейс, конструктор карточек и новые темы', 'the interface, the card builder and new themes'],
  ['Prism', 'Призма', 'настройка внешнего вида: шрифты, палитры, плагины', 'customization: fonts, palettes and plugins'],
  ['Refraction', 'Преломление', 'обработка медиа, GIF и видео, фильтры текста', 'media, GIF and video handling, text filters'],
  ['Alpenglow', 'Альпийское свечение', 'тёплое обновление в духе Dusk и Embers', 'a warm update in the spirit of Dusk and Embers'],
  ['Noctilucent', 'Серебристые облака', 'необычная косметика и сезонные дополнения', 'unusual cosmetics and seasonal additions'],
  ['Monolith', 'Монолит', 'основы безопасности и стабильности', 'foundations of security and stability'],
  ['Basalt', 'Базальт', 'основы безопасности и стабильности', 'foundations of security and stability'],
  ['Obsidian', 'Обсидиан', 'основы безопасности и стабильности', 'foundations of security and stability'],
  ['Rift', 'Разлом', 'смелое расширение, меняющее привычный формат', 'a bold extension that breaks the usual format'],
  ['Chasm', 'Бездна', 'смелое расширение, меняющее привычный формат', 'a bold extension that breaks the usual format'],
  ['Crucible', 'Тигель', 'песочница скриптов, тесты и лаборатория платформы', 'the script sandbox, tests and the platform lab'],
  ['Trench', 'Желоб', 'аналитика, журналы и фоновые процессы', 'analytics, logs and background work']
].map(([key, ru, about, aboutEn]) => ({ key, ru, about, aboutEn }));

const BY_KEY = new Map(CODENAMES.map((c) => [c.key, c]));

/** The code name by its key, or null. */
const codename = (key) => BY_KEY.get(String(key || '')) || null;

/** «Monolith (Монолит)» for Russian, «Monolith» for English; '' without a known name. */
function codenameLabel(key, lang = 'ru') {
  const c = codename(key);
  if (!c) return '';
  return lang === 'en' ? c.key : `${c.key} (${c.ru})`;
}

module.exports = { CODENAMES, codename, codenameLabel };
