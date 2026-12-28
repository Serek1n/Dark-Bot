const { parentPort } = require('node:worker_threads');
const { palette } = require('./appearance');

async function draw({ kind, look, layout }) {
  const style = { watermark: 'Ваш сервер' };
  if (layout) {
    if (kind === 'welcome') style.bgImageUrl = look.targets.welcome?.bgImageUrl;
    return require('./cardLayout').sketch(kind, layout, palette(look, style));
  }
  const colors = palette(look, style);
  const sample = { username: 'Участник', avatarURL: null, colors };
  if (kind === 'profile') return require('./rankCard').renderRankCard({
    ...sample, level: 12, xpIntoLevel: 340, xpNeeded: 900, balance: 1520, crystals: 7, messageCount: 812,
    voiceSeconds: 41000, chatXp: 5040, voiceXp: 3010, rank: 3, totalMembers: 120, currencyName: 'монеты', crystalName: 'кристаллы'
  });
  if (kind === 'levelup') {
    const { format, headline } = look.targets.levelUp;
    return require('./lookCards').renderLevelUpCard({ ...sample, level: 12, oldLevel: 11, reward: '+3 кристаллы · роль Актив', format, headline });
  }
  const leave = kind === 'leave';
  const { format, headline } = look.targets[leave ? 'leave' : 'welcome'];
  return require('./welcomeCard').renderWelcomeCard({ ...sample, serverName: 'Ваш сервер', memberCount: leave ? 127 : 128, format, headline, leave });
}

parentPort?.on('message', async ({ id, ...job }) => {
  try { parentPort.postMessage({ id, result: await draw(job) }); }
  catch (err) { parentPort.postMessage({ id, error: err.message }); }
});
