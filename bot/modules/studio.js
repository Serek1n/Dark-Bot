const records = require('../utils/records');
const db = require('../../db');
const { counters } = require('./operations');
const providers = require('./providers');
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
    await records.set(guildId, 'persona', randomUUID(), { ...value, external: false }, null, t);
    await records.set(guildId, 'studio', 'config', value, null, t);
  });
}
async function configureExternal(guildId, { external, channel, budget }) {
  await db.inTransaction(async (t) => {
    const current = await records.get(guildId, 'studio', 'config', t) || profile({});
    await records.set(guildId, 'studio', 'config', { ...current, external, channel, budget }, null, t);
  });
}
function prompt(cfg, guildName) {
  const traits = Object.entries(cfg.traits || {}).filter(([,n]) => n !== 50).map(([k,n]) => k + ' ' + n + '/100').join(', ');
  return [cfg.persona, traits, cfg.examples, cfg.boundaries].filter(Boolean).join('\n').replaceAll('{{guildName}}', () => guildName);
}
async function reserve(guildId, channelId, cost, userId) {
  return db.inTransaction(async (t) => {
    const current = await records.get(guildId, 'studio', 'config', t);
    if (!current?.external || current.channel !== channelId) throw new Error('External processing disabled');
    const day = new Date().toISOString().slice(0, 10);
    const provider = userId ? await providers.resolve(guildId, userId, t) : null;
    if (provider) {
      const bucket = day + ':' + provider.owner;
      await providers.reserveBudget(guildId, bucket, cost, provider.budget, t);
    }
    const used = await records.get(guildId, 'budget', day, t) || 0;
    if (cost + used > current.budget) throw new Error('Daily budget exceeded');
    await records.set(guildId, 'budget', day, cost + used, new Date(Date.now() + 172800000), t);
    return provider;
  });
}
async function generate(guildId, channelId, userId, job) {
  try {
    // Only the current turn. Never export reply chains, retrieved articles or channel history.
    const messages = [{ role: 'system', content: job.system }, { role: 'user', content: job.text }];
    const cost = Buffer.byteLength(JSON.stringify(messages)) + job.maxTokens + 64;
    if (!userId) throw new Error();
    const provider = await reserve(guildId, channelId, cost, userId);
    const { text, tokens } = await providers.send(provider, messages, job.maxTokens);
    if (typeof text !== 'string') throw new Error();
    counters.provider_tokens_total += Number(tokens) || cost;
    return { text: text.slice(0, 4000) };
  } catch {
    counters.provider_errors_total++;
    throw new Error('Chat provider unavailable or budget exhausted');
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
module.exports = { compare, axes, profile, save, configureExternal, prompt, generate, reserve };
