const { EmbedBuilder } = require('discord.js');

// Matches the web dashboard's design tokens (see web/styles/00-tokens.css)
// so the bot's replies and the panel feel like one product.
const COLORS = {
  primary: 0x9a93ff, // violet — the brand accent (amber 0xe3a858 stays for warnings)
  success: 0x5cb98a,
  danger: 0xe5686c,
  warning: 0xe3a858, // one step off primary on purpose: a server's own colours (bot/modules/branding.js) tell them apart
  neutral: 0x2b2d31 // near-black, for low-emphasis / quiet responses
};

function baseEmbed(color = COLORS.primary) {
  return new EmbedBuilder().setColor(color).setTimestamp();
}

// The status mark is the bot's own icon once it is uploaded (bot/modules/appEmojis.js), the plain emoji until then.
const mark = (plain) => require('../modules/appEmojis').forText(plain);

function success(description) {
  return baseEmbed(COLORS.success).setDescription(`${mark('✅')} ${description}`);
}

function error(description) {
  return baseEmbed(COLORS.danger).setDescription(`${mark('❌')} ${description}`);
}

function info(description) {
  return baseEmbed(COLORS.primary).setDescription(description);
}

// Renders a compact unicode progress bar, e.g. ▰▰▰▰▱▱▱▱▱▱ — used for XP progress.
function progressBar(current, max, length = 10) {
  const ratio = max > 0 ? Math.max(0, Math.min(1, current / max)) : 0;
  const filled = Math.round(ratio * length);
  return '▰'.repeat(filled) + '▱'.repeat(length - filled);
}

module.exports = { COLORS, baseEmbed, success, error, info, progressBar };
