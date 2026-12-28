// Tests for the music control panel (buttons) without a real Discord or voice connection.
process.env.VOICE_IDLE_MINUTES = '0.005'; // 0.3 s, to test the auto-leave
process.env.YTDLP_PATH = require('path').join(__dirname, 'fake-ytdlp.sh'); // no network, no real yt-dlp
try { require('fs').chmodSync(process.env.YTDLP_PATH, 0o755); } catch {} // git on Windows does not keep the executable bit
process.env.FAKE_YTDLP_LOG = '/tmp/fake-ytdlp-audio.log';
const assert = require('assert');
const { Readable } = require('stream');
// play-dl exports read-only getters, so swap the whole module in the require cache with a copy
// whose stream() returns fake audio (no network, no yt-dlp).
const realPlaydl = require('play-dl');
require.cache[require.resolve('play-dl')].exports = {
  ...realPlaydl,
  stream: async () => ({ stream: new Readable({ read() {} }), type: 'arbitrary' }) // never-ending input: the track keeps "playing"
};
const player = require('../bot/modules/music/player');
const { renderPanel } = require('../bot/modules/music/panelView');
const { isMusicButton, handleMusicButton } = require('../bot/modules/music/panel');

const results = [];
async function run(label, fn) {
  try { await fn(); results.push({ label, ok: true }); } catch (e) { results.push({ label, ok: false, error: e.message, stack: e.stack }); }
}

// A tiny stand-in for a Discord message that records edits.
function fakeMessage(id) {
  return { id, edits: [], deleted: false, edit: async function (p) { this.edits.push(p); return this; }, delete: async function () { this.deleted = true; return this; } };
}
function fakeTextChannel() {
  const sent = [];
  return { sent, send: async (p) => { const m = fakeMessage(`m${sent.length + 1}`); m.payload = p; sent.push(m); return m; } };
}
function track(n, source = 'other') { // 'other' plays through the stubbed play-dl; youtube/soundcloud go through yt-dlp
  return { title: `Track ${n}`, url: `https://example.com/${n}`, duration: '3:00', requestedBy: 'u1', source };
}
function btn(customId, { guildId = 'g1', channelId = 'vc1', messageId = null } = {}) {
  const calls = [];
  return {
    calls,
    customId,
    guildId,
    member: { voice: { channelId } },
    message: messageId ? { id: messageId } : undefined,
    isButton: () => true,
    update: async (p) => { calls.push(['update', p]); },
    deferUpdate: async () => { calls.push(['deferUpdate']); },
    editReply: async (p) => { calls.push(['editReply', p]); },
    reply: async (p) => { calls.push(['reply', p]); },
    followUp: async (p) => { calls.push(['followUp', p]); }
  };
}
// the V2 card: its rows of buttons, a button by action, all of its text
const pv = require('../bot/modules/music/panelView');
const rowsOf = (p) => (p.components?.[0]?.components || []).filter((c) => c.type === 1);
const buttonOf = (p, action) => rowsOf(p).flatMap((r) => r.components).find((c) => c.custom_id === `music:${action}`);
const textOf = (p) => pv.textOf(p);
const isV2 = (p) => (p.flags & 32768) === 32768 && p.allowedMentions && p.allowedMentions.parse.length === 0;
const vc = { id: 'vc1', name: 'Music', guild: { voiceAdapterCreator: () => {} } };

async function main() {
  await run('panel: Components V2, exactly two rows of five buttons', () => {
    const p = renderPanel({ playing: track(1), tracks: [track(2), track(3)], volume: 0.5, paused: false });
    assert.ok(isV2(p), 'flags 32768 and no pings');
    assert.strictEqual(p.components.length, 1); assert.strictEqual(p.components[0].type, 17, 'a container');
    const rows = rowsOf(p);
    assert.strictEqual(rows.length, 2);
    rows.forEach((row) => assert.strictEqual(row.components.length, 5));
    const ids = rows.flatMap((r) => r.components).map((c) => c.custom_id);
    assert.deepStrictEqual(ids, ['music:prev', 'music:toggle', 'music:skip', 'music:stop', 'music:queue', 'music:voldown', 'music:volup', 'music:shuffle', 'music:loop', 'music:save']);
    assert.strictEqual(buttonOf(p, 'toggle').style, 1); assert.strictEqual(buttonOf(p, 'stop').style, 4);
    assert.ok(textOf(p).includes('Далее · 2') && textOf(p).includes('▶ Сейчас играет'), textOf(p));
  });
  await run('panel: paused state offers "play"', () => {
    const p = renderPanel({ playing: track(1), tracks: [], volume: 0.5, paused: true });
    assert.strictEqual(buttonOf(p, 'toggle').emoji.name, '▶️');
    assert.ok(textOf(p).includes('На паузе'));
  });
  await run('panel: finished queue has no buttons', () => {
    const p = renderPanel({ playing: null, tracks: [], volume: 0.5, paused: false });
    assert.strictEqual(rowsOf(p).length, 0); assert.ok(isV2(p));
  });
  await run('panel: very long titles and queues stay within the V2 text limit; markdown in a title cannot break it', () => {
    const long = 'я'.repeat(300);
    const p = renderPanel({ playing: { ...track(1), title: long + ' *[x](javascript:1)*' }, tracks: Array.from({ length: 50 }, () => ({ ...track(2), title: long })), volume: 1.5, paused: false });
    assert.ok(textOf(p).length < 4000, `too long: ${textOf(p).length}`);
    assert.ok(!/\]\(javascript/.test(textOf(p)), 'no link from a title');
    const cover = renderPanel({ playing: { ...track(1), thumbnail: 'https://i.example/c.jpg' }, tracks: [], volume: 0.5 });
    assert.strictEqual(cover.components[0].components[0].type, 9, 'a section with the cover');
    assert.strictEqual(cover.components[0].components[0].accessory.type, 11);
  });

  await run('button: only music buttons are routed', () => {
    assert.ok(isMusicButton(btn('music:skip')));
    assert.ok(!isMusicButton(btn('other:skip')));
  });

  await run('button: no active queue -> dead buttons are cleared', async () => {
    const i = btn('music:toggle', { guildId: 'nope' });
    await handleMusicButton(i);
    assert.deepStrictEqual(i.calls[0][1], { components: [] });
  });

  // ---- a real queue with the panel flow ----
  const text = fakeTextChannel();
  const q = player.getOrCreateQueue('g1', vc, text);

  await run('a single track: the «started playing» line and the card under it, two messages', async () => {
    q.enqueue(track(1));
    q.enqueue(track(2));
    await q.playNext();
    assert.strictEqual(text.sent.length, 2);
    assert.ok(/^Начало воспроизведения \(Track 1/.test(text.sent[0].payload.content), JSON.stringify(text.sent[0].payload));
    assert.deepStrictEqual(text.sent[0].payload.allowedMentions, { parse: [] });
    assert.strictEqual(rowsOf(text.sent[1].payload).length, 2);
    assert.strictEqual(q.panelMessage.id, 'm2');
  });

  await run('the first track of a /play: the line is the command\'s reply, the card goes to the channel; a playlist: the reply is the card', async () => {
    const t2 = fakeTextChannel();
    const q2 = player.getOrCreateQueue('g2', vc, t2);
    const reply = fakeMessage('reply1');
    const interaction = { editReply: async (p) => { reply.payload = p; return reply; }, followUp: async () => null };
    q2.enqueue(track(9));
    await q2.playNext(interaction);
    assert.ok(/Начало воспроизведения/.test(reply.payload.content), 'the reply closes the command');
    assert.strictEqual(q2.panelMessage.id, 'm1'); assert.strictEqual(rowsOf(t2.sent[0].payload).length, 2);
    player.destroyQueue('g2');
    const t3 = fakeTextChannel();
    const q3 = player.getOrCreateQueue('g2b', vc, t3);
    q3.playlist = { id: 1, name: 'Мой', tracks: [track(9)], total: 1 };
    q3.enqueue(track(9));
    await q3.playNext(interaction);
    assert.strictEqual(q3.panelMessage.id, 'reply1'); assert.ok(isV2(reply.payload) && t3.sent.length === 0);
    player.destroyQueue('g2b');
  });

  await run('button: user outside the bot voice channel is refused', async () => {
    const i = btn('music:toggle', { channelId: 'other', messageId: 'm1' });
    await handleMusicButton(i);
    assert.strictEqual(i.calls[0][0], 'reply');
    assert.ok(i.calls[0][1].flags);
  });

  await run('button: stale panel message is cleaned, not obeyed', async () => {
    const i = btn('music:toggle', { messageId: 'old-message' });
    await handleMusicButton(i);
    assert.deepStrictEqual(i.calls[0][1], { components: [] });
    assert.strictEqual(q.paused, false);
  });

  await run('button: toggle pauses, then resumes, and redraws the panel', async () => {
    const i1 = btn('music:toggle', { messageId: q.panelMessage.id });
    await handleMusicButton(i1);
    assert.strictEqual(q.paused, true);
    assert.strictEqual(buttonOf(i1.calls[0][1], 'toggle').emoji.name, '▶️');
    const i2 = btn('music:toggle', { messageId: q.panelMessage.id });
    await handleMusicButton(i2);
    assert.strictEqual(q.paused, false);
    assert.strictEqual(buttonOf(i2.calls[0][1], 'toggle').emoji.name, '⏸️');
  });


  await run('button: skip of a single track deletes its card; the next one gets its line and its card', async () => {
    const oldPanel = q.panelMessage;
    const i = btn('music:skip', { messageId: oldPanel.id });
    await handleMusicButton(i);
    assert.strictEqual(i.calls[0][0], 'deferUpdate');
    await new Promise((r) => setTimeout(r, 250)); // Idle event -> playNext
    assert.ok(q.playing && q.playing.title === 'Track 2', 'next track should be playing');
    assert.strictEqual(text.sent.length, 4, 'line + card for the next track: ' + text.sent.length);
    assert.ok(oldPanel.deleted, 'the old card is deleted');
    assert.ok(!text.sent[0].deleted, 'the «started playing» line stays');
  });

  await run('button: previous brings back the track that played before', async () => {
    // after the skip above: Track 2 is playing and Track 1 is in the history
    assert.ok(q.history.length >= 1);
    const panel = q.panelMessage;
    const i = btn('music:prev', { messageId: panel.id });
    await handleMusicButton(i);
    await new Promise((r) => setTimeout(r, 300));
    assert.strictEqual(q.playing.title, 'Track 1', 'previous track plays again');
    assert.strictEqual(q.tracks[0] && q.tracks[0].title, 'Track 2', 'the track we left is queued right after it');
  });

  await run('button: previous with no history answers with a hint', async () => {
    const saved = q.history;
    q.history = [];
    const i = btn('music:prev', { messageId: q.panelMessage.id });
    await handleMusicButton(i);
    assert.strictEqual(i.calls[0][0], 'reply');
    q.history = saved;
  });

  await run('button: volume steps by 10% and is clamped to 0..150%', async () => {
    q.volume = 0.5;
    await handleMusicButton(btn('music:volup', { messageId: q.panelMessage.id }));
    assert.strictEqual(q.volume, 0.6);
    q.volume = 1.45;
    await handleMusicButton(btn('music:volup', { messageId: q.panelMessage.id }));
    assert.strictEqual(q.volume, 1.5);
    q.volume = 0.05;
    await handleMusicButton(btn('music:voldown', { messageId: q.panelMessage.id }));
    assert.strictEqual(q.volume, 0);
    q.volume = 0.5;
  });

  await run('button: stop ends the session: a single track\'s card is deleted, the person gets a note', async () => {
    const panel = q.panelMessage;
    const i = btn('music:stop', { messageId: panel.id });
    await handleMusicButton(i);
    assert.strictEqual(player.getQueue('g1'), null);
    assert.ok(panel.deleted, 'card deleted');
    assert.ok(i.calls.some((c) => c[0] === 'followUp' && JSON.stringify(c[1]).includes('остановлено')), JSON.stringify(i.calls));
  });

  await run('idle: queue that ran out leaves voice after the timeout and cleans up', async () => {
    const t = fakeTextChannel();
    const q3 = player.getOrCreateQueue('g3', vc, t);
    q3.enqueue(track(1));
    await q3.playNext();
    q3.tracks = [];
    q3.player.stop(true); // track "ends"
    await new Promise((r) => setTimeout(r, 900));
    assert.strictEqual(player.getQueue('g3'), null);
  });

  await run('idle: a pause with people in the channel does not make the bot leave; nobody there — it leaves and says so', async () => {
    const people = new Map([['p1', { user: { bot: false } }], ['bot', { user: { bot: true } }]]);
    const room = { id: 'vc5', name: 'Music', members: people, guild: { voiceAdapterCreator: () => {}, channels: { cache: new Map() } } };
    const t = fakeTextChannel();
    const q5 = player.getOrCreateQueue('g5', room, t);
    q5.enqueue(track(1));
    await q5.playNext();
    q5.pause();
    await new Promise((r) => setTimeout(r, 900)); // several idle periods
    assert.ok(player.getQueue('g5'), 'still there while people listen to a pause');
    assert.ok(!t.sent.some((m) => /выхожу/.test(String(m.payload))), 'no goodbye');
    people.delete('p1');
    await new Promise((r) => setTimeout(r, 600));
    assert.strictEqual(player.getQueue('g5'), null);
    assert.ok(t.sent.some((m) => /никого нет/.test(String(m.payload))), t.sent.map((m) => String(m.payload)).join(' | '));
  });

  await run('idle: a finished queue with people present leaves with an honest note (no music), not «nobody listens»', async () => {
    const room = { id: 'vc6', name: 'Music', members: new Map([['p1', { user: { bot: false } }]]), guild: { voiceAdapterCreator: () => {}, channels: { cache: new Map() } } };
    const t = fakeTextChannel();
    const q6 = player.getOrCreateQueue('g6', room, t);
    q6.enqueue(track(1));
    await q6.playNext();
    q6.tracks = [];
    q6.player.stop(true);
    await new Promise((r) => setTimeout(r, 900));
    assert.strictEqual(player.getQueue('g6'), null);
    assert.ok(t.sent.some((m) => /Музыка не играла/.test(String(m.payload))), t.sent.map((m) => String(m.payload)).join(' | '));
  });

  await run('race: two starts at once (the player\'s «error» and «idle» for one track) never leave the idle timer on a playing track', async () => {
    const room = { id: 'vc7', name: 'Music', members: new Map([['p1', { user: { bot: false } }]]), guild: { voiceAdapterCreator: () => {}, channels: { cache: new Map() } } };
    const t = fakeTextChannel();
    const q7 = player.getOrCreateQueue('g7', room, t);
    q7.enqueue(track(1));
    await Promise.all([q7.playNext(), q7.playNext()]);
    assert.ok(q7.playing && q7.playing.title === 'Track 1', 'plays');
    assert.strictEqual(q7.idleTimer, null, 'no idle timer while the track plays');
    await new Promise((r) => setTimeout(r, 900));
    assert.ok(player.getQueue('g7'), 'still in voice');
    assert.ok(!t.sent.some((m) => /выхожу/.test(String(m.payload))), 'no goodbye');
    player.destroyQueue('g7');
  });

  await run('idle timer: if it fires while music really plays, the bot stays', async () => {
    const room = { id: 'vc8', name: 'Music', members: new Map([['p1', { user: { bot: false } }]]), guild: { voiceAdapterCreator: () => {}, channels: { cache: new Map() } } };
    const t = fakeTextChannel();
    const q8 = player.getOrCreateQueue('g8', room, t);
    q8.enqueue(track(1));
    await q8.playNext();
    const real = q8.player.state;
    Object.defineProperty(q8.player, 'state', { configurable: true, get: () => ({ ...real, status: 'playing' }), set: () => {} }); // as Discord reports it with a live connection
    q8._startIdleTimer();
    await new Promise((r) => setTimeout(r, 900));
    assert.ok(player.getQueue('g8'), 'did not leave');
    delete q8.player.state;
    player.destroyQueue('g8');
  });

  await run('yt-dlp arguments: SoundCloud asks for the plain mp3 first, YouTube for the best audio', async () => {
    const sc = player.ytDlpAudioArgs('https://soundcloud.com/a/b');
    assert.strictEqual(sc[sc.indexOf('-f') + 1].split('/')[0], 'http_mp3_1_0');
    assert.ok(sc.includes('https://soundcloud.com/a/b') && sc.includes('--no-playlist'));
    assert.strictEqual(player.ytDlpAudioArgs('https://www.youtube.com/watch?v=x')[1], 'bestaudio');
  });

  await run('stopping an old queue cannot arm an idle timer or disconnect a new queue', async () => {
    const { AudioPlayerStatus } = require('@discordjs/voice');
    const guildId = 'g-replaced';
    const old = player.getOrCreateQueue(guildId, vc, fakeTextChannel());
    old.player.stop = () => old.player.emit(AudioPlayerStatus.Idle);
    old.stopAndDestroy();
    const current = player.getOrCreateQueue(guildId, vc, fakeTextChannel());
    try {
      assert.notStrictEqual(current, old);
      await old.playNext();
      assert.strictEqual(old.idleTimer, null);
      assert.strictEqual(player.getQueue(guildId), current);
    } finally { player.destroyQueue(guildId); }
  });

  await run('a SoundCloud track is played through yt-dlp (not through play-dl, which needs an expiring key)', async () => {
    require('fs').rmSync('/tmp/fake-ytdlp-audio.log', { force: true });
    const t = fakeTextChannel();
    const q = player.getOrCreateQueue('g-sc', vc, t);
    q.enqueue({ title: 'SC track', url: 'https://soundcloud.com/a/track', duration: '3:00', requestedBy: 'u1', source: 'soundcloud' });
    await q.playNext();
    assert.ok(q.currentProcess, 'yt-dlp process was started');
    assert.ok(q.playing && q.playing.title === 'SC track', 'track is playing');
    assert.ok(!t.sent.some((m) => JSON.stringify(m.payload).includes('Не удалось')), 'no failure message');
    await new Promise((r) => setTimeout(r, 300));
    const log = require('fs').readFileSync('/tmp/fake-ytdlp-audio.log', 'utf8');
    assert.ok(log.includes('https://soundcloud.com/a/track') && log.includes('http_mp3_1_0'), log);
    q.stopAndDestroy();
  });

  // ---- repeat modes, shuffle, progress, tracks found by name ----
  const endTrack = (q) => new Promise((r) => { q.player.once('stateChange', () => setTimeout(r, 30)); q.player.stop(true); });
  await run('repeat track: a track that ends naturally plays again; a skipped one does not', async () => {
    const q = player.getOrCreateQueue('g-loop1', vc, fakeTextChannel());
    [1, 2].forEach((n) => q.enqueue(track(n)));
    await q.playNext();
    assert.strictEqual(q.setLoop('track'), true);
    await endTrack(q); await new Promise((r) => setTimeout(r, 80));
    assert.strictEqual(q.playing.title, 'Track 1', 'repeated');
    q.skip(); await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(q.playing.title, 'Track 2', 'skip moves on even in "repeat track"');
    q.stopAndDestroy();
  });
  await run('repeat queue: finished tracks go to the end, the queue never runs out', async () => {
    const q = player.getOrCreateQueue('g-loop2', vc, fakeTextChannel());
    [1, 2].forEach((n) => q.enqueue(track(n)));
    await q.playNext(); q.setLoop('queue');
    const seen = [q.playing.title];
    for (let i = 0; i < 4; i++) { q.skip(); await new Promise((r) => setTimeout(r, 120)); seen.push(q.playing?.title); }
    assert.deepStrictEqual(seen, ['Track 1', 'Track 2', 'Track 1', 'Track 2', 'Track 1']);
    q.stopAndDestroy();
  });
  await run('repeat playlist: only while a playlist plays; when it ends it starts over; off: the queue ends', async () => {
    const q = player.getOrCreateQueue('g-loop3', vc, fakeTextChannel());
    assert.strictEqual(q.setLoop('playlist'), false, 'no playlist yet');
    assert.deepStrictEqual([q.cycleLoop(), q.cycleLoop(), q.cycleLoop()], ['track', 'queue', 'off'], 'no playlist step without a playlist');
    q.playlist = { id: 1, name: 'Мой', tracks: [track(7), track(8)], shuffle: false };
    q.enqueue(track(7)); q.enqueue(track(8));
    await q.playNext(); assert.strictEqual(q.setLoop('playlist'), true);
    q.skip(); await new Promise((r) => setTimeout(r, 120));
    q.skip(); await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(q.playing?.title, 'Track 7', 'started over: ' + q.playing?.title);
    q.setLoop('off'); q.tracks = [];
    q.skip(); await new Promise((r) => setTimeout(r, 120));
    assert.strictEqual(q.playing, null, 'without repeat the queue ends');
    q.stopAndDestroy();
  });
  await run('shuffle keeps every track; the panel shows progress, the repeat mode and the playlist', async () => {
    const q = player.getOrCreateQueue('g-shuf', vc, fakeTextChannel());
    for (let n = 1; n <= 8; n++) q.enqueue(track(n));
    await q.playNext();
    q.shuffle();
    assert.deepStrictEqual(q.tracks.map((t) => t.title).sort(), [2, 3, 4, 5, 6, 7, 8].map((n) => `Track ${n}`).sort());
    q.setLoop('queue'); q.playlist = { name: 'Вечер', tracks: [] };
    const e = textOf(q.renderPanel());
    assert.ok(/`0:\d\d` ▬*●▬* `3:00`/.test(e), e);
    assert.ok(e.includes('🔁 вся очередь') && e.includes('Плейлист «Вечер»'), e);
    q.stopAndDestroy();
  });
  await run('a track known by name is found on YouTube right before it plays; the closest length wins', async () => {
    const q = player.getOrCreateQueue('g-lazy', vc, fakeTextChannel());
    q.enqueue(player.lazyTrack({ title: 'Song', artist: 'Artist', durationSec: 180, thumbnail: 'https://i.scdn.co/x.jpg' }, 'u1'));
    await q.playNext();
    assert.ok(q.playing && q.playing.url === 'https://www.youtube.com/watch?v=right', JSON.stringify(q.playing));
    assert.strictEqual(q.playing.title, 'Song — Artist', 'the name from Spotify stays');
    assert.strictEqual(q.playing.thumbnail, 'https://i.scdn.co/x.jpg', 'the cover from Spotify stays');
    q.stopAndDestroy();
  });
  await run('buttons: shuffle and repeat work from the panel', async () => {
    const t = fakeTextChannel();
    const q = player.getOrCreateQueue('g1', vc, t);
    for (let n = 1; n <= 4; n++) q.enqueue(track(n));
    await q.playNext();
    const b1 = btn('music:loop', { messageId: q.panelMessage?.id });
    await handleMusicButton(b1);
    assert.strictEqual(q.loop, 'track');
    const b2 = btn('music:shuffle', { messageId: q.panelMessage?.id });
    await handleMusicButton(b2);
    assert.strictEqual(q.tracks.length, 3);
    q.stopAndDestroy();
  });

  // ---- the life of the messages (master TZ 7.3): a playlist edits one card; a single track deletes its card ----
  await run('playlist: three tracks in a row edit the same card, nothing new is posted; the end closes it', async () => {
    const t = fakeTextChannel();
    const q = player.getOrCreateQueue('g-pl', vc, t);
    q.playlist = { id: 3, name: 'Вечер', tracks: [1, 2, 3].map(track), total: 3 };
    [1, 2, 3].forEach((n) => q.enqueue({ ...track(n), plPos: n }));
    await q.playNext();
    const card = q.panelMessage;
    assert.strictEqual(t.sent.length, 1, 'one card');
    assert.ok(textOf(t.sent[0].payload).includes('Плейлист «Вечер» — трек 1 из 3'), textOf(t.sent[0].payload));
    const before = card.edits.length;
    q.skip(); await new Promise((r) => setTimeout(r, 150));
    q.skip(); await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(q.playing.title, 'Track 3');
    assert.strictEqual(t.sent.length, 1, 'no new messages: ' + t.sent.length);
    assert.ok(card.edits.length >= before + 2 && !card.deleted, 'edited in place');
    assert.ok(textOf(card.edits.at(-1)).includes('трек 3 из 3'), textOf(card.edits.at(-1)));
    q.skip(); await new Promise((r) => setTimeout(r, 150));
    assert.ok(textOf(card.edits.at(-1)).includes('доигран') && rowsOf(card.edits.at(-1)).length === 0, 'closed: ' + textOf(card.edits.at(-1)));
    q.stopAndDestroy();
  });
  await run('playlist: a card someone deleted (10008) is posted again; other errors keep it', async () => {
    const t = fakeTextChannel();
    const q = player.getOrCreateQueue('g-pl2', vc, t);
    q.playlist = { id: 4, name: 'X', tracks: [1, 2].map(track), total: 2 };
    [1, 2].forEach((n) => q.enqueue(track(n)));
    await q.playNext();
    q.panelMessage.edit = async () => { throw Object.assign(new Error('Unknown Message'), { code: 10008 }); };
    q.skip(); await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(t.sent.length, 2, 'a new card'); assert.strictEqual(q.panelMessage.id, 'm2');
    q.stopAndDestroy();
  });
  await run('single tracks: each one gets its line and card; at its end the card is deleted, the lines stay', async () => {
    const t = fakeTextChannel();
    const q = player.getOrCreateQueue('g-one', vc, t);
    [1, 2].forEach((n) => q.enqueue(track(n)));
    await q.playNext();
    const card1 = q.panelMessage;
    await endTrack(q); await new Promise((r) => setTimeout(r, 120));
    assert.ok(card1.deleted, 'card 1 deleted');
    assert.deepStrictEqual(t.sent.map((m) => (m.payload.content ? 'line' : 'card')), ['line', 'card', 'line', 'card']);
    const card2 = q.panelMessage;
    await endTrack(q); await new Promise((r) => setTimeout(r, 120));
    assert.ok(card2.deleted && !t.sent[0].deleted && !t.sent[2].deleted, 'cards deleted, lines kept');
    q.stopAndDestroy();
  });
  await run('no right to delete (or the card is gone): nothing breaks, the card is closed instead', async () => {
    const t = fakeTextChannel();
    const q = player.getOrCreateQueue('g-nodel', vc, t);
    [1, 2].forEach((n) => q.enqueue(track(n)));
    await q.playNext();
    const card = q.panelMessage;
    card.delete = async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); };
    q.skip(); await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(q.playing.title, 'Track 2');
    assert.ok(textOf(card.edits.at(-1)).includes('доигран'), 'closed instead of deleted');
    q.stopAndDestroy();
  });
  await run('queue (📜): a V2 list with menus; jump plays the chosen track, delete takes it out', async () => {
    const t = fakeTextChannel();
    const q = player.getOrCreateQueue('g1', vc, t);
    for (let n = 1; n <= 5; n++) q.enqueue(track(n));
    await q.playNext();
    const i = btn('music:queue', { messageId: q.panelMessage.id });
    await handleMusicButton(i);
    const view = i.calls[0][1];
    assert.ok((view.flags & 64) && (view.flags & 32768), 'ephemeral V2');
    const menus = rowsOf(view).map((r) => r.components[0]);
    assert.deepStrictEqual(menus.map((m) => m.custom_id), ['music:qjump', 'music:qdel']);
    const pick = (id, value) => Object.assign(btn(id, { messageId: 'ephemeral' }), { isButton: () => false, isStringSelectMenu: () => true, values: [value] });
    assert.ok(isMusicButton(pick('music:qdel', 'x')));
    const del = pick('music:qdel', menus[1].options[1].value); // Track 3
    await handleMusicButton(del);
    assert.deepStrictEqual(q.tracks.map((x) => x.title), ['Track 2', 'Track 4', 'Track 5']);
    const stale = pick('music:qdel', '0|https://example.com/999'); // a queue that changed: nothing is removed
    await handleMusicButton(stale);
    assert.strictEqual(q.tracks.length, 3);
    const jump = pick('music:qjump', `2|${pv.keyOf(q.tracks[2])}`); // Track 5
    await handleMusicButton(jump);
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(q.playing.title, 'Track 5');
    q.stopAndDestroy();
  });
  await run('an old V2 card in the chat: its buttons answer with a closed card, never an empty message', async () => {
    const i = btn('music:toggle', { guildId: 'none' });
    i.message = { id: 'x', flags: { has: (f) => f === 32768 } };
    await handleMusicButton(i);
    assert.ok(isV2(i.calls[0][1]) && rowsOf(i.calls[0][1]).length === 0 && textOf(i.calls[0][1]).length > 0);
  });

  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log(`${r.ok ? '✅' : '❌'} ${r.label}${r.ok ? '' : ' -> ' + r.error}`));
  failed.forEach((r) => console.log('\n' + r.stack));
  console.log(`\nИтого: ${results.length - failed.length}/${results.length} прошли успешно`);
  process.exit(failed.length ? 1 : 0);
}
main();
