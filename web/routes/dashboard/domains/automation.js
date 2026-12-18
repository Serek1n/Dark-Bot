// Domain: «Автоматизация»: временные голосовые, свои команды, розыгрыши, сбор групп и очереди, музыка, голосования, мини-игры, напоминания.
// The pages of one section of the panel; each page file keeps its own full paths (/:guildId/…).
const router = require('express').Router();
for (const page of ['tempVoice', 'customCommands', 'customCode', 'giveaways', 'coordination', 'onboarding', 'chatAi', 'music', 'modulePages']) router.use(require('../' + page));
module.exports = router;
