const { createHmac, timingSafeEqual } = require('node:crypto');
const db = require('../../db');
const enabled = () => (process.env.ATTESTATION_KEY || '').length >= 32;
function sign(kind, data) {
  if (!enabled()) throw new Error('Missing signing key');
  const body = Buffer.from(JSON.stringify({ kind, data })).toString('base64url');
  return body + '.' + createHmac('sha256', process.env.ATTESTATION_KEY).update(body).digest('base64url');
}
function verify(kind, token) {
  if (!enabled() || typeof token !== 'string' || token.length > (kind === 'build' ? 1000000 : 20000)) return null;
  const [body, tag, ...extra] = token.split('.');
  if (extra.length || !tag) return null;
  const expected = createHmac('sha256', process.env.ATTESTATION_KEY).update(body).digest('base64url');
  if (Buffer.byteLength(tag) !== expected.length || !timingSafeEqual(Buffer.from(tag), Buffer.from(expected))) return null;
  try {
    const obj = JSON.parse(Buffer.from(body, 'base64url'));
    return obj?.kind === kind ? obj.data ?? null : null;
  } catch {
    return null;
  }
}
function build(file, includeScripts = false) {
  // A build is a closed list. Never transfer accounts, permissions, webhook URLs or shop delivery messages.
  const { shopItems = [], levelRoles = [], achievements = [], scripts = [] } = file.collections;
  const collections = { levelRoles, achievements, shopItems: shopItems.filter((i) => i.roleId)
    .map(({ name, description, price, currency, type, roleId, minLevel, durationSeconds, oncePerUser }) =>
      ({ name, description, price, currency, type, roleId, minLevel, durationSeconds, oncePerUser, enabled:false })) };
  if (includeScripts) collections.scripts = scripts.map((s) => ({ ...s, enabled:false }));
  const items = JSON.stringify(collections);
  if (/enc:v1:|discord(?:app)?\.com\/api\/webhooks|(?:password|secret|api[_-]?key|token)\s*[:=]/i.test(items)) throw new RangeError();
  const names = { channels:{}, roles:{} };
  for (const kind of Object.keys(names)) {
    for (const [id, info] of Object.entries(file.names[kind])) if (items.includes(id)) names[kind][id] = info;
  }
  const token = sign('build', { format:'dark-settings/2', settings:{}, collections, names });
  if (token.length > 1000000) throw new RangeError();
  return { format:'dark-build/1', token };
}
async function passport(guildId, userId, data) {
  if (!enabled()) return [];
  const [deals, bounties] = await Promise.all([
    db.EconomyDeal.count({ where: { guildId, sellerId: userId, status: 'done' } }),
    db.Bounty.count({ where: { guildId, workerId: userId, status: 'done' } })
  ]);
  const claims = { guildId, userId, deals, bounties, kudos: data.kudos.total, issued: Date.now() };
  const token = sign('passport', claims);
  return [{ attachment: Buffer.from(JSON.stringify({ claims, token }, null, 2)), name: 'passport.json' }];
}
module.exports = { build, enabled, sign, verify, passport };
