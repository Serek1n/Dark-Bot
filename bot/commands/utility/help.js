const { SlashCommandBuilder, EmbedBuilder, MessageFlags, PermissionsBitField } = require('discord.js');
const { FEATURES, isEnabled } = require('../../utils/features');

// /help is built from the commands the bot really has (bot/commands, with their variants) and the server's modules:
// a command of a module that is switched off is not shown, nor a command the asker has no Discord right for.
// One card per audience: everyone, moderation, server setup; the cards fade from the brand violet to a deep one.
const FROM = [0x9a, 0x93, 0xff];
const TO = [0x4a, 0x42, 0xa8];
function fadeColor(index, total) {
  const t = total > 1 ? index / (total - 1) : 0;
  const [r, g, b] = FROM.map((from, i) => Math.round(from + (TO[i] - from) * t));
  return (r << 16) | (g << 8) | b;
}

const F = PermissionsBitField.Flags;
// rights that make a command a server-setup one (the rest that need a right are moderation)
const SETUP = F.Administrator | F.ManageGuild | F.ManageChannels | F.ManageWebhooks;
const HIDDEN = new Set(['platform']); // the platform owners' own command: not a server's
const OTHER = 'Общее';

let loaded = null; // the commands when the client has none (tests, a command run outside the bot)
function allCommands(client) {
  if (client?.commands?.size) return client.commands;
  if (!loaded) loaded = require('../../handlers/loadCommands').loadCommands();
  return loaded;
}

/** Who a command is for: 'all', 'mod' or 'setup', by the right Discord asks for it. */
function audienceOf(perm) {
  if (perm === null || perm === undefined) return 'all';
  return (BigInt(perm) & SETUP) ? 'setup' : 'mod';
}

/** May this member use a command that asks for `perm`? */
function allowed(member, perm) {
  if (perm === null || perm === undefined) return true;
  try { return Boolean(member?.permissions?.has(BigInt(perm))); } catch { return false; }
}

/** The line of one command: «/name — what it does», or the menu item for a context command. ru: the Russian names. */
function lineOf(json, ru) {
  const N = require('../../../i18n/commandNames');
  if (json.type === 2 || json.type === 3) {
    const name = (ru && N.CONTEXT_MENUS[json.name]) || json.name;
    return json.type === 2 ? `«${name}» — в меню «Приложения» участника` : `«${name}» — в меню «Приложения» сообщения`;
  }
  return `\`/${(ru && N.COMMANDS[json.name]) || json.name}\` — ${json.description}`;
}

/** Are the command names Russian for this member: the server's «Язык команд», or their Discord language. */
const russianNames = (settings, locale) => (settings?.commandLang === 'ru' || settings?.commandLang === 'en' ? settings.commandLang === 'ru' : String(locale || '').startsWith('ru'));

/**
 * The help for one member on one server: [{ audience, groups: [{ title, lines }] }], in the order of FEATURES, with
 * the commands that belong to no module in «Общее».
 */
function helpFor({ commands, settings, member, locale }) {
  const ru = russianNames(settings, locale);
  const byFeature = new Map(FEATURES.map((f) => [f.key, []]));
  const other = [];
  const featureOf = new Map(FEATURES.flatMap((f) => [...f.commands, ...(f.contextCommands || [])].map((c) => [c, f])));
  for (const [name, cmd] of commands) {
    if (HIDDEN.has(name) || !cmd?.data) continue;
    const json = typeof cmd.data.toJSON === 'function' ? cmd.data.toJSON() : cmd.data;
    const perm = json.default_member_permissions ?? null;
    if (!allowed(member, perm)) continue;
    const f = featureOf.get(name);
    if (f && !isEnabled(settings, f.key)) continue;
    (f ? byFeature.get(f.key) : other).push({ audience: audienceOf(perm), line: lineOf(json, ru), context: json.type === 2 || json.type === 3 });
  }
  const out = [];
  for (const audience of ['all', 'mod', 'setup']) {
    const groups = [];
    const pick = (list) => list.filter((c) => c.audience === audience).sort((a, b) => a.context - b.context).map((c) => c.line);
    for (const f of FEATURES) { const lines = pick(byFeature.get(f.key)); if (lines.length) groups.push({ title: f.title, lines }); }
    const rest = pick(other);
    if (rest.length) groups.push({ title: OTHER, lines: rest });
    if (groups.length || audience === 'setup') out.push({ audience, groups });
  }
  return out.filter((a) => a.groups.length || (a.audience === 'setup' && canSetup(member)));
}

const canSetup = (member) => allowed(member, F.ManageGuild);

const TITLES = { all: 'Команды для всех', mod: 'Модерация', setup: 'Настройка сервера' };

function panelLine() {
  const url = process.env.WEB_BASE_URL ? `${process.env.WEB_BASE_URL.replace(/\/$/, '')}/dashboard` : null;
  return url ? `Модули, каналы, роли и тексты настраиваются в веб-панели: ${url}` : 'Модули, каналы, роли и тексты настраиваются в веб-панели бота: войдите в неё через Discord.';
}

/** A field's value is at most 1024 characters: the lines that fit, then «и ещё N». */
function fit(lines) {
  const out = [];
  let len = 0;
  for (let i = 0; i < lines.length; i++) {
    const tail = `и ещё ${lines.length - i}`;
    if (len + lines[i].length + 2 + tail.length > 1024) { out.push(tail); break; }
    out.push(lines[i]); len += lines[i].length + 1;
  }
  return out.join('\n');
}

function toEmbed(card, index, total) {
  const e = new EmbedBuilder().setColor(fadeColor(index, total)).setTitle(TITLES[card.audience]);
  if (card.audience === 'setup') e.setDescription(panelLine());
  e.addFields(card.groups.slice(0, 25).map((g) => ({ name: g.title, value: fit(g.lines) })));
  return e;
}

module.exports = {
  data: new SlashCommandBuilder().setName('help').setDescription('Что умеет бот и какие команды вам доступны'),
  helpFor,

  async execute(interaction) {
    const guildId = interaction.guildId || interaction.guild?.id;
    const settings = guildId ? await require('../../modules/leveling').getOrCreateSettings(guildId).catch(() => null) : null;
    const cards = helpFor({ commands: allCommands(interaction.client), settings, member: interaction.member, locale: interaction.locale });
    const embeds = cards.map((c, i) => toEmbed(c, i, cards.length));
    embeds[embeds.length - 1].setFooter({ text: 'Показаны команды, которые доступны вам на этом сервере. Язык названий команд меняется в панели: Базовые настройки → Язык команд' });
    // Ephemeral: the list depends on who asks, and it keeps busy channels tidy.
    await interaction.reply({ embeds, flags: MessageFlags.Ephemeral });
  }
};
