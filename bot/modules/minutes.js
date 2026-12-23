// Private one-minute voice notes. Session and consent exist only in this process.
const { execFile } = require('node:child_process');
const execute = require('node:util').promisify(execFile);
const fs = require('node:fs/promises');
const path = require('node:path');
const voice = require('@discordjs/voice');
const sessions = new Map();
const humans = (ch) => [...ch.members.values()].filter((m) => !m.user.bot).map((m) => m.id);
function ready(session) {
  const members = humans(session.channel);
  return members.length > 0 && members.length <= 8 && members.every((id) => session.consent.has(id));
}
function stop(session) {
  clearTimeout(session.timer);
  for (const stream of session.streams) stream.destroy();
  session.streams.clear();
  if (session.connection?.state.status !== voice.VoiceConnectionStatus.Destroyed) session.connection?.destroy();
  session.connection = null;
}
function discard(session) {
  if (sessions.get(session.channel.guild.id) === session) sessions.delete(session.channel.guild.id);
  session.abort.abort();
  stop(session);
  session.packets.length = 0;
}
function moved(oldState, newState) {
  const s = sessions.get(newState.guild.id);
  if (!s || newState.member?.user?.bot || oldState.channelId === newState.channelId) return;
  if ([oldState.channelId, newState.channelId].includes(s.channel.id)) discard(s);
}
function start(session) {
  const ch = session.channel;
  if (!ready(session) || voice.getVoiceConnection(ch.guild.id)) return false;
  session.connection = voice.joinVoiceChannel({ channelId: ch.id, guildId: ch.guild.id, adapterCreator: ch.guild.voiceAdapterCreator, selfDeaf: false, selfMute: true });
  session.connection.on('error', () => discard(session));
  for (const id of humans(ch)) {
    const stream = session.connection.receiver.subscribe(id);
    session.streams.add(stream);
    stream.on('error', () => discard(session));
    stream.on('data', (data) => {
      if (!session.connection || !ready(session) || session.packets.length >= 4000) return;
      session.packets.push({ id, data });
    });
  }
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    stop(session);
    session.timer = setTimeout(() => discard(session), 120000);
    session.timer.unref();
  }, 60000);
  session.timer.unref();
  return true;
}
async function transcribe(s) {
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'dark-notes-'));
  try {
    const file = path.join(dir,'speech.wav');
    const raw = path.join(dir,'voice.pcm');
    const opts = { signal: s.abort.signal, timeout: 90000, maxBuffer: 1024 * 1024 };
    await fs.writeFile(raw, Buffer.concat(s.packets.map(({data,id}) => {
      if (!s.decoders.has(id)) s.decoders.set(id, new (require('@discordjs/opus').OpusEncoder)(48000, 2));
      return s.decoders.get(id).decode(data);
    })));
    await execute(require('ffmpeg-static'), ['-v','error','-f','s16le','-ar','48000','-ac','2','-i',raw,'-ar','16000','-ac','1',file], opts);
    await execute(process.env.WHISPER_BIN, ['-m',process.env.WHISPER_MODEL,'-l','auto','-f',file,'-otxt'], opts);
    return await fs.readFile(file + '.txt', 'utf8');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
async function command(i) {
  const ch = i.member.voice?.channel;
  const reply = (content) => i.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });
  if (!ch || !process.env.WHISPER_BIN || !process.env.WHISPER_MODEL) return reply('Локальные записи недоступны.');
  const action = i.options.getString('action');
  let s = sessions.get(i.guild.id);
  if (s && s.channel.id !== ch.id) return reply('Занято.');
  if (action === 'withdraw') {
    if (s) discard(s);
    return reply('Согласие отозвано.');
  }
  if (action === 'consent') {
    if (!s) {
      s = { channel: ch, consent: new Set(), packets: [], streams: new Set(), decoders: new Map(), abort: new AbortController() };
      sessions.set(i.guild.id, s);
      s.timer = setTimeout(() => discard(s), 120000);
      s.timer.unref();
    }
    s.consent.add(i.user.id);
    return reply('Согласие принято. Ведущий может получить расшифровку.');
  }
  if (!s || !ready(s) || !ch.permissionsFor(i.member).has('ManageChannels')) return reply('Нужны права ведущего и согласие всех участников.');
  if (action === 'start') {
    if (!s.started) {
      try { require('@discordjs/opus'); await fs.access(process.env.WHISPER_BIN); await fs.access(process.env.WHISPER_MODEL); } catch { return reply('Локальные записи недоступны.'); }
      if (s.abort.signal.aborted) return reply('Согласие отозвано.');
    }
    if (s.started || !start(s)) return reply('Занято.');
    s.started = true;
    return reply('Идёт запись до 60 секунд.');
  }
  if (!s.packets.length || s.processing) return reply('Нет записи.');
  s.processing = true;
  stop(s);
  try {
    await i.deferReply({ ephemeral: true });
    const text = await transcribe(s);
    if (!s.abort.signal.aborted && ready(s) && ch.permissionsFor(i.member).has('ManageChannels')) {
      await i.editReply({ content: text.trim().slice(0, 1900) || '—', allowedMentions: { parse: [] } });
    }
  } finally { discard(s); }
}
module.exports = { ready, command, moved };
