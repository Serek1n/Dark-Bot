const db = require('../../db');
const { PermissionFlagsBits: P, ChannelType } = require('discord.js');
const { stems } = require('../utils/ruStems');
const product = require('./productKnowledge');

function allowed(ch, member) {
  if (!ch || !member || ch.guild.id !== member.guild.id) return false;
  if (ch.type === ChannelType.PrivateThread && !ch.members.cache.has(member.id)) return false;
  return !!ch.permissionsFor(member)?.has([P.ViewChannel, P.ReadMessageHistory]);
}
async function rank(query, docs) {
  const keys = stems(query);
  const local = docs.map((doc) => {
    const words = stems(doc.text);
    return { ...doc, score: [...keys].filter((word) => words.has(word)).length };
  });
  const embedding = process.env.LOCAL_EMBED_MODEL;
  if (embedding && docs.length) {
    try {
      const r = await fetch('http://127.0.0.1:11434/api/embed', { method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(6000), headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: embedding, input: [query, ...docs.map((d) => d.text.slice(0, 500))] }) });
      const { embeddings } = await r.json();
      const [q, ...vectors] = embeddings;
      if (vectors.length === docs.length && q.length) return docs.map((doc, i) => ({
        ...doc, score: q.reduce((sum, n, j) => sum + n * vectors[i][j], 0)
      })).filter((d) => d.score > 0.45).sort((a,b) => b.score - a.score);
    } catch { /* local model offline */ }
  }
  return local.filter((d) => d.score).sort((a,b) => b.score - a.score);
}
async function search(i, query) {
  await i.deferReply({ ephemeral: true });
  const guildId = i.guild.id;
  const settings = await db.GuildSettings.findByPk(guildId);
  const mc = require('../utils/moduleConfig');
  const scope = (key, channelId) => mc.scopeAllows(mc.scopeOf(settings, key), { channelId, roles: [...i.member.roles.cache.keys()] }).ok;
  const list = (model, where = {}) => model.findAll({ where: { guildId, ...where }, order: [['id','DESC']], limit: 40 });
  const wikiOn = mc.read(settings, 'onboard').wikiEnabled;
  const pages = wikiOn ? await list(db.WikiArticle) : [];
  const lang = String(i.locale || 'ru').startsWith('ru') ? 'ru' : 'en';
  const wiki = '/' + (settings?.commandLang === 'ru' ? require('../../i18n/commandNames').COMMANDS.wiki : 'wiki');
  const localSlugs = new Set(pages.map((a) => a.slug));
  const help = wikiOn ? product.search(query, lang, settings?.commandLang)
    .filter((a) => !localSlugs.has(a.value)).slice(0, 3) : [];
  const docs = pages.map((a) => ({ label: a.title + ' · ' + wiki + ' ' + a.slug, text: [a.title,a.tags,a.body].join(' ') }));
  for (const [key, model, where] of [['groups', db.BoardCard, {}], ['tickets', db.Ticket, { status: 'closed', userId: i.user.id }]]) {
    if (!require('../utils/features').isEnabled(settings, key)) continue;
    for (const row of await list(model, where)) {
      const ch = i.guild.channels.cache.get(row.channelId);
      if (!allowed(ch, i.member) || !scope(key, ch.id)) continue;
      docs.push({ channelId: ch.id, text: row.title || [row.category, row.closeReason].join(' '),
        label: '<#' + ch.id + '> · ' + (row.title || row.category || row.number) });
    }
  }
  const hits = (await rank(query, docs)).filter((d) => !d.channelId || allowed(i.guild.channels.cache.get(d.channelId), i.member));
  const visible = [...hits.slice(0, 8 - help.length).map((d) => d.label), ...help.map((a) => a.name + ' · ' + wiki + ' ' + a.value)];
  await i.editReply({ content: visible.join('\n').slice(0, 1900) || '—', allowedMentions: { parse: [] } });
}
module.exports = { search, rank, allowed };
