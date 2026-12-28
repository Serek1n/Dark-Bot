// Registers the slash commands, but only when a set has changed since the last registration: after an update with new
// commands nobody has to remember `npm run deploy-commands`. The commands live on each server (guild commands), because
// each server chooses its command language in the panel (GuildSettings.commandLang):
//   auto — Russian names and descriptions for members whose Discord is in Russian (/баланс), English for every other
//          language (/balance): English is the base, Russian the ru locale;
//   ru / en — everyone on the server sees the same names.
// Only the commands that also work in the bot's DMs are global, and only for DMs (contexts: 1), so nothing is listed
// twice on a server. The fingerprints of the registered sets are kept in data/commands.hash. The bot checks the
// settings every minute, so a change in the panel (another process) reaches Discord without a restart.
// COMMAND_SYNC=off leaves registration to the manual script.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

const file = path.join(__dirname, '..', '..', 'data', 'commands.hash');
const LANGS = ['auto', 'ru', 'en'];
const langOf = (v) => (LANGS.includes(v) ? v : 'auto');
const jsonOf = (c) => ({ ...c.data.toJSON() });
const MAX_BY_TYPE = { 1: 100, 2: 5, 3: 5 };

function checkLimits(bodies) {
  const counts = {};
  for (const body of bodies) {
    const type = body.type || 1;
    counts[type] = (counts[type] || 0) + 1;
    if (counts[type] > MAX_BY_TYPE[type]) {
      throw new Error(`Discord command quota exceeded (type ${type}, limit ${MAX_BY_TYPE[type]})`);
    }
  }
  return bodies;
}

/** One command for a server whose command language is lang. */
function bodyFor(json, lang) {
  const { localizeCommand } = require('../../i18n/discord');
  const names = require('../../i18n/commandNames');
  const base = { ...json };
  delete base.contexts; delete base.integration_types; delete base.dm_permission; // fields of global commands only
  if (lang === 'ru') return names.russianBase(base);
  if (lang === 'en') return names.englishBase(localizeCommand(base));
  return names.englishFirst(names.localizeNames(localizeCommand(base)));
}

/** The commands of one server, in its language. */
const guildBodies = (commands, lang) => checkLimits([...commands.values()].map((c) => bodyFor(jsonOf(c), langOf(lang))));

/** The global set: only the commands that work in DMs, only in DMs, names by the member's Discord language. */
function globalBodies(commands) {
  const { localizeCommand } = require('../../i18n/discord');
  const names = require('../../i18n/commandNames');
  return checkLimits([...commands.values()].filter((c) => c.dmAllowed).map((c) => names.englishFirst(names.localizeNames(localizeCommand({ ...jsonOf(c), contexts: [1] })))));
}

const fingerprint = (bodies) => crypto.createHash('sha256').update(JSON.stringify(bodies)).digest('hex');

function readState() {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    if (raw.startsWith('{')) { const s = JSON.parse(raw); return { global: s.global || '', guilds: s.guilds || {} }; }
  } catch { /* first start */ }
  return { global: '', guilds: {} }; // nothing yet, or the old format (one global hash): everything is registered again
}
function writeState(state) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(state)); } catch (err) { logger.warn(`commands.hash not written: ${err.message}`); }
}

let running = null;
let timer = null;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The command language of each server: Map(guildId → lang). */
async function languages(ids) {
  const out = new Map(ids.map((id) => [id, 'auto']));
  try {
    const rows = await require('../../db').GuildSettings.findAll({ attributes: ['guildId', 'commandLang'], raw: true });
    for (const r of rows) if (out.has(r.guildId)) out.set(r.guildId, langOf(r.commandLang));
  } catch (err) { logger.warn(`Command languages not read: ${err.message}`); }
  return out;
}

/**
 * Brings the registered commands in line: every server's set in its language, then the global DM set. Only what
 * changed is sent. options.only: guild ids to check (a server the bot just joined). Returns the number of sets sent.
 */
async function syncCommands(client, options = {}) {
  if (String(process.env.COMMAND_SYNC || '').toLowerCase() === 'off') return 0;
  if (!client?.application?.commands?.set || !client.commands?.size) return 0;
  if (running) return running.then(() => syncCommands(client, options));
  running = (async () => {
    const state = readState();
    let sent = 0;
    const ids = options.only || [...(client.guilds?.cache?.keys?.() || [])];
    const langs = await languages(ids);
    const sets = new Map(); // lang → { bodies, hash }
    const setOf = (lang) => {
      if (!sets.has(lang)) { const bodies = guildBodies(client.commands, lang); sets.set(lang, { bodies, hash: `${lang}:${fingerprint(bodies)}` }); }
      return sets.get(lang);
    };
    for (const id of ids) {
      const { bodies, hash } = setOf(langs.get(id));
      if (state.guilds[id] === hash) continue;
      const guild = client.guilds.cache.get(id);
      if (!guild?.commands?.set) continue;
      try {
        await guild.commands.set(bodies);
        state.guilds[id] = hash;
        sent += 1;
        writeState(state);
      } catch (err) {
        logger.warn(`Commands not registered on ${id}: ${err.message}`); // e.g. the bot was added without applications.commands
      }
      if (options.spacing !== 0) await wait(options.spacing || 300);
    }
    if (!options.only) {
      // servers the bot has left are forgotten, so on its return the commands are registered again
      const present = new Set(client.guilds?.cache?.keys?.() || []);
      for (const id of Object.keys(state.guilds)) if (!present.has(id)) delete state.guilds[id];
      const bodies = globalBodies(client.commands);
      const hash = fingerprint(bodies);
      if (state.global !== hash) {
        await client.application.commands.set(bodies);
        state.global = hash;
        sent += 1;
      }
      writeState(state);
    }
    if (sent) logger.info(`Slash commands registered: ${sent} set(s) (new commands or a changed command language).`);
    return sent;
  })().finally(() => { running = null; });
  return running;
}

/** Every minute: a command language changed in the panel reaches Discord. */
function watch(client, every = 60 * 1000) {
  if (timer) clearInterval(timer);
  timer = setInterval(() => { if (!running) syncCommands(client).catch((err) => logger.warn(`Commands were not registered: ${err.message}`)); }, every);
  timer.unref?.();
  require('../utils/scheduler').registerStopHook('command-sync', () => { clearInterval(timer); timer = null; return running; });
  return timer;
}

module.exports = { syncCommands, watch, guildBodies, globalBodies, bodyFor, fingerprint, readState, file };
