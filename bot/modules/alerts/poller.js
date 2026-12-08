const axios = require('axios');
const cron = require('node-cron');
const { Alert } = require('../../../db');
const { getOrCreateSettings } = require('../leveling');
const logger = require('../../utils/logger');

let twitchToken = null;
let twitchTokenExpiresAt = 0;

async function getTwitchToken() {
  if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET) return null;
  if (twitchToken && Date.now() < twitchTokenExpiresAt) return twitchToken;

  const { data } = await axios.post('https://id.twitch.tv/oauth2/token', null, {
    params: {
      client_id: process.env.TWITCH_CLIENT_ID,
      client_secret: process.env.TWITCH_CLIENT_SECRET,
      grant_type: 'client_credentials'
    },
    timeout: 15000 // a hung request would otherwise keep `polling` set and stop every alert until a restart
  });
  twitchToken = data.access_token;
  twitchTokenExpiresAt = Date.now() + (data.expires_in - 60) * 1000;
  return twitchToken;
}

/** The channel to post into, only if it belongs to the alert's own server. */
async function alertChannel(client, alert) {
  const channel = await client.channels.fetch(alert.channelId).catch(() => null);
  return channel && channel.guildId === alert.guildId ? channel : null;
}

// One request per YouTube channel per round, however many servers follow it. The public feed of the channel is asked
// first: it costs no API quota (the free 10 000 units a day were enough for only ~34 subscriptions at a 5-minute
// interval). The API (1 unit) is the fallback when the feed does not answer.
let ytRound = new Map();
const unxml = (t) => String(t || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
function parseFeed(xml) {
  const text = String(xml || '');
  const entry = text.match(/<entry>([\s\S]*?)<\/entry>/);
  if (!entry) return null;
  const videoId = (entry[1].match(/<yt:videoId>([\w-]{6,20})<\/yt:videoId>/) || [])[1];
  if (!videoId) return null;
  const title = unxml((entry[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1]).slice(0, 300);
  const channelTitle = unxml((text.match(/<author>\s*<name>([\s\S]*?)<\/name>/) || [])[1]).slice(0, 200);
  return { videoId, title, channelTitle };
}
async function fetchLatestUpload(channelId) {
  if (process.env.YOUTUBE_FEED !== 'off') {
    try {
      const { data } = await axios.get('https://www.youtube.com/feeds/videos.xml', { params: { channel_id: channelId }, timeout: 15000, responseType: 'text', maxContentLength: 2 * 1024 * 1024, maxRedirects: 0 });
      const latest = parseFeed(data);
      if (latest) return latest;
    } catch { /* the feed is unavailable: the API below */ }
  }
  if (!process.env.YOUTUBE_API_KEY) return null; // no key: the feed is the only way, try again next round
  const { data } = await axios.get('https://www.googleapis.com/youtube/v3/playlistItems', {
    params: { key: process.env.YOUTUBE_API_KEY, playlistId: `UU${channelId.slice(2)}`, part: 'snippet', maxResults: 1 },
    timeout: 15000
  });
  const item = data.items?.[0];
  const videoId = item?.snippet?.resourceId?.videoId;
  if (!videoId) return null;
  return { videoId, title: item.snippet.title || '', channelTitle: item.snippet.videoOwnerChannelTitle || item.snippet.channelTitle || '' };
}
function latestUpload(channelId) {
  if (!ytRound.has(channelId)) ytRound.set(channelId, fetchLatestUpload(channelId));
  return ytRound.get(channelId);
}

async function checkYouTube(alert, client) {
  // the channel's public feed needs no key; YOUTUBE_API_KEY is only a spare way when the feed does not answer

  // Newest upload via the channel's "uploads" playlist (UC... -> UU...). This costs 1 quota unit
  // per check, while the search endpoint costs 100 and would burn the free daily quota
  // (10 000 units) in under two hours at a 5-minute interval.
  const channelId = alert.targetId;
  if (!/^UC[\w-]{20,}$/.test(channelId)) {
    throw new Error('ID канала YouTube должен начинаться с UC (например, UCxxxxxxxxxxxxxxxxxxxxxx)');
  }
  const latest = await latestUpload(channelId);
  if (!latest) return;
  const videoId = latest.videoId;
  if (alert.lastSeenId === videoId) return; // already announced

  const isFirstRun = !alert.lastSeenId;
  const channelTitle = latest.channelTitle || alert.targetName || channelId;
  alert.lastSeenId = videoId;
  alert.targetName = channelTitle;
  await alert.save();

  if (isFirstRun) return; // don't spam-announce old videos on first setup

  const channel = await alertChannel(client, alert);
  if (!channel) return;

  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const text = require('../../utils/replacers').render(alert.message, { subs: { name: channelTitle, title: latest.title || '', link: url } }, { name: channelTitle, url });
  channel.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
}

/**
 * Who of these Twitch logins is live now: up to 100 logins per request (as the API allows) instead of one request per
 * subscription, so a round with hundreds of subscriptions takes seconds, not hours. Returns Map(login → stream), or null.
 */
async function twitchLive(logins) {
  const token = await getTwitchToken();
  if (!token || !logins.length) return null;
  const live = new Map();
  const list = [...new Set(logins.map((l) => String(l).toLowerCase()))];
  for (let i = 0; i < list.length; i += 100) {
    const qs = new URLSearchParams(list.slice(i, i + 100).map((l) => ['user_login', l])).toString();
    const { data } = await axios.get(`https://api.twitch.tv/helix/streams?${qs}&first=100`, {
      headers: { Authorization: `Bearer ${token}`, 'Client-Id': process.env.TWITCH_CLIENT_ID }, timeout: 15000
    }).catch((err) => {
      if (err.response?.status === 401) { twitchToken = null; twitchTokenExpiresAt = 0; } // revoked token: get a new one next time
      throw err;
    });
    for (const st of data.data || []) live.set(String(st.user_login).toLowerCase(), st);
  }
  return live;
}

async function checkTwitch(alert, client, liveMap = null) {
  const live = liveMap || (await twitchLive([alert.targetId]));
  if (!live) return;
  const stream = live.get(String(alert.targetId).toLowerCase());
  const wasLive = alert.isLive;
  const isLiveNow = Boolean(stream);

  if (stream) alert.targetName = stream.user_name;
  alert.isLive = isLiveNow;
  await alert.save();

  if (!wasLive && isLiveNow) {
    const channel = await alertChannel(client, alert);
    if (!channel) return;
    const url = `https://twitch.tv/${alert.targetId}`;
    const text = require('../../utils/replacers').render(alert.message, { subs: { name: stream.user_name, title: stream.title || '', link: url } }, { name: stream.user_name, url });
    channel.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
  }
}

let polling = false;
async function pollOnce(client) {
  if (polling) return; // previous round still running (slow API) — don't overlap
  polling = true;
  try {
    await pollAll(client);
  } finally {
    polling = false;
  }
}

async function pollAll(client) {
  ytRound = new Map();
  const all = await Alert.findAll();
  const alerts = [];
  for (const a of all) if ((await getOrCreateSettings(a.guildId)).alertsEnabled) alerts.push(a); // switched off in the panel: skipped (catches up when on again)
  // all Twitch subscriptions of the round in a few requests (100 logins each)
  const twitch = alerts.filter((a) => a.platform === 'twitch');
  const liveMap = twitch.length ? await twitchLive(twitch.map((a) => a.targetId)).catch((err) => { logger.error('Twitch check failed:', err.message); return null; }) : null;
  for (const alert of alerts) {
    try {
      if (alert.platform === 'youtube') await checkYouTube(alert, client);
      else if (alert.platform === 'twitch' && liveMap) await checkTwitch(alert, client, liveMap);
    } catch (err) {
      logger.error(`Alert check failed for ${alert.platform}/${alert.targetId}:`, err.message);
    }
  }
}

function startAlertPoller(client) {
  const minutes = Math.min(59, Math.max(1, Math.floor(Number(process.env.ALERT_POLL_INTERVAL_MINUTES) || 5)));
  const cronExpr = `*/${minutes} * * * *`;
  const task = cron.schedule(cronExpr, () => pollOnce(client).catch((err) => logger.error('Alert poll failed:', err.message)));
  require('../../utils/scheduler').registerStopHook('alerts', () => task.stop());
  logger.info(`Alert poller scheduled every ${minutes} min`);
}

module.exports = { startAlertPoller, pollOnce, parseFeed };
