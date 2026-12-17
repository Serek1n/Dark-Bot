// Linked outside accounts (WP-105, DEC-31): a Discord user proves on /me that a GitHub, Twitch or Steam account is theirs.
//   · GitHub and Twitch — OAuth2 «authorization code» with no scopes: the code is traded for a token, the token is used once to
//     read the account's public id and login, and is then revoked and forgotten. No token is ever stored.
//   · Steam — OpenID 2.0: the answer is sent back to steamcommunity.com (check_authentication) and only «is_valid:true»
//     counts; the return address, the provider's address and the signed fields are checked too.
//   · A random «state» lives in the session for 10 minutes and is used once, so a link cannot be pushed on someone else.
//   · One outside account belongs to one Discord user; a person has at most one account of each kind.
//   · Servers may give a role to members who linked an account of a kind (LinkRole); the role is checked by safeRole at the
//     moment of giving, like every role the bot gives by itself.
//   · A server's API key finds a member by an outside account only when the person turned «show to servers» on.
// The outside hosts are fixed (github.com, api.github.com, id.twitch.tv, api.twitch.tv, steamcommunity.com): no address
// comes from a user, so there is nothing to point at the bot's own network.
const crypto = require('crypto');
const db = require('../../db');
const logger = require('../utils/logger');

const STATE_MS = 10 * 60 * 1000;
const STEAM_OP = 'https://steamcommunity.com/openid/login';
const OPENID_NS = 'http://specs.openid.net/auth/2.0';
const PROVIDERS = {
  github: { title: 'GitHub', env: ['GITHUB_OAUTH_CLIENT_ID', 'GITHUB_OAUTH_SECRET'], profile: (a) => `https://github.com/${encodeURIComponent(a.login || '')}` },
  twitch: { title: 'Twitch', env: ['TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET'], profile: (a) => `https://www.twitch.tv/${encodeURIComponent(a.login || '')}` },
  steam: { title: 'Steam', env: [], profile: (a) => `https://steamcommunity.com/profiles/${a.externalId}` }
};
const KINDS = Object.keys(PROVIDERS);

class LinkError extends Error {}

const base = () => String(process.env.WEB_BASE_URL || '').replace(/\/+$/, '');
const callbackUrl = (provider) => `${base()}/me/links/${provider}/callback`;
const isKind = (p) => KINDS.includes(String(p));
/** Is this provider set up on this bot (its keys are in the environment)? Steam needs no keys. */
const configured = (p) => isKind(p) && Boolean(base()) && PROVIDERS[p].env.every((k) => String(process.env[k] || '').trim());

// ---------------------------------------------------------------- outside requests (replaced in tests)
async function axiosHttp({ method = 'GET', url, headers = {}, form = null, json = null, auth = null }) {
  const axios = require('axios');
  const r = await axios({
    method, url, headers: { 'User-Agent': 'DarkBot-Links', ...headers }, auth: auth || undefined,
    data: form ? new URLSearchParams(form).toString() : json || undefined,
    timeout: 8000, maxRedirects: 0, maxContentLength: 256 * 1024, validateStatus: () => true, responseType: 'text', transformResponse: (x) => x
  });
  let data = r.data;
  try { data = JSON.parse(r.data); } catch { /* text answer (Steam) */ }
  return { status: r.status, data };
}
let http = axiosHttp;

// ---------------------------------------------------------------- state in the session
function newState(session, provider) {
  const s = crypto.randomBytes(24).toString('base64url');
  session.linkState = { p: provider, s, at: Date.now() };
  return s;
}
/** The state from the answer must be this session's, of this provider, fresh; it is used once. */
function takeState(session, provider, got, now = Date.now()) {
  const st = session?.linkState;
  if (session) delete session.linkState;
  if (!st || st.p !== provider || now - Number(st.at) > STATE_MS || typeof got !== 'string') return false;
  const a = Buffer.from(String(st.s)); const b = Buffer.from(got);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Where to send the person to prove the account. */
function startUrl(provider, session) {
  if (!configured(provider)) throw new LinkError('Этот сервис не подключён на этом боте.');
  const state = newState(session, provider);
  if (provider === 'github') {
    return `https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: process.env.GITHUB_OAUTH_CLIENT_ID, redirect_uri: callbackUrl('github'), scope: '', state, allow_signup: 'false' })}`;
  }
  if (provider === 'twitch') {
    return `https://id.twitch.tv/oauth2/authorize?${new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, redirect_uri: callbackUrl('twitch'), response_type: 'code', scope: '', state, force_verify: 'true' })}`;
  }
  return `${STEAM_OP}?${new URLSearchParams({
    'openid.ns': OPENID_NS, 'openid.mode': 'checkid_setup', 'openid.return_to': `${callbackUrl('steam')}?state=${state}`, 'openid.realm': `${base()}/`,
    'openid.identity': `${OPENID_NS}/identifier_select`, 'openid.claimed_id': `${OPENID_NS}/identifier_select`
  })}`;
}

// ---------------------------------------------------------------- proving the account
async function github(code) {
  const tok = await http({ method: 'POST', url: 'https://github.com/login/oauth/access_token', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, form: { client_id: process.env.GITHUB_OAUTH_CLIENT_ID, client_secret: process.env.GITHUB_OAUTH_SECRET, code, redirect_uri: callbackUrl('github') } });
  const token = tok.status === 200 && typeof tok.data?.access_token === 'string' ? tok.data.access_token : null;
  if (!token) throw new LinkError('GitHub не подтвердил вход. Попробуйте ещё раз.');
  try {
    const me = await http({ url: 'https://api.github.com/user', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } });
    if (me.status !== 200 || !Number.isSafeInteger(Number(me.data?.id))) throw new LinkError('GitHub не отдал данные аккаунта. Попробуйте ещё раз.');
    return { externalId: String(me.data.id), login: String(me.data.login || '').slice(0, 100) };
  } finally { // the token is not needed any more: GitHub forgets it too
    http({ method: 'DELETE', url: `https://api.github.com/applications/${encodeURIComponent(process.env.GITHUB_OAUTH_CLIENT_ID)}/grant`, headers: { Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, auth: { username: process.env.GITHUB_OAUTH_CLIENT_ID, password: process.env.GITHUB_OAUTH_SECRET }, json: { access_token: token } }).catch(() => {});
  }
}

async function twitch(code) {
  const tok = await http({ method: 'POST', url: 'https://id.twitch.tv/oauth2/token', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, form: { client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: callbackUrl('twitch') } });
  const token = tok.status === 200 && typeof tok.data?.access_token === 'string' ? tok.data.access_token : null;
  if (!token) throw new LinkError('Twitch не подтвердил вход. Попробуйте ещё раз.');
  try {
    const me = await http({ url: 'https://api.twitch.tv/helix/users', headers: { Authorization: `Bearer ${token}`, 'Client-Id': process.env.TWITCH_CLIENT_ID } });
    const u = Array.isArray(me.data?.data) ? me.data.data[0] : null;
    if (me.status !== 200 || !u || !/^\d{1,20}$/.test(String(u.id))) throw new LinkError('Twitch не отдал данные аккаунта. Попробуйте ещё раз.');
    return { externalId: String(u.id), login: String(u.login || '').slice(0, 100) };
  } finally {
    http({ method: 'POST', url: 'https://id.twitch.tv/oauth2/revoke', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, form: { client_id: process.env.TWITCH_CLIENT_ID, token } }).catch(() => {});
  }
}

/** Steam OpenID 2.0: the answer is checked here and then by Steam itself. */
async function steam(query, state) {
  const q = {};
  for (const [k, v] of Object.entries(query || {})) if (k.startsWith('openid.') && typeof v === 'string') q[k] = v;
  if (q['openid.mode'] !== 'id_res' || q['openid.ns'] !== OPENID_NS || q['openid.op_endpoint'] !== STEAM_OP) throw new LinkError('Steam не подтвердил вход. Попробуйте ещё раз.');
  if (q['openid.return_to'] !== `${callbackUrl('steam')}?state=${state}`) throw new LinkError('Ответ Steam пришёл не по тому адресу.');
  const m = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(q['openid.claimed_id'] || '');
  if (!m || q['openid.identity'] !== q['openid.claimed_id']) throw new LinkError('Steam не отдал номер аккаунта.');
  const signed = String(q['openid.signed'] || '').split(',');
  if (!['claimed_id', 'identity', 'return_to', 'response_nonce', 'op_endpoint'].every((f) => signed.includes(f))) throw new LinkError('Ответ Steam не подписан.');
  const check = await http({ method: 'POST', url: STEAM_OP, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, form: { ...q, 'openid.mode': 'check_authentication' } });
  if (check.status !== 200 || !/(^|\n)is_valid:true(\n|$)/.test(String(check.data || ''))) throw new LinkError('Steam не подтвердил подпись ответа.');
  return { externalId: m[1], login: null };
}

/**
 * The person came back from the provider. Checks the state, proves the account and links it.
 * Returns the LinkedAccount row; throws LinkError with Russian text.
 */
async function finish(provider, session, query, userId, client = null) {
  if (!isKind(provider) || !configured(provider)) throw new LinkError('Этот сервис не подключён на этом боте.');
  const state = String(query?.state || '');
  if (!takeState(session, provider, state)) throw new LinkError('Ссылка устарела или открыта не из этого браузера. Нажмите «Привязать» ещё раз.');
  if (query?.error) throw new LinkError('Привязка отменена.');
  let who;
  if (provider === 'steam') who = await steam(query, state);
  else {
    const code = String(query?.code || '');
    if (!/^[\w.-]{4,512}$/.test(code)) throw new LinkError('Нет кода подтверждения. Попробуйте ещё раз.');
    who = provider === 'github' ? await github(code) : await twitch(code);
  }
  return link(userId, provider, who, client);
}

// ---------------------------------------------------------------- the links
async function link(userId, provider, { externalId, login }, client = null) {
  const other = await db.LinkedAccount.findOne({ where: { provider, externalId: String(externalId) } });
  if (other && other.userId !== String(userId)) throw new LinkError(`Этот аккаунт ${PROVIDERS[provider].title} уже привязан к другому аккаунту Discord. Сначала отвяжите его там.`);
  const mine = await db.LinkedAccount.findOne({ where: { userId: String(userId), provider } });
  let row;
  try {
    if (mine) row = await mine.update({ externalId: String(externalId), login: login || null });
    else row = await db.LinkedAccount.create({ userId: String(userId), provider, externalId: String(externalId), login: login || null });
  } catch (err) { // two links at the same moment: the unique index answers, not a crash
    if (err?.name === 'SequelizeUniqueConstraintError') throw new LinkError(`Этот аккаунт ${PROVIDERS[provider].title} уже привязан. Обновите страницу.`);
    throw err;
  }
  if (client) await syncUser(client, userId, provider, true).catch((err) => logger.warn(`[links] role sync: ${err.message}`));
  return row;
}

async function unlink(userId, provider, client = null) {
  if (!isKind(provider)) return false;
  const n = await db.LinkedAccount.destroy({ where: { userId: String(userId), provider } });
  if (n && client) await syncUser(client, userId, provider, false).catch((err) => logger.warn(`[links] role sync: ${err.message}`));
  return n > 0;
}

async function setShare(userId, provider, on) {
  const [n] = await db.LinkedAccount.update({ shareWithServers: Boolean(on) }, { where: { userId: String(userId), provider: String(provider) } });
  return n > 0;
}

async function listOf(userId) {
  const rows = await db.LinkedAccount.findAll({ where: { userId: String(userId) }, order: [['provider', 'ASC']] });
  return rows.map((r) => ({ ...r.get({ plain: true }), title: PROVIDERS[r.provider]?.title || r.provider, profile: PROVIDERS[r.provider]?.profile(r) || null }));
}

/** For a server's API key: the Discord user behind an outside account, only when the person allowed it. */
async function findShared(provider, externalId) {
  if (!isKind(provider) || !/^[\w.-]{1,64}$/.test(String(externalId || ''))) return null;
  return db.LinkedAccount.findOne({ where: { provider, externalId: String(externalId), shareWithServers: true } });
}
async function sharedOf(userId) {
  const rows = await db.LinkedAccount.findAll({ where: { userId: String(userId), shareWithServers: true } });
  return rows.map((r) => ({ provider: r.provider, id: r.externalId, login: r.login }));
}

// ---------------------------------------------------------------- roles for linked accounts
const roleCache = new Map(); // guildId → [{ provider, roleId }]
async function rolesOf(guildId) {
  if (!roleCache.has(guildId)) roleCache.set(guildId, (await db.LinkRole.findAll({ where: { guildId } })).map((r) => ({ provider: r.provider, roleId: r.roleId })));
  return roleCache.get(guildId);
}

/** The panel saves the roles of a server: { github: roleId|null, … }. `check(roleId)` is the panel's roleGuard; a role kept as it was is not checked again. */
async function setRoles(guildId, wanted, check = () => null) {
  const now = await rolesOf(guildId);
  const errors = [];
  for (const p of KINDS) {
    const roleId = /^\d{15,25}$/.test(String(wanted[p] || '')) ? String(wanted[p]) : null;
    const cur = now.find((x) => x.provider === p)?.roleId || null;
    if (roleId === cur) continue;
    if (!roleId) { await db.LinkRole.destroy({ where: { guildId, provider: p } }); continue; }
    const why = check(roleId);
    if (why) { errors.push(`${PROVIDERS[p].title}: ${why}`); continue; }
    const row = await db.LinkRole.findOne({ where: { guildId, provider: p } });
    if (row) await row.update({ roleId }); else await db.LinkRole.create({ guildId, provider: p, roleId });
  }
  roleCache.delete(guildId);
  return errors;
}

/** Gives or takes one server's role of a provider to one member. Returns 'added' | 'removed' | null. */
async function setMemberRole(guild, member, roleId, has) {
  const role = guild.roles.cache.get(roleId);
  if (!role || !member) return null;
  const now = member.roles.cache.has(roleId);
  if (has && !now) {
    if (require('../utils/safeRole').selfGiveRefusal(role, guild)) return null; // the role got rights later: not given
    await member.roles.add(roleId, 'Привязан внешний аккаунт').catch((err) => logger.warn(`[links] add role: ${err.message}`));
    return 'added';
  }
  if (!has && now) { await member.roles.remove(roleId, 'Внешний аккаунт отвязан').catch((err) => logger.warn(`[links] remove role: ${err.message}`)); return 'removed'; }
  return null;
}

/** The person linked or unlinked an account: every server of the bot where they are a member and that gives a role for it. */
async function syncUser(client, userId, provider, has) {
  const rows = await db.LinkRole.findAll({ where: { provider } });
  let n = 0;
  for (const r of rows) {
    const guild = client?.guilds?.cache?.get(r.guildId);
    if (!guild) continue;
    const member = await guild.members.fetch(String(userId)).catch(() => null);
    if (await setMemberRole(guild, member, r.roleId, has)) n++;
  }
  return n;
}

/** A member joined: the roles for the accounts they linked earlier. */
async function onMemberAdd(member) {
  if (!member?.guild || member.user?.bot) return 0;
  const roles = await rolesOf(member.guild.id);
  if (!roles.length) return 0;
  const have = new Set((await db.LinkedAccount.findAll({ where: { userId: member.id }, attributes: ['provider'] })).map((r) => r.provider));
  let n = 0;
  for (const r of roles) if (have.has(r.provider) && await setMemberRole(member.guild, member, r.roleId, true)) n++;
  return n;
}

module.exports = {
  PROVIDERS, KINDS, STATE_MS, STEAM_OP, LinkError, configured, callbackUrl, startUrl, takeState, finish, link, unlink, setShare, listOf,
  findShared, sharedOf, rolesOf, setRoles, syncUser, onMemberAdd,
  _setHttp: (fn) => { http = fn || axiosHttp; }, _reset: () => roleCache.clear()
};
