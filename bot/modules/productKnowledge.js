const articles = require('../../knowledge/dark-bot.json');
const { russianBase, CONTEXT_MENUS } = require('../../i18n/commandNames');
const { toEnglish } = require('../../i18n');
const question = /\?|^(?:а\s+)?(?:как|где|что|почему|зачем|когда|можно|какие|какой|подскажи\p{L}*|how|what|where|why|can|which)(?!\p{L})/iu;
const troubleshooting = /(?:^|[^\p{L}])(?:не\s+(?:работает|отправляется|появляется|приходит|открывается)|(?:мне\s+)?нужно\s+настроить|does(?:n't| not)\s+(?:work|send)|not\s+(?:working|sending))(?!\p{L})/iu;
const normalize = (text) => String(text ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const casualUpdates = /^(?:что нового|что изменилось|что добавили|what is new|what s new|whats new)$/u;
const topicIntro = /^(?:как (?:работа(?:ет|ют)|пользоваться|включить|открыть|настроить|подключить|изменить|поменять|начисля(?:ется|ются)|управлять)|что такое|где (?:найти|открыть|настроить)|расскажи (?:про|об?)|how (?:does|do|(?:do i|can i|to) (?:use|set up|configure|enable))|what is|where (?:is|are|can i find)|tell me about) /u;

const catalog = articles.map((article) => ({
  ...article, slug: 'dark-' + article.key,
  terms: article.keywords.map((keyword) => normalize(keyword).split(' '))
}));
const directTopics = new Map();
for (const article of catalog) {
  for (const label of new Set([article.ru.title, article.en.title, ...(article.aliases || [])].map(normalize))) {
    directTopics.set(label, directTopics.has(label) ? null : article);
  }
}
let commands, menus;
function loadCatalogs() {
  if (commands) return;
  const definitions = [...require('../handlers/loadCommands').loadCommands().values()].map((command) => command.data.toJSON());
  commands = definitions.filter((data) => (data.type ?? 1) === 1 && data.name !== 'platform')
    .map((data) => ({ data, russian: russianBase(data) || data, slug: 'dark-cmd-' + data.name }));
  menus = definitions.filter(({ type }) => type === 2 || type === 3);
}
function commandCatalog() {
  loadCatalogs();
  return commands;
}

function commandNamed(name) {
  return commandCatalog().find(({ data, russian }) => data.name === name || russian.name === name);
}

function commandPath(entry, requested = []) {
  let original = entry.data;
  let localized = entry.russian;
  const path = [];
  const localizedPath = [];
  for (const part of requested) {
    const index = original.options?.findIndex((item, i) => (item.type === 1 || item.type === 2) &&
      (item.name === part || localized.options?.[i]?.name === part)) ?? -1;
    if (index < 0) break;
    original = original.options[index];
    localized = localized.options[index];
    path.push(original.name);
    localizedPath.push(localized.name);
  }
  return { path, localizedPath, original, localized };
}

function localizeCommands(body, commandLang) {
  if (commandLang !== 'ru') return body;
  return body.replace(/`\/([a-z0-9_-]+)((?: [a-z0-9_-]+){0,2})`/g, (original, name, suffix) => {
    const entry = commandNamed(name);
    if (!entry) return original;
    const parts = suffix.trim() ? suffix.trim().split(' ') : [];
    const match = commandPath(entry, parts);
    if (match.path.length !== parts.length) return original;
    return '`/' + [entry.russian.name, ...match.localizedPath].join(' ') + '`';
  });
}

function articleOf(entry, lang, commandLang) {
  const { title, body } = entry[lang] || entry.ru;
  const info = { slug: entry.slug, title, body: localizeCommands(body, commandLang), page: entry.page || null };
  if (entry.setting?.[lang]) info.setting = entry.setting[lang];
  if (entry.key === 'context-menus') {
    loadCatalogs();
    const names = (type) => menus.filter((menu) => menu.type === type)
      .map(({ name }) => commandLang === 'ru' ? CONTEXT_MENUS[name] || name : name).join(', ');
    info.body += '\n\n' + (lang === 'en'
      ? `Member menu — ${names(2)}.\nMessage menu — ${names(3)}.`
      : `Меню участника — ${names(2)}.\nМеню сообщения — ${names(3)}.`);
  }
  if (entry.key === 'updates') {
    const version = require('../../version.json');
    const latest = require('../../changelog.json').find((release) => release.bot === version.bot && release.panel === version.panel);
    const news = (lang === 'en' && latest?.en) || latest;
    const releaseLines = [...(news?.botChanges || []), ...(news?.panelChanges || [])];
    const heading = lang === 'en' ? `Dark-Bot ${version.bot} · dashboard ${version.panel}` : `Dark-Bot ${version.bot} · панель ${version.panel}`;
    info.body = [heading, ...releaseLines.map((line) => '• ' + line), '', info.body].join('\n');
  }
  return info;
}

function commandArticle(entry, lang, commandLang, requested = []) {
  const { path, localizedPath, original, localized } = commandPath(entry, requested);
  const display = commandLang === 'ru' ? localized : original;
  const describe = (text) => lang === 'en' ? toEnglish(text) : text;
  const lines = [describe(display.description)];
  const chosenPath = (commandLang === 'ru' ? [entry.russian.name, ...localizedPath] : [entry.data.name, ...path]).join(' ');
  for (const option of display.options || []) {
    if (option.type === 1 || option.type === 2) {
      lines.push('`/' + chosenPath + ' ' + option.name + '` — ' + describe(option.description));
      if (option.type === 2 && path.length === 0) {
        for (const child of option.options || []) lines.push('`/' + chosenPath + ' ' + option.name + ' ' + child.name + '` — ' + describe(child.description));
      }
    } else {
      const choices = (option.choices || []).map(({ name }) => describe(name)).join(', ');
      lines.push('`' + option.name + '` — ' + describe(option.description) +
        (option.required ? ' ' + (lang === 'en' ? '(required)' : '(обязательно)') : '') + (choices ? ' · ' + choices : ''));
    }
  }
  const feature = require('../utils/features').featureForCommand(entry.data.name);
  const page = feature?.page || ({ diagnostics: 'overview', setup: 'overview', help: 'overview', assistant: 'overview' })[entry.data.name] || null;
  const suffix = path.length ? '--' + path.join('--') : '';
  return { slug: suffix.length + entry.slug.length <= 65 ? entry.slug + suffix : entry.slug, title: '/' + chosenPath, body: lines.join('\n'), page };
}

function commandFor(source, lang = 'ru', commandLang = lang) {
  const match = /(?:^|[\s`])\/([\p{L}\p{N}_-]+)((?:\s+[\p{L}\p{N}_-]+){0,2})/u.exec(String(source).toLowerCase());
  if (!match) return null;
  const entry = commandNamed(match[1]);
  return entry ? commandArticle(entry, lang, commandLang, match[2].trim().split(/\s+/)) : null;
}

function bestTopics(query) {
  const words = normalize(query).split(' ');
  let best = [];
  let score = 0;
  for (const entry of catalog) {
    for (const term of entry.terms) {
      if (!words.some((_, index) => term.every((part, offset) => part.length < 4 ? words[index + offset] === part : words[index + offset]?.startsWith(part)))) continue;
      const weight = term.length * 100 + term.join('').length;
      if (weight > score) { best = [entry]; score = weight; }
      else if (weight === score && !best.includes(entry)) best.push(entry);
    }
  }
  return best;
}

function directTopicFor(text, lang, commandLang) {
  const phrase = normalize(text);
  const subject = phrase.replace(topicIntro, '');
  const shortSubject = subject.replace(/ (?:в dark bot|в боте|на сервере|in dark bot|work)$/u, '');
  const topic = directTopics.get(phrase) || directTopics.get(subject) || directTopics.get(shortSubject);
  return topic ? articleOf(topic, lang, commandLang) : null;
}

function suggestionsFor(text, lang = 'ru', commandLang = 'auto', { direct = false } = {}) {
  const source = String(text || '').trim();
  if (!direct && !question.test(source) && !troubleshooting.test(source)) return [];
  if (!direct && casualUpdates.test(normalize(source))) return [];
  const command = commandFor(source, lang, commandLang);
  if (command) return [command];
  const named = direct && directTopicFor(source, lang, commandLang);
  if (named) return [named];
  const split = source.split(/\s+(?:и|или|and|or)\s+/iu);
  const related = split.length > 1 ? [...new Set(split.flatMap(bestTopics))] : [];
  const matches = related.length > 1 ? related : bestTopics(source);
  return matches.slice(0, 3).map((entry) => articleOf(entry, lang, commandLang));
}

function findFor(text, lang, commandLang) {
  const matches = suggestionsFor(text, lang, commandLang);
  return matches.length === 1 ? matches[0] : null;
}

function get(slug, lang = 'ru', commandLang = 'auto') {
  if (typeof slug !== 'string') return null;
  const entry = catalog.find((item) => item.slug === slug || [item.ru.title, item.en.title].some((title) => title.toLowerCase() === slug));
  if (entry) return articleOf(entry, lang, commandLang);
  if (slug.startsWith('dark-page-')) {
    return panelGuide(slug.slice(10), lang, commandLang);
  }
  if (!slug.startsWith('dark-cmd-')) return null;
  const [base, ...path] = slug.split('--');
  const command = commandCatalog().find((item) => item.slug === base);
  return command ? commandArticle(command, lang, commandLang, path) : null;
}

function search(query, lang = 'ru', commandLang = 'auto') {
  const text = normalize(query);
  const hits = (fields) => !text || fields.some((field) => normalize(field).includes(text));
  const result = suggestionsFor(query, lang, commandLang).map((match) => ({ name: match.title, value: match.slug }));
  const suggested = new Set(result.map((article) => article.value));
  result.push(...catalog
    .filter((entry) => !suggested.has(entry.slug) && hits([entry.slug, entry.ru.title, entry.en.title, ...entry.keywords]))
    .map((entry) => ({ name: (entry[lang] || entry.ru).title, value: entry.slug })));
  if (text) {
    for (const { data, russian, slug } of commandCatalog()) {
      if (suggested.has(slug) || !hits([data.name, russian.name, slug])) continue;
      result.push({ name: '/' + (commandLang === 'ru' ? russian.name : data.name), value: slug });
    }
  }
  return result;
}

function panelGuide(page, lang, commandLang, setting) {
  const entry = require('./panelKnowledge').guide(page, lang, setting);
  return entry ? { ...entry, body: localizeCommands(entry.body, commandLang) } : null;
}

const relatedOf = (slug) => catalog.find((item) => item.slug === slug)?.related?.map((key) => 'dark-' + key) || [];

module.exports = { findFor, suggestionsFor, commandFor, directTopicFor, get, search, panelGuide, relatedOf };
