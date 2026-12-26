const knowledge = require('./productKnowledge');

const MAX_QUESTION = 400;
const TOPICS = ['dark-start', 'dark-webhooks', 'dark-giveaways'];
const topicList = (lang, commandLang) => TOPICS.map((slug) => knowledge.get(slug, lang, commandLang)).filter(Boolean);

async function ask(question, { lang = 'ru', commandLang = lang, chooseTopic } = {}) {
  const clean = typeof question === 'string' ? question.trim() : '';
  if (!clean || clean.length > MAX_QUESTION) throw new RangeError('Invalid question');
  const matches = knowledge.suggestionsFor(clean, lang, commandLang, { direct: true });
  if (matches.length === 1) return { article: matches[0], topics: [] };

  const candidates = matches.length > 1 ? matches : knowledge.search('', lang, commandLang);
  if (chooseTopic) {
    const titles = candidates.map((item) => item.title || item.name);
    const index = await chooseTopic(clean, titles);
    const selected = Number.isInteger(index) && index >= 0 ? candidates[index] : null;
    if (selected) {
      return { article: selected.body ? selected : knowledge.get(selected.value, lang, commandLang), topics: [] };
    }
  }
  return { article: null, topics: (matches.length ? matches : topicList(lang, commandLang)).map(({ slug, title }) => ({ slug, title })) };
}

module.exports = { MAX_QUESTION, ask };
