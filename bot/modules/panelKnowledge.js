const { toEnglish, t } = require('../../i18n');
const { stems } = require('../utils/ruStems');

const normalize = (text) => String(text ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Product requests commonly wrap the exact label in these words.
const boilerplate = /^(?:а|в|на|для|где|как|мне|найти|открыть|настроить|поменять|изменить|включить|покажи|панели|панель|бота|даск|the|a|an|in|on|to|where|how|do|i|find|open|set|configure|change|dashboard|dusk)$/u;
const terms = (text) => normalize(text).split(' ').filter((word) => word && !boilerplate.test(word));
const titleFor = (text, lang) => lang === 'en' ? toEnglish(text, true) : text;
let catalog;

function pages() {
  if (catalog) return catalog;
  const { MODULES, PAGE_LABELS, PAGE_TITLES, moduleOfPage } = require('../../web/modules');
  const pages = new Set([...Object.keys(PAGE_TITLES), ...MODULES.flatMap((mod) => mod.pages)]);
  const settings = new Map(require('../../web/settingsIndex').settingsIndex().map((entry) => [entry.page, entry]));
  catalog = new Map();
  for (const page of pages) {
    const mod = moduleOfPage(page);
    const title = mod?.title || PAGE_TITLES[page];
    const tab = mod?.pages.length > 1 ? PAGE_LABELS[page] : null;
    const entries = (settings.get(page)?.entries || []).map(({ text }) => ({ ru: text, en: titleFor(text, 'en') }));
    catalog.set(page, { page, title, tab, module: mod?.key, entries, description: mod?.desc || '', commands: mod?.commands || [] });
  }
  return catalog;
}

function guide(page, lang = 'ru', setting = null) {
  const entry = pages().get(page);
  if (!entry) return null;
  const names = [entry.title, entry.tab].filter(Boolean).map((text) => titleFor(text, lang));
  const title = names.join(' → ');
  const commandList = entry.commands.slice(0, 6).map((name) => '`/' + name + '`').join(', ');
  const fields = [setting, ...entry.entries.map((item) => item[lang])].filter(Boolean);
  return {
    slug: 'dark-page-' + page, title, page, ...(setting ? { setting } : {}),
    body: [
      t(`В веб-панели откройте «${title}».`, lang),
      titleFor(entry.description, lang),
      fields.length ? t(`На странице есть ${[...new Set(fields)].slice(0, 6).map((f) => '«' + f + '»').join(', ')}.`, lang) : '',
      commandList ? t(`Команды модуля: ${commandList}.`, lang) : ''
    ].filter(Boolean).join('\n\n')
  };
}

function search(query, lang = 'ru', currentPage = null) {
  const queryTerms = terms(query);
  if (!queryTerms.length) return [];
  const normalized = queryTerms.join(' ');
  const keyWords = stems(normalized);
  const hits = [];
  for (const entry of pages().values()) {
    const labels = [{ ru: entry.title, en: titleFor(entry.title, 'en') }];
    if (entry.tab) labels.push({ ru: entry.tab, en: titleFor(entry.tab, 'en') });
    let best = null;
    for (const [label, setting] of [...labels.map((item) => [item, false]), ...entry.entries.map((item) => [item, true])]) {
      for (const text of new Set([label.ru, label.en])) {
        const words = terms(text);
        if (!words.length) continue;
        const phrase = words.join(' ');
        const wordStems = stems(phrase);
        const overlap = [...wordStems].filter((word) => keyWords.has(word)).length;
        let score = 0;
        if (normalized === phrase && phrase.length >= 4) score = 80 + words.length;
        else if (words.length >= 2 && (' ' + normalized + ' ').includes(' ' + phrase + ' ')) score = 65 + words.length;
        else if (overlap >= 2 && overlap >= keyWords.size * 0.7 && overlap >= wordStems.size * 0.75) score = 35 + overlap;
        if (!score) continue;
        if (entry.page === currentPage) score += 3;
        if (setting) score += 1;
        if (!best || score > best.score) best = { score, page: entry.page, setting: setting ? label[lang] : null };
      }
    }
    if (best) hits.push(best);
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 5);
}

module.exports = { pages, guide, search };
