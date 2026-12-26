const knowledge = require('./productKnowledge');
const panel = require('./panelKnowledge');

const MAX_QUESTION = 400;
const TOPICS = ['dark-start', 'dark-webhooks', 'dark-giveaways'];
const validTopic = (slug) => typeof slug === 'string' && /^dark-[a-z0-9_-]{1,60}$/.test(slug);
const summarize = ({ slug, title }) => ({ slug, title });
const unique = (articles) => [...new Map(articles.filter(Boolean).map((article) => [article.slug, article])).values()];
const navigation = /\b(?:where|which page|which tab|whereabouts)\b|(?:^|\s)(?:где|куда|в каком разделе|на какой вкладке)(?=\s|$)/iu;
const followUp = /^(?:(?:а|и)\s+)?(?:где\s+(?:это|его|её|ее|их)(?:\s+(?:настроить|включить|открыть|найти))?|где\s+(?:включить|настроить|открыть)|как\s+(?:это|его|её|ее)\s+(?:настроить|включить)|что\s+дальше|where\s+(?:is it|do i find it|can i enable it)|how do i (?:enable it|set it up)|what next)[?.!\s]*$/iu;
const separator = /\s+(?:и|and|vs\.?|versus|отличается от|different from)\s+|[;\n]+/iu;

function topic(slug, lang, commandLang) {
  return validTopic(slug) ? knowledge.get(slug, lang, commandLang) : null;
}

function heading(guide, lang, commandLang) {
  return knowledge.panelGuide(guide.page, lang, commandLang, guide.setting);
}

function topicsFor(article, lang, commandLang) {
  if (!article) return [];
  const related = knowledge.relatedOf(article.slug).map((slug) => topic(slug, lang, commandLang));
  const module = panel.pages().get(article.page)?.module;
  const tabs = module
    ? [...panel.pages().values()].filter((page) => page.module === module && page.page !== article.page)
      .map(({ page }) => knowledge.panelGuide(page, lang, commandLang)).slice(0, 3) : [];
  return unique([...related, ...tabs]).filter((item) => item.slug !== article.slug).slice(0, 3).map(summarize);
}

function readTopic(slug, { lang = 'ru', commandLang = lang } = {}) {
  const article = topic(slug, lang, commandLang);
  return article ? { article, topics: topicsFor(article, lang, commandLang) } : null;
}

async function ask(question, { lang = 'ru', commandLang = lang, page = null, previous = null, previousSetting = null } = {}) {
  const clean = typeof question === 'string' ? question.trim() : '';
  if (!clean || clean.length > MAX_QUESTION) throw new RangeError('Invalid question');
  const show = (article, sections = []) => ({ article, sections, topics: topicsFor(article, lang, commandLang) });
  const currentPage = panel.pages().has(page) ? knowledge.panelGuide(page, lang, commandLang) : null;
  if (followUp.test(clean)) {
    const earlier = topic(previous, lang, commandLang) || currentPage;
    if (earlier) {
      const match = validTopic(previous) && previous.startsWith('dark-page-') && panel.pages().get(earlier.page)?.entries.find((label) => label[lang] === previousSetting);
      return show(match ? knowledge.panelGuide(earlier.page, lang, commandLang, match[lang]) : earlier);
    }
  }

  const direct = knowledge.directTopicFor(clean, lang, commandLang);
  if (direct) return show(direct);

  const parts = clean.split(separator).filter(Boolean);
  if (parts.length === 2) {
    const matches = parts.map((part) => knowledge.suggestionsFor(part, lang, commandLang, { direct: true }));
    if (matches.every((items) => items.length === 1) && matches[0][0].slug !== matches[1][0].slug) {
      return show(matches[0][0], matches[1]);
    }
  }

  const command = knowledge.commandFor(clean, lang, commandLang);
  if (command) return show(command);
  const matches = knowledge.suggestionsFor(clean, lang, commandLang, { direct: true });
  const settings = panel.search(clean, lang, page);
  const [best, next] = settings;
  if (best && (!next || best.score - next.score >= 3) &&
    ((!matches.length && best.score >= 38) || (navigation.test(clean) && best.setting && best.score >= 65))) {
    return show(heading(best, lang, commandLang));
  }
  if (matches.length === 1) return show(matches[0]);
  const inferred = settings.slice(0, 3).map((entry) => heading(entry, lang, commandLang));
  const defaults = TOPICS.map((slug) => topic(slug, lang, commandLang));
  return { article: null, topics: unique([...matches, ...inferred, currentPage, ...defaults]).slice(0, 5).map(summarize) };
}

module.exports = { MAX_QUESTION, validTopic, readTopic, ask };
