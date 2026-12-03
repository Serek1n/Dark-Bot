// The picture that goes with the welcome (or farewell) message, in the profile card's style: the member's avatar in
// an accent frame, a headline, their name, the server and the member count. Formats as in «Оформление»: classic,
// wide (a plate with a shadow) and compact (a low strip).
const { cardKit } = require('./rankCard');

/**
 * @param {{ username: string, avatarURL?: string, serverName: string, memberCount?: number, colors?: object,
 *   format?: 'classic'|'wide'|'compact', headline?: string, leave?: boolean }} d
 */
async function renderWelcomeCard({ username, avatarURL, serverName, memberCount, colors = null, format = 'classic', headline = null, leave = false }) {
  const { ensureFonts, drawSquareAvatar, truncateToWidth, prepareStyle, paintWatermark, fmt, COLORS: BASE } = cardKit;
  const { openCard, renderCompactCard, mark } = require('./lookCards');
  const C = colors || BASE; // the server's theme (appearance.js)
  ensureFonts();
  await prepareStyle(C);
  const title = headline || (leave ? 'ДО ВСТРЕЧИ' : 'ДОБРО ПОЖАЛОВАТЬ');
  const line = leave ? `покинул(а) сервер ${serverName}` : `на сервер ${serverName}`;
  if (format === 'compact') {
    return renderCompactCard({ username, avatarURL, headline: title, line, figure: memberCount ? `№ ${fmt(memberCount)}` : '', figureLabel: memberCount ? (leave ? 'ОСТАЛОСЬ НАС' : 'УЧАСТНИК') : '' }, C);
  }
  if (leave && memberCount) memberCount = fmt(memberCount);
  const wide = format === 'wide';
  const { canvas, ctx, W, H } = openCard(wide ? 'wide' : 'classic', 900, 300, C);

  const size = wide ? 168 : 172;
  await drawSquareAvatar(ctx, avatarURL, username, wide ? 46 : 48, (H - size) / 2, size, 32, undefined, 4, C);

  const left = wide ? 262 : 268;
  const maxW = W - left - 44;
  const top = wide ? -10 : 0; // the wide plate is lower (255): the lines move up together
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = C.ember;
  ctx.font = '15px CardSansBold, CardFallbackBold';
  mark(ctx, C, left, 90 + top, truncateToWidth(ctx, title, maxW - 14));

  ctx.fillStyle = C.paper;
  let px = 44; ctx.font = `${px}px CardSansBold, CardFallbackBold`;
  while (px > 28 && ctx.measureText(username).width > maxW) { px -= 2; ctx.font = `${px}px CardSansBold, CardFallbackBold`; }
  ctx.fillText(truncateToWidth(ctx, username, maxW), left, 146 + top);

  ctx.fillStyle = C.fog;
  ctx.font = '20px CardSans, CardFallback';
  ctx.fillText(truncateToWidth(ctx, line, maxW), left, 182 + top);

  if (memberCount) {
    const text = leave ? `Нас осталось: ${memberCount}` : `Вы наш участник № ${memberCount}`;
    ctx.font = '15px CardSansBold, CardFallbackBold';
    const w = Math.min(maxW, ctx.measureText(text).width + 30);
    ctx.fillStyle = C.raised;
    ctx.beginPath(); ctx.roundRect(left, 204 + top, w, 34, 17); ctx.fill();
    ctx.fillStyle = C.emberLight;
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateToWidth(ctx, text, w - 30), left + 15, 221.5 + top);
    ctx.textBaseline = 'alphabetic';
  }
  paintWatermark(ctx, W, H, C);
  return canvas.encode('png'); // encoded off the main thread: a join must not freeze the bot and the panel
}

const { limited } = require('../utils/renderQueue'); // at most a few pictures drawn at once
module.exports = { renderWelcomeCard: limited(renderWelcomeCard) };
