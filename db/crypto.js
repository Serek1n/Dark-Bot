// Secrets kept in the database (the log webhook token) are stored encrypted with AES-256-GCM, so a copy of the database file alone
// does not give anyone the right to post as the bot's webhook. The key comes from DATA_KEY in .env, or, if that is not set,
// from SESSION_SECRET (which the panel needs anyway). Keep that value: with another key the saved token cannot be read and the
// forum has to be connected again in the panel.
const crypto = require('crypto');

const PREFIX = 'enc:v1:';
const MIN_SECRET_LENGTH = 24;
const LEGACY_SECRET_LENGTH = 16;

const warned = new Set();
function warnOnce(what, text) {
  if (warned.has(what)) return;
  warned.add(what);
  let log = null; try { log = require('../bot/utils/logger'); } catch { /* used outside the bot */ }
  if (log?.warn) log.warn('[crypto] ' + text); else console.warn('[crypto] ' + text); // with the time, like every other line
}

const keyOf = (secret) => crypto.createHash('sha256').update('dark-bot:data:v1:' + secret).digest();

function keyStatus() {
  const secret = process.env.DATA_KEY || process.env.SESSION_SECRET;
  if (!secret || secret.trim().length < MIN_SECRET_LENGTH) return 'missing';
  return process.env.DATA_KEY ? 'dedicated' : 'session';
}

function keyForRead() {
  const secret = process.env.DATA_KEY || process.env.SESSION_SECRET;
  if (!secret || secret.length < LEGACY_SECRET_LENGTH) return null;
  if (!process.env.DATA_KEY) warnOnce('fallback', 'DATA_KEY is not set: SESSION_SECRET is used as the key. Add DATA_KEY with the same value as SESSION_SECRET to .env (then SESSION_SECRET can be changed without losing saved secrets).');
  return keyOf(secret);
}

const isEncrypted = (v) => typeof v === 'string' && v.startsWith(PREFIX);

/** Encrypts a new secret. Legacy keys remain usable to read and rotate existing values. */
function encrypt(value) {
  if (value === null || value === undefined || value === '' || isEncrypted(value)) return value;
  requireWriteKey();
  return seal(value, keyForRead());
}

function requireWriteKey() {
  if (keyStatus() !== 'missing') return;
  throw Object.assign(new Error('Для сохранения секретов задайте DATA_KEY или SESSION_SECRET от 24 символов.'), { code: 'DATA_KEY_REQUIRED' });
}

function checkKey() {
  if (keyStatus() === 'missing') {
    warnOnce('nokey', 'DATA_KEY/SESSION_SECRET is missing or shorter than 24 characters: new secrets cannot be saved.');
    return false;
  }
  return Boolean(keyForRead());
}
function seal(value, k) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
  const body = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** Opens a sealed value with a key of keyOf(); throws when the key is another one or the value is damaged. */
function open(value, k) {
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

/** Decrypts; an old plain value is returned as it is, an unreadable one (other key, damaged) gives null. */
function decrypt(value) {
  if (!isEncrypted(value)) return value;
  const k = keyForRead();
  if (!k) { warnOnce('nodecrypt', 'an encrypted secret cannot be read: no key is set.'); return null; }
  try { return open(value, k); } catch {
    warnOnce('badkey', 'an encrypted secret cannot be read (another key or damaged value): reconnect it in the panel.');
    return null;
  }
}

module.exports = { MIN_SECRET_LENGTH, LEGACY_SECRET_LENGTH, keyStatus, checkKey, requireWriteKey, encrypt, decrypt, isEncrypted, keyOf, seal, open }; // the last three: scripts/rekey-data.js
