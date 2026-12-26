const router = require('express').Router();
const { rateLimit } = require('../../middleware/rateLimit');
const { ask, MAX_QUESTION } = require('../../../bot/modules/mascot');
const knowledge = require('../../../bot/modules/productKnowledge');
const limit = rateLimit({ windowMs: 60_000, max: 12 });

router.post('/assistant', limit, async (req, res) => {
  const lang = req.lang === 'en' ? 'en' : 'ru';
  const { question, topic } = req.body || {};
  if (typeof topic === 'string' && /^dark-[a-z0-9_-]{1,60}$/.test(topic)) {
    const article = knowledge.get(topic, lang, lang);
    if (!article) return res.sendStatus(404);
    return res.json({ article, topics: [] });
  }
  if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION) return res.sendStatus(400);
  const result = await ask(question, { lang, chooseTopic: require('../../../bot/modules/chatAi').chooseGuide });
  return res.json(result);
});

module.exports = router;
