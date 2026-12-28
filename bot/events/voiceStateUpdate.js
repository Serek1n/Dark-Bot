const { getOrCreateSettings } = require('../modules/leveling');
const { TempVoiceChannel } = require('../../db');
const logger = require('../utils/logger');
const { getQueue, destroyQueue } = require('../modules/music/player');
const { trackVoiceState } = require('../modules/voiceTime');
const { isTempRoom, forgetTempRoom } = require('../modules/tempRooms');
const { eventStep } = require('../utils/eventStep');
const { isGone } = require('../utils/discordErrors');

module.exports = {
  name: 'voiceStateUpdate',
  async execute(oldState, newState) {
    // Mute / deafen / camera toggles are not channel changes — skip them (saves DB hits and
    // stops a user sitting in the "join to create" channel from spawning duplicate rooms).
    if (oldState.channelId === newState.channelId) return;
    if (process.env.WHISPER_BIN) void eventStep('Voice transcript state', () => require('../modules/minutes').moved(oldState, newState));
    await eventStep('Track voice time', () => trackVoiceState(oldState, newState));
    // the focus timer's mute goes when its member moves or comes back to voice (bot/modules/voiceSessions.js)
    await require('../modules/voiceSessions').onVoiceState(oldState, newState).catch((err) => logger.warn(`Focus unmute: ${err.message}`));
    const guild = newState.guild || oldState.guild;
    const who = newState.member || oldState.member;
    // achievements: «Алло, слышно?» — the first time in voice
    if (newState.channelId && !oldState.channelId && who && !who.user?.bot) {
      const ch = newState.channel;
      void eventStep('Voice join achievement', () => require('../modules/achievements').touch(guild.id, newState.id, { voiceJoin: true, channel: ch && ch.id !== guild.afkChannelId && ch.send ? ch : null }));
    }
    if (who) await require('../modules/voiceRoles').syncMember(who, newState.channelId).catch((err) => logger.warn(`Voice roles: ${err.message}`));

    // Music cleanup: the bot itself was moved/kicked out of its channel, or the last
    // listener left it. Without this the old queue lingers and blocks /music play
    // (for example after a temp room is deleted and a new one with the same name is made).
    await eventStep('Voice music cleanup', () => {
      const musicQueue = getQueue(guild.id);
      if (!musicQueue) return;
      const botId = guild.client.user?.id;
      const botLeft = newState.id === botId && newState.channelId !== musicQueue.voiceChannel.id;
      let aloneNow = false;
      if (oldState.channelId === musicQueue.voiceChannel.id && newState.id !== botId) {
        const ch = guild.channels.cache.get(musicQueue.voiceChannel.id);
        aloneNow = !ch || ![...ch.members.values()].some((m) => !m.user.bot);
      }
      if (botLeft || aloneNow) destroyQueue(guild.id, 'Все ушли из голосового канала, музыка остановлена.');
    });

    // Clean up an emptied temp channel regardless of whether temp-voice is still
    // configured right now — otherwise disabling the feature leaves old channels stuck.
    if (oldState.channelId) await eventStep('Temporary room cleanup', async () => {
      // The ids of the temporary rooms are kept in memory, so leaving an ordinary voice channel costs no database query.
      const tempChannel = (await isTempRoom(oldState.channelId)) ? await TempVoiceChannel.findOne({ where: { channelId: oldState.channelId } }) : null;
      if (tempChannel) {
        const channel = await guild.channels.fetch(oldState.channelId).catch((err) => {
          if (isGone(err)) return null;
          throw err;
        });
        if (channel && channel.members.size === 0) {
          // the record goes only when the room is really gone; if Discord refused, it stays and the sweep at start retries
          const deleted = await channel.delete().then(() => true).catch(isGone);
          if (!deleted) { logger.warn(`Temp room ${channel.id} could not be deleted; kept for the next sweep`); return; }
          await tempChannel.destroy();
          forgetTempRoom(oldState.channelId);
          await require('../modules/voiceRoom').logRoom(guild.id, channel, 'empty', { details: 'пустая комната удалена' });
        } else if (channel && oldState.id === tempChannel.ownerId) {
          // the owner left, the others stay: the room goes on with a new owner
          const s0 = await getOrCreateSettings(guild.id);
          await require('../modules/tempRooms').ownerLeft(guild, tempChannel, channel, s0).catch((err) => logger.warn(`room hand-over: ${err.message}`));
        } else if (!channel) {
          // Channel was already removed some other way (manually deleted) — drop the stale record.
          await tempChannel.destroy();
          forgetTempRoom(oldState.channelId);
        }
      }
    });

    const settings = await getOrCreateSettings(guild.id);
    const { triggerFor, hasTriggers } = require('../utils/voiceTriggers');
    if (!settings?.tempVoiceEnabled || !hasTriggers(settings)) return;

    // User joined a "join to create" channel -> his room (an existing one, or a new one with his saved settings)
    const trigger = triggerFor(settings, newState.channelId);
    if (trigger && newState.member && !newState.member.user?.bot) {
      await require('../modules/tempRooms').createRoomFor(newState, settings, trigger).catch((err) => logger.error('Failed to create temp voice channel:', err));
    }
  }
};
