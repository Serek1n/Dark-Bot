const records = require('../utils/records');
const db = require('../../db');
const { counters } = require('./operations');
const providers = require('./providers');
const { externalModeOf } = require('../utils/chatModes');
const { randomUUID } = require('node:crypto');

const axes = ['Warmth','Politeness','Humour','Energy','Directness','Empathy','Creativity','Brevity'];
function profile(input) {
  const clean = (s, n) => String(s || '').trim().slice(0, n);
  const external = input.external === 'on';
  const channel = clean(input.channel, 25);
  if (external && !/^\d{15,25}$/.test(channel)) throw new Error('Channel required');
  const traits = Object.fromEntries(axes.map((name) => [name, Math.min(100, Math.max(0, Math.round(Number(input[name] ?? input.traits?.[name] ?? 50) || 0)))]));
  return { external, channel, traits, persona: clean(input.persona, 1600), examples: clean(input.examples, 1200),
    boundaries: clean(input.boundaries, 800), budget: Math.max(0, Math.min(1000000, Math.floor(Number(input.budget) || 0))) };
}
async function save(guildId, input) {
  const value = profile(input);
  await db.inTransaction(async (t) => {
    const current = await records.get(guildId, 'studio', 'config', t);
    const sameExternalChannel = value.external && current?.external && current.channel === value.channel;
    await records.set(guildId, 'persona', randomUUID(), { ...value, external: false }, null, t);
    await records.set(guildId, 'studio', 'config', {
      ...value,
      historySince: sameExternalChannel ? current.historySince || 0 : 0,
      shareWiki: Boolean(sameExternalChannel && current.shareWiki === true),
      localFallback: Boolean(sameExternalChannel && current.localFallback === true),
      replyMode: sameExternalChannel ? externalModeOf(current) : 'inherit'
    }, null, t);
  });
}
async function configureExternal(guildId, { external, channel, budget, shareHistory = false, shareWiki = false, localFallback = false, replyMode = 'inherit' }) {
  await db.inTransaction(async (t) => {
    const current = await records.get(guildId, 'studio', 'config', t) || profile({});
    const historySince = external && shareHistory
      ? (current.external && current.channel === channel && current.historySince) || Date.now()
      : 0;
    await records.set(guildId, 'studio', 'config', {
      ...current, external, channel, budget, historySince,
      shareWiki: Boolean(external && shareWiki), localFallback: Boolean(external && localFallback), replyMode: externalModeOf({ replyMode })
    }, null, t);
  });
}
function prompt(cfg, guildName) {
  const traits = Object.entries(cfg.traits || {}).filter(([,n]) => n !== 50).map(([k,n]) => k + ' ' + n + '/100').join(', ');
  return [cfg.persona, traits, cfg.examples, cfg.boundaries].filter(Boolean).join('\n').replaceAll('{{guildName}}', () => guildName);
}
async function reserveFor(guildId, channelId, userId, prepare) {
  return db.inTransaction(async (t) => {
    const current = await records.get(guildId, 'studio', 'config', t);
    if (!current?.external || current.channel !== channelId) throw new Error('External processing disabled');
    const request = prepare(current);
    const { cost } = request;
    const provider = userId ? await providers.resolve(guildId, userId, t) : null;
    const limits = [['chat', current.budget]];
    if (provider) limits.push([provider.owner, provider.budget]);
    const reservation = await providers.reserveTokens(guildId, limits, cost, t);
    return { ...request, provider, current, reservation };
  });
}
async function reserve(guildId, channelId, cost, userId) {
  return (await reserveFor(guildId, channelId, userId, () => ({ cost }))).provider;
}

const historyRemoved = (job, entry) => entry.removed || job.isDeleted?.(entry.id);

function prepareChat(cfg, job) {
  const history = Number.isSafeInteger(cfg.historySince) && cfg.historySince > 0
    ? (job.history || []).filter((entry) => !historyRemoved(job, entry) && entry.at > cfg.historySince).slice(-8)
    : [];
  const usedWiki = cfg.shareWiki === true && Boolean(job.wiki?.before);
  const openers = require('./chatPrompts').openersOf(history);
  const system = [job.system, job.guidance, openers, usedWiki ? job.wiki.after : ''].filter(Boolean).join('\n');
  const messages = [
    { role: 'system', content: system },
    ...history.map(({ role, text }) => ({ role, content: text })),
    { role: 'user', content: (usedWiki ? job.wiki.before : '') + job.text }
  ];
  return { history, messages, usedWiki, cost: Buffer.byteLength(JSON.stringify(messages)) + job.maxTokens + 64 };
}

async function generate(guildId, channelId, userId, job) {
  const started = Date.now();
  try {
    if (!userId || job.cancelled?.() || (job.deadline && job.deadline <= started)) throw new Error();
    // Read channel and context consent together with the budget, even for queued replies and retries.
    const reserved = await reserveFor(guildId, channelId, userId, (cfg) => {
      if (job.allowsExternal?.(cfg) === false) throw new Error('External reply mode changed');
      return prepareChat(cfg, job);
    });
    if (job.cancelled?.() || (job.deadline && job.deadline <= Date.now())) {
      await providers.settleTokens(guildId, reserved.reservation, 0);
      throw new Error();
    }
    // History can be deleted while the reservation is being written.
    const { messages, usedWiki } = reserved.history.some((entry) => historyRemoved(job, entry))
      ? prepareChat(reserved.current, { ...job, history: reserved.history })
      : reserved;
    const { provider } = reserved;
    const { text, cut } = await providers.trackedSend(guildId, provider, messages, job.maxTokens, (result) => {
      if (typeof result.text !== 'string' || !result.text.trim()) throw new providers.ProviderError('empty');
      return result;
    }, reserved.reservation, { deadline: job.deadline, signal: job.signal, onPartial: job.onPartial });
    return { text: text.slice(0, 4000), usedWiki, cut, ms: Date.now() - started };
  } catch {
    counters.provider_errors_total++;
    throw new Error('Chat provider unavailable or budget exhausted');
  }
}
async function probe(guildId) {
  const messages = [
    { role: 'system', content: 'This is a connection test. Reply with OK.' },
    { role: 'user', content: 'Connection test' }
  ];
  const maxTokens = 32;
  const cost = Buffer.byteLength(JSON.stringify(messages)) + maxTokens + 64;
  try {
    const { provider, reservation } = await db.inTransaction(async (t) => {
      const saved = await records.get(guildId, 'provider', 'guild', t);
      if (!saved) throw new providers.ProviderError('credentials');
      const provider = providers.savedProvider(saved, 'guild');
      const reservation = await providers.reserveTokens(guildId, [['guild', provider.budget]], cost, t);
      return { provider, reservation };
    });
    await providers.trackedSend(guildId, { ...provider, connectionTest: true }, messages, maxTokens, (result) => {
      if (typeof result.text !== 'string' || !result.text.trim()) throw new providers.ProviderError('empty');
    }, reservation);
    return true;
  } catch (error) {
    counters.provider_errors_total++;
    throw error;
  }
}
async function compare(guild, userId, a, b, text) {
  const active = await records.get(guild.id, 'studio');
  if (!active?.external || !text || text.length > 1000) throw new RangeError();
  const variants = await Promise.all([a,b].map((key) => records.get(guild.id, 'persona', key)));
  if (!variants.every(Boolean)) throw new RangeError();
  const answers = [];
  for (const variant of variants) {
    const system = require('./chatPrompts').systemPrompt({ persona:'normal', botName:'Dark', guildName:guild.name, extra:prompt(variant,guild.name), lang:'ru' });
    const output = await generate(guild.id, active.channel, userId, { system, text, maxTokens:160 });
    answers.push(require('../utils/chatGuard').check(output.text));
  }
  return answers;
}
module.exports = { compare, axes, profile, save, configureExternal, prompt, generate, reserve, probe };
