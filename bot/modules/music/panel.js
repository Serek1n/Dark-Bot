const { MessageFlags } = require('discord.js');
const { getQueue, destroyQueue } = require('./player');
const { PREFIX, V2, renderEnded, renderQueue, keyOf } = require('./panelView');
const embeds = require('../../utils/embeds');


const VOLUME_STEP = 0.1;
const VOLUME_MAX = 1.5;

function ephemeral(text) {
  return { embeds: [embeds.error(text)], flags: MessageFlags.Ephemeral };
}
const note = (text) => ({ embeds: [embeds.info(text)], flags: MessageFlags.Ephemeral });

/** True when this interaction belongs to the music panel. */
function isMusicButton(interaction) {
  return (interaction.isButton?.() || interaction.isModalSubmit?.() || interaction.isStringSelectMenu?.()) && String(interaction.customId).startsWith(`${PREFIX}:`);
}

/** A panel that no longer works: its buttons go (a V2 card becomes a closed card — it cannot lose all its parts). */
function retire(interaction) {
  const v2 = interaction.message?.flags?.has?.(V2);
  return interaction.update(v2 ? renderEnded('Эта панель больше не работает. Включите музыку снова через `/play`.') : { components: [] });
}

/** The menus of 📜: jump to a track (it plays now) or take it out of the queue. The option names its track. */
async function queuePick(interaction, queue, action) {
  const [iRaw, ...rest] = String(interaction.values?.[0] || '').split('|');
  const i = Number(iRaw); const key = rest.join('|');
  const t = queue.tracks[i];
  if (!t || keyOf(t) !== key) return interaction.update(renderQueue(queue)); // the queue changed meanwhile: show it as it is now
  queue.tracks.splice(i, 1);
  if (action === 'qjump') {
    queue.tracks.unshift(t);
    queue.skip();
    await interaction.update(renderQueue({ ...queue, tracks: queue.tracks.slice(1), playing: t }));
    return interaction.followUp(note(`⏭ Включаю: **${t.title.slice(0, 100)}**`)).catch(() => {});
  }
  queue.refreshPanel();
  await interaction.update(renderQueue(queue));
  return interaction.followUp(note(`🗑 Убрано из очереди: **${t.title.slice(0, 100)}**`)).catch(() => {});
}

const LOOP_TEXT = { off: 'Повтор выключен.', track: '🔂 Повторяю текущий трек.', queue: '🔁 Повторяю всю очередь.', playlist: '🔁 Повторяю плейлист.' };

/** "💾" → a window asking for a name → the queue (what plays now and what waits) becomes a personal playlist. */
async function saveQueue(interaction, queue) {
  const name = interaction.fields.getTextInputValue('name');
  const tracks = [queue.playing, ...queue.tracks].filter(Boolean);
  if (!tracks.length) return interaction.reply(ephemeral('Очередь пуста — сохранять нечего.'));
  const pl = require('./playlists');
  try {
    const p = await pl.create(interaction.user.id, name);
    const r = await pl.addTracks(interaction.user.id, p.id, tracks);
    return interaction.reply(note(`💾 Сохранено в плейлист **${p.name}**: ${r.added} тр.${r.cut ? ` Не поместилось: ${r.cut}.` : ''} Включить потом: \`/playlist play\`.`));
  } catch (err) {
    if (err instanceof pl.PlaylistError) return interaction.reply(ephemeral(err.message));
    throw err;
  }
}

async function handleMusicButton(interaction) {
  const action = String(interaction.customId).split(':')[1];
  const queue = getQueue(interaction.guildId);

  if (!queue) {
    // The session is over; clear the dead buttons from this old message.
    return retire(interaction).catch(() => interaction.reply(ephemeral('Музыка уже не играет.')));
  }

  // saving the queue is allowed from anywhere: it changes nothing for the others
  if (action === 'savemodal') return saveQueue(interaction, queue);
  if (action === 'save') {
    const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
    return interaction.showModal(new ModalBuilder().setCustomId(`${PREFIX}:savemodal`).setTitle('Сохранить очередь в плейлист')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('Название плейлиста').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(60))));
  }

  const userChannel = interaction.member?.voice?.channelId;
  if (userChannel !== queue.voiceChannel.id) {
    return interaction.reply(ephemeral(`Управлять музыкой можно из голосового канала **${queue.voiceChannel.name}**.`));
  }

  // DJ: «Только DJ» keeps the controls for DJs; «skip» from anyone else is a vote (bot/modules/music/dj.js)
  const dj = require('./dj');
  const settings = await require('../leveling').getOrCreateSettings(interaction.guildId).catch(() => null); // no settings: the defaults (anyone controls)
  if (action !== 'queue' && action !== 'skip' && !dj.canControl(interaction.member, settings, queue)) return interaction.reply(ephemeral(dj.DJ_ONLY));

  // the menus of the queue message (an ephemeral message of its own, not the panel)
  if (action === 'qjump' || action === 'qdel') return queuePick(interaction, queue, action);

  // Old panels (from earlier tracks) have their buttons removed, but guard against races anyway.
  if (queue.panelMessage && interaction.message && queue.panelMessage.id !== interaction.message.id) {
    return retire(interaction).catch(() => {});
  }

  if (action === 'toggle') {
    if (queue.paused) queue.resume();
    else queue.pause();
    return interaction.update(queue.renderPanel());
  }

  if (action === 'skip' || action === 'prev') {
    const before = queue.playing;
    if (action === 'prev' && !queue.history.length) {
      return interaction.reply(ephemeral('Предыдущих треков нет.'));
    }
    if (action === 'skip') {
      const vote = dj.decideSkip(queue, interaction.member, settings);
      if (vote.refused) return interaction.reply(ephemeral(dj.DJ_ONLY));
      if (!vote.skip) return interaction.reply(note(dj.voteText(vote)));
    }
    await interaction.deferUpdate();
    if (action === 'prev') queue.back();
    else queue.skip(); // a single track: its card is deleted and the next one gets its own; a playlist: the card is edited
    if (!queue.playlist) return;
    // Make sure the clicked card ends up showing the new track, even when the bot cannot edit messages by itself
    // (editing through this interaction needs no channel rights).
    for (let i = 0; i < 40 && queue.playing === before; i++) await new Promise((r) => setTimeout(r, 250));
    if (queue.panelMessage && queue.panelMessage.id !== interaction.message?.id) return; // a fresh card was posted
    return interaction.editReply(queue.renderPanel()).catch(() => {});
  }

  if (action === 'queue') return interaction.reply(renderQueue(queue));

  if (action === 'shuffle') {
    const n = queue.shuffle();
    await interaction.update(queue.renderPanel());
    return interaction.followUp(note(n > 1 ? `🔀 Очередь перемешана (${n} тр.).` : 'Перемешивать нечего.')).catch(() => {});
  }

  if (action === 'loop') {
    const mode = queue.cycleLoop();
    await interaction.update(queue.renderPanel());
    return interaction.followUp(note(LOOP_TEXT[mode])).catch(() => {});
  }

  if (action === 'stop') {
    const single = !queue.playlist;
    await interaction.deferUpdate();
    destroyQueue(interaction.guildId); // a playlist's card closes with a note; a single track's card is deleted
    if (single) return interaction.followUp(note('⏹ Воспроизведение остановлено.')).catch(() => {});
    return undefined;
  }

  if (action === 'voldown' || action === 'volup') {
    const delta = action === 'volup' ? VOLUME_STEP : -VOLUME_STEP;
    const next = Math.max(0, Math.min(VOLUME_MAX, Math.round((queue.volume + delta) * 100) / 100));
    queue.setVolume(next);
    return interaction.update(queue.renderPanel());
  }

  return interaction.reply(ephemeral('Неизвестная кнопка.'));
}

module.exports = { isMusicButton, handleMusicButton };
