const articles = require('../../knowledge/dark-bot.json');
const { russianBase } = require('../../i18n/commandNames');
const { toEnglish } = require('../../i18n');
const question = /\?|^(?:а\s+)?(?:как|где|что|почему|зачем|когда|можно|какие|какой|подскажи\p{L}*|how|what|where|why|can|which)(?!\p{L})/iu;
const troubleshooting = /(?:^|[^\p{L}])(?:не\s+(?:работает|отправляется|появляется|приходит|открывается)|(?:мне\s+)?нужно\s+настроить|does(?:n't| not)\s+(?:work|send)|not\s+(?:working|sending))(?!\p{L})/iu;
const normalize = (text) => String(text ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const catalog = articles.map((article) => ({
  ...article, slug: 'dark-' + article.key,
  terms: article.keywords.map((keyword) => normalize(keyword).split(' '))
}));
let commands;
function commandCatalog() {
  if (!commands) {
    commands = [...require('../handlers/loadCommands').loadCommands().values()]
      .map((command) => command.data.toJSON())
      .filter((data) => (data.type ?? 1) === 1 && data.name !== 'platform')
      .map((data) => ({ data, russian: russianBase(data) || data, slug: 'dark-cmd-' + data.name }));
  }
  return commands;
}

function localizeCommands(body, commandLang) {
  if (commandLang !== 'ru') return body;
  return body.replace(/`\/([a-z0-9_-]+)(?: ([a-z0-9_-]+))?`/g, (original, name, sub) => {
    const found = commandCatalog().find(({ data }) => data.name === name);
    if (!found) return original;
    const subIndex = found.data.options?.findIndex((option) => option.type === 1 && option.name === sub) ?? -1;
    return '`/' + [found.russian.name, subIndex >= 0 ? found.russian.options[subIndex].name : sub].filter(Boolean).join(' ') + '`';
  });
}

function articleOf(entry, lang, commandLang) {
  const { title, body } = entry[lang] || entry.ru;
  return { slug: entry.slug, title, body: localizeCommands(body, commandLang) };
}

function commandArticle(entry, lang, commandLang, requested = []) {
  const base = commandLang === 'ru' ? entry.russian : entry.data;
  const describe = (text) => lang === 'en' ? toEnglish(text) : text;
  const lines = [describe(base.description)];
  function describeOptions(current, original, path, depth) {
    for (const [index, option] of (current.options || []).entries()) {
      const source = original.options[index];
      if (option.type === 1 || option.type === 2) {
        if (requested[depth] && requested[depth] !== source.name) continue;
        const sub = path + ' ' + option.name;
        lines.push('`/' + sub + '` — ' + describe(option.description));
        if (requested[depth]) describeOptions(option, source, sub, depth + 1);
      } else {
        lines.push('`' + option.name + '` — ' + describe(option.description) + (option.required ? ' ' + (lang === 'en' ? '(required)' : '(обязательно)') : ''));
      }
    }
  }
  describeOptions(base, entry.data, base.name, 0);
  return { slug: entry.slug, title: '/' + base.name, body: lines.join('\n') };
}

function commandNamed(name) {
  return commandCatalog().find(({ data, russian }) => data.name === name || russian.name === name);
}

function findFor(text, lang = 'ru', commandLang = 'auto') {
  const source = String(text || '').trim();
  if (!question.test(source) && !troubleshooting.test(source)) return null;
  const slash = /(?:^|[\s`])\/([\p{L}\p{N}_-]+)(?:\s+([\p{L}\p{N}_-]+))?/u.exec(source.toLowerCase());
  if (slash) {
    const command = commandNamed(slash[1]);
    if (command) {
      const match = command.data.options?.findIndex((o, n) => (o.type === 1 || o.type === 2) && (o.name === slash[2] || command.russian.options?.[n]?.name === slash[2])) ?? -1;
      return commandArticle(command, lang, commandLang, match >= 0 ? [command.data.options[match].name] : []);
    }
  }
  const words = normalize(source).split(' ');
  let best = null;
  let score = 0;
  let tied = false;
  for (const entry of catalog) {
    for (const term of entry.terms) {
      if (!words.some((_, index) => term.every((part, offset) => part.length < 4 ? words[index + offset] === part : words[index + offset]?.startsWith(part)))) continue;
      const weight = term.length * 100 + term.join('').length;
      if (weight > score) { best = entry; score = weight; tied = false; }
      else if (weight === score && best !== entry) tied = true;
    }
  }
  return best && !tied ? articleOf(best, lang, commandLang) : null;
}

function get(slug, lang = 'ru', commandLang = 'auto') {
  const entry = catalog.find((item) => item.slug === slug || [item.ru.title, item.en.title].some((title) => title.toLowerCase() === slug));
  if (entry) return articleOf(entry, lang, commandLang);
  if (!slug.startsWith('dark-cmd-')) return null;
  const command = commandCatalog().find((item) => item.slug === slug);
  return command ? commandArticle(command, lang, commandLang) : null;
}

function search(query, lang = 'ru', commandLang = 'auto') {
  const text = normalize(query);
  const hits = (fields) => !text || fields.some((field) => normalize(field).includes(text));
  const match = findFor(query, lang, commandLang);
  const result = match ? [{ name: match.title, value: match.slug }] : [];
  result.push(...catalog
    .filter((entry) => entry.slug !== match?.slug && hits([entry.slug, entry.ru.title, entry.en.title, ...entry.keywords]))
    .map((entry) => ({ name: (entry[lang] || entry.ru).title, value: entry.slug })));
  if (text) {
    for (const { data, russian, slug } of commandCatalog()) {
      if (slug === match?.slug || !hits([data.name, russian.name, slug])) continue;
      result.push({ name: '/' + (commandLang === 'ru' ? russian.name : data.name), value: slug });
    }
  }
  return result;
}

module.exports = { findFor, get, search };
