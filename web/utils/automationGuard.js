// Check literal destinations in JavaScript and generated block code before saving.
// Computed values (and later permission changes) are checked by the runner for each effect.
const { PermissionFlagsBits: P } = require('discord.js');
const { getClient } = require('../botBridge');
const { roleGuard } = require('./roles');

function destinations(code) {
  const stack = [require('acorn').parse(code, { ecmaVersion: 'latest', allowReturnOutsideFunction: true })];
  const out = [];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === 'CallExpression' && ['send', 'addRole', 'removeRole'].includes(node.callee.name)) {
      const first = node.arguments[0];
      if (first?.type === 'Literal') out.push([node.callee.name, String(first.value)]);
    }
    for (const child of Object.values(node)) if (child && typeof child === 'object') stack.push(child);
  }
  return out;
}

async function automationGuard(guildId, userId, scripts = false) {
  const guard = await roleGuard(guildId, userId);
  let canPost = () => false;
  const guild = getClient()?.guilds.cache.get(guildId);
  if (scripts && guild) {
    const member = guard.member || await guild.members.fetch(userId).catch(() => null);
    canPost = (id) => require('../../bot/modules/scripts').canUseChannel(member, guild.channels.cache.get(id));
  } else if (scripts) {
    const { botApi } = require('../discordApi');
    const get = (url) => botApi.get(url).then((r) => r.data);
    try {
      const [server, author, channels] = await Promise.all([get('/guilds/' + guildId), get('/guilds/' + guildId + '/members/' + userId), get('/guilds/' + guildId + '/channels')]);
      canPost = (id) => {
        const channel = channels.find((c) => c.id === id);
        if (!channel) return false;
        const bits = require('./channels').permsFromRest(guildId, server, author, channel);
        const need = P.ViewChannel | P.SendMessages;
        return bits === null || (bits & need) === need;
      };
    } catch { /* fail closed */ }
  }
  const checkScript = (row) => {
    const sc = require('../../bot/modules/scripts');
    if (typeof row.code !== 'string' || !row.code.trim() || row.code.length > sc.LIMITS.CODE_CHARS) return 'Проверьте длину кода.';
    if (row.channelId && !canPost(row.channelId)) return 'Вам недоступен канал скрипта.';
    let actions;
    try { actions = destinations(row.code); } catch { return 'Проверьте синтаксис скрипта.'; }
    for (const [action, id] of actions) {
      if (action === 'send') {
        if (!canPost(id)) return 'Вы не можете писать в выбранный канал.';
      } else {
        const why = guard.check(id);
        if (why) return 'Недоступная роль — ' + why;
        if (guild) {
          const problem = sc.roleProblem(guild, guild.roles.cache.get(id));
          if (problem) return problem;
        }
      }
    }
    return null;
  };
  return { check: guard.check, checkScript };
}

module.exports = { automationGuard };
