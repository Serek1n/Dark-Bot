const records = require('../utils/records');
const crypto = require('../../db/crypto');
const { inTransaction } = require('../../db');
const { counters } = require('./operations');
const logger = require('../utils/logger');
const monitored = new Set(['guild', 'moderation', 'imageModeration']);
const lastRequest = new Map();
const usageKey = (owner, provider, day) => `${owner}:${provider}:${day}`;
const statusKey = (guildId, owner) => guildId + ':' + owner;
class ProviderError extends Error {
  constructor(code, providerStatus = null) {
    super(code);
    this.code = code;
    this.providerStatus = providerStatus;
  }
}
const urls = {
  openai: 'https://api.openai.com/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages'
};
// Presets for the panel. Keep exact API IDs and mark the models that accept image input.
const models = {
  openai: [['gpt-5.4-mini', true], ['gpt-5-mini', true], ['gpt-4.1-mini', true]],
  anthropic: [['claude-sonnet-4-6', true], ['claude-haiku-4-5', true]],
  gemini: [['gemini-3.1-flash-lite', true], ['gemini-3.5-flash-lite', true]],
  openrouter: [
    ['openai/gpt-5.4-mini', true], ['anthropic/claude-sonnet-4.6', true], ['google/gemini-3.1-flash-lite', true],
    ['deepseek/deepseek-v4-flash', false], ['deepseek/deepseek-v4-pro', false]
  ],
  deepseek: [['deepseek-v4-flash', false], ['deepseek-v4-pro', false]]
};
function credentials(body) {
  if (typeof body.provider !== 'string' || !Object.hasOwn(urls, body.provider) || typeof body.secret !== 'string' || crypto.isEncrypted(body.secret) ||
      !/^[!-~]{12,512}$/.test(body.secret) || typeof body.model !== 'string' || !/^[\w.:/-]{1,120}$/.test(body.model) ||
      crypto.keyStatus() !== 'dedicated') throw new RangeError();
  const budget = Number(body.limit);
  if (!Number.isSafeInteger(budget) || budget <= 0 || budget > 1000000) throw new RangeError();
  const secret = crypto.encrypt(body.secret);
  if (!crypto.isEncrypted(secret)) throw new RangeError();
  return { provider: body.provider, model: body.model, secret, budget };
}
async function configure(guildId, owner, body) {
  if (body.remove === 'yes') await records.remove(guildId, 'provider', owner);
  else await records.set(guildId, 'provider', owner, credentials(body));
  forgetStatus(guildId, owner);
}
function savedProvider(cfg, owner) {
  const key = crypto.keyStatus() === 'dedicated' && crypto.isEncrypted(cfg.secret) && crypto.decrypt(cfg.secret);
  if (!key || !Object.hasOwn(urls, cfg.provider)) throw new ProviderError('credentials');
  if (cfg.provider === 'deepseek' && /^deepseek$/i.test(cfg.model)) throw new ProviderError('deepseek-model');
  return { url: urls[cfg.provider], provider: cfg.provider, model: cfg.model, key, budget: cfg.budget, owner };
}
function formState(cfg, { images = false } = {}) {
  const canSave = crypto.keyStatus() === 'dedicated';
  return {
    canSave,
    configured: Boolean(cfg),
    readable: Boolean(canSave && crypto.isEncrypted(cfg?.secret) && crypto.decrypt(cfg.secret)),
    provider: cfg?.provider || 'openai',
    model: cfg?.model || '',
    modelChoices: Object.fromEntries(Object.entries(models).map(([provider, choices]) => [
      provider, choices.filter(([, vision]) => !images || vision).map(([id]) => id)
    ])),
    budget: cfg?.budget || 10000
  };
}
async function diagnostics(guildId, owner, cfg) {
  const day = new Date().toISOString().slice(0, 10);
  const [budgetUsed, usage] = cfg ? await Promise.all([
    records.get(guildId, owner === 'imageModeration' ? 'budget' : 'token_budget', `${day}:${owner}`),
    records.get(guildId, 'provider_usage', usageKey(owner, cfg.provider, day))
  ]) : [];
  const last = lastRequest.get(statusKey(guildId, owner));
  return {
    used: Number(budgetUsed) || 0,
    usage,
    last: last && cfg && last.provider === cfg.provider && last.model === cfg.model ? last : null
  };
}
const forgetStatus = (guildId, owner) => lastRequest.delete(statusKey(guildId, owner));
async function reserveBudget(guildId, bucket, cost, budget, transaction) {
  const spent = await records.get(guildId, 'budget', bucket, transaction) || 0;
  if (!Number.isSafeInteger(budget) || spent + cost > budget) throw new ProviderError('request-budget');
  await records.set(guildId, 'budget', bucket, spent + cost, new Date(Date.now() + 172800000), transaction);
}
async function reserveTokens(guildId, limits, cost, transaction) {
  const day = new Date().toISOString().slice(0, 10);
  const buckets = [];
  for (const [owner, limit] of limits) {
    const bucket = `${day}:${owner}`;
    const used = await records.get(guildId, 'token_budget', bucket, transaction) || 0;
    if (!Number.isSafeInteger(limit) || used + cost > limit) throw new ProviderError('budget');
    await records.set(guildId, 'token_budget', bucket, used + cost, new Date(Date.now() + 172800000), transaction);
    buckets.push(bucket);
  }
  return { day, cost, buckets };
}
async function settleTokens(guildId, reservation, tokens) {
  if (!reservation || tokens === null || tokens === reservation.cost) return;
  try {
    await inTransaction(async (t) => {
      for (const bucket of reservation.buckets) {
        const used = await records.get(guildId, 'token_budget', bucket, t);
        if (used === null) continue;
        await records.set(guildId, 'token_budget', bucket, used - reservation.cost + tokens, new Date(Date.now() + 172800000), t);
      }
    });
  } catch {
    logger.warn('Could not settle AI token reservation');
  }
}
async function resolve(guildId, userId, t) {
  for (const owner of [userId, 'guild'].filter(Boolean)) {
    const cfg = await records.get(guildId, 'provider', owner, t);
    if (!cfg) continue;
    return savedProvider(cfg, owner);
  }
  const url = new URL(process.env.CHAT_PROVIDER_URL);
  const local = ['127.0.0.1','localhost'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('Provider unavailable');
  const key = process.env.CHAT_PROVIDER_KEY;
  if ((!key && !local) || !process.env.CHAT_PROVIDER_MODEL) throw new Error('Provider unavailable');
  return { url, model: process.env.CHAT_PROVIDER_MODEL, key, owner: 'host', budget: Number(process.env.CHAT_PROVIDER_LIMIT) || 0 };
}
const isTokenCount = (value) => Number.isSafeInteger(value) && value >= 0;
function reportedTokens(usage, anthropic) {
  if (!usage) return null;
  if (!anthropic && isTokenCount(usage.total_tokens)) return usage.total_tokens;
  const counts = anthropic
    ? [usage.input_tokens, usage.output_tokens, usage.cache_creation_input_tokens ?? 0, usage.cache_read_input_tokens ?? 0]
    : [usage.prompt_tokens, usage.completion_tokens];
  if (!counts.every(isTokenCount)) return null;
  const total = counts.reduce((sum, count) => sum + count, 0);
  return isTokenCount(total) ? total : null;
}
async function send(cfg, messages, maxTokens, { deadline, signal, onPartial } = {}) {
  const anthropic = cfg.provider === 'anthropic';
  const headers = { 'Content-Type': 'application/json' };
  const limit = cfg.provider === 'openai' ? 'max_completion_tokens' : 'max_tokens';
  const body = { model: cfg.model, messages, [limit]: maxTokens };
  const stream = typeof onPartial === 'function' && ['openai', 'openrouter', 'deepseek', 'anthropic'].includes(cfg.provider);
  if (stream) {
    body.stream = true;
    if (['openai', 'deepseek'].includes(cfg.provider)) body.stream_options = { include_usage: true };
  }
  if (cfg.provider === 'deepseek' && (cfg.connectionTest || cfg.model === 'deepseek-v4-flash')) {
    body.thinking = { type: 'disabled' };
  }
  if (anthropic) {
    headers['x-api-key'] = cfg.key;
    headers['anthropic-version'] = '2023-06-01';
    body.system = messages[0].content;
    body.messages = messages.slice(1);
  } else if (cfg.key) headers.Authorization = 'Bearer ' + cfg.key;
  const remaining = deadline == null ? 15000 : Math.min(15000, deadline - Date.now());
  if (remaining <= 0) throw new ProviderError('timeout');
  const timeout = AbortSignal.timeout(remaining);
  const response = await fetch(cfg.url, { method: 'POST', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers, body: JSON.stringify(body) })
    .catch((error) => { throw new ProviderError(error.name === 'TimeoutError' ? 'timeout' : 'network'); });
  if (!response.ok) throw new ProviderError('http', response.status);
  if (stream && response.headers?.get?.('content-type')?.includes('text/event-stream') && response.body) {
    return require('../utils/chatStream').readChatStream(response, { anthropic, onPartial, reportedTokens })
      .catch(() => { throw new ProviderError(timeout.aborted ? 'timeout' : 'response'); });
  }
  const data = await response.json().catch((error) => { throw new ProviderError(error.name === 'TimeoutError' ? 'timeout' : 'response'); });
  if (!data || typeof data !== 'object') throw new ProviderError('response');
  const choice = data.choices?.[0];
  return {
    text: anthropic ? data.content?.find((part) => part.type === 'text')?.text : choice?.message?.content,
    tokens: reportedTokens(data.usage, anthropic),
    cut: anthropic ? data.stop_reason === 'max_tokens' : choice?.finish_reason === 'length'
  };
}

async function recordUsage(guildId, cfg, day, tokens) {
  counters.provider_tokens_total += tokens ?? 0;
  if (cfg.owner === 'host') return;
  const key = usageKey(cfg.owner, cfg.provider, day);
  await inTransaction(async (t) => {
    if (!monitored.has(cfg.owner) && !await records.get(guildId, 'provider', cfg.owner, t)) return;
    const usage = await records.get(guildId, 'provider_usage', key, t) || { tokens: 0, reported: 0, unreported: 0 };
    if (tokens === null) usage.unreported++;
    else {
      usage.tokens += tokens;
      usage.reported++;
    }
    await records.set(guildId, 'provider_usage', key, usage, new Date(Date.now() + 172800000), t);
  });
}

async function trackedSend(guildId, cfg, messages, maxTokens, validate, reservation, options) {
  const day = reservation?.day ?? new Date().toISOString().slice(0, 10);
  const record = (ok, status = null) => {
    if (!monitored.has(cfg.owner)) return;
    const key = statusKey(guildId, cfg.owner);
    lastRequest.delete(key);
    lastRequest.set(key, { provider: cfg.provider, model: cfg.model, at: Date.now(), ok, status });
    if (lastRequest.size > 1500) lastRequest.delete(lastRequest.keys().next().value);
  };
  try {
    const result = await send(cfg, messages, maxTokens, options).catch(async (err) => {
      const status = err?.providerStatus;
      if (status >= 400 && status < 500 && status !== 408) await settleTokens(guildId, reservation, 0);
      throw err;
    });
    await settleTokens(guildId, reservation, result.tokens);
    await recordUsage(guildId, cfg, day, result.tokens).catch(() => logger.warn('Could not save AI provider usage'));
    const output = validate(result);
    record(true);
    return output;
  } catch (err) {
    record(false, Number.isInteger(err?.providerStatus) ? err.providerStatus : null);
    throw err;
  }
}
function moderationScores(text, keys) {
  if (typeof text !== 'string' || text.length > 512) throw new ProviderError('classification');
  let scores;
  try { scores = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s+([\s\S]*?)\s+\x60{3}$/i, '$1')); }
  catch { throw new ProviderError('classification'); }
  if (!scores || Object.keys(scores).length !== keys.length ||
      !keys.every((key) => Object.hasOwn(scores, key) && Number.isFinite(scores[key]) && scores[key] >= 0 && scores[key] <= 1)) {
    throw new ProviderError('classification');
  }
  return scores;
}
module.exports = { ProviderError, configure, credentials, formState, diagnostics, forgetStatus, moderationScores, reserveBudget, reserveTokens, settleTokens, resolve, savedProvider, send, trackedSend, urls };
