require('dotenv').config();
const { REST, Routes } = require('discord.js');
const { loadCommands } = require('./handlers/loadCommands');
const logger = require('./utils/logger');

// The same sets as at start (bot/modules/commandSync.js): the commands live on each server, in the language chosen in
// the panel («Язык команд»); the global set holds only the commands that work in the bot's DMs, for DMs.
async function main() {
  const sync = require('./modules/commandSync');
  const commands = loadCommands();
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  const app = process.env.DISCORD_CLIENT_ID;
  const db = require('../db');
  await db.init(); // the commandLang column exists (migrations)

  const guilds = await rest.get(Routes.userGuilds());
  const langs = new Map((await db.GuildSettings.findAll({ attributes: ['guildId', 'commandLang'], raw: true }).catch(() => [])).map((r) => [r.guildId, r.commandLang]));
  const state = { global: '', guilds: {} };
  logger.info(`Registering commands on ${guilds.length} servers...`);
  for (const g of guilds) {
    const lang = ['ru', 'en'].includes(langs.get(g.id)) ? langs.get(g.id) : 'auto';
    const body = sync.guildBodies(commands, lang);
    try {
      await rest.put(Routes.applicationGuildCommands(app, g.id), { body });
      state.guilds[g.id] = `${lang}:${sync.fingerprint(body)}`;
    } catch (err) { logger.warn(`${g.id}: ${err.message}`); }
  }
  const global = sync.globalBodies(commands);
  await rest.put(Routes.applicationCommands(app), { body: global });
  state.global = sync.fingerprint(global);
  require('fs').mkdirSync(require('path').dirname(sync.file), { recursive: true });
  require('fs').writeFileSync(sync.file, JSON.stringify(state)); // the bot does not send the same sets again at start
  logger.info('Done. Discord may need a minute (and Ctrl+R in the client) to refresh the list.');
}

main().catch((err) => {
  logger.error(err);
  process.exit(1);
});
