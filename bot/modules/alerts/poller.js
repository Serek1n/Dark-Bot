const history = require('./history');
const axios = require('axios');
const cron = require('node-cron');
const { Alert } = require('../../../db');
const { t, langOf } = require('../../../i18n');
const { getOrCreateSettings } = require('../leveling');
const logger = require('../../utils/logger');
const { fetchTwitchPage, fetchGitHubReleases, fetchRedditPosts, fetchSteamNews } = require('./publicSources');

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
    timeout: 10000, maxRedirects: 0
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
async function checkYouTube(alert, client, latest) {
  const channelId = alert.targetId;
  if (!latest) return;
  const videoId = latest.videoId;
  if (alert.lastSeenId === videoId) return; // already announced

  const channelTitle = latest.channelTitle || alert.targetName || channelId;
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  if (alert.lastSeenId && !await sendAlert(alert, client, { name: channelTitle, title: latest.title || '', url })) return;
  await alert.update({ lastSeenId: videoId, targetName: channelTitle });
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
      headers: { Authorization: `Bearer ${token}`, 'Client-Id': process.env.TWITCH_CLIENT_ID }, timeout: 10000, maxRedirects: 0
    }).catch((err) => {
      if (err.response?.status === 401) { twitchToken = null; twitchTokenExpiresAt = 0; } // revoked token: get a new one next time
      throw err;
    });
    for (const st of data.data || []) live.set(String(st.user_login).toLowerCase(), st);
  }
  return live;
}

const DEFAULT_MESSAGES = {
  youtube: '{name} опубликовал(а) новое видео «{subs.title}»! {url}',
  twitch: '{name} начал(а) стрим «{subs.title}»! {url}',
  github: 'Новый релиз {name} · {subs.title}\n{url}',
  reddit: 'Новый пост в {name} · {subs.title}\n{url}',
  steam: 'Новости Steam · {subs.title}\n{url}'
};
const legacyMessage = '{name} только что опубликовал(а) новое видео/начал(а) стрим! {url}';
const FEEDS = { github: fetchGitHubReleases, reddit: fetchRedditPosts, steam: fetchSteamNews };
const FEED_HISTORY_LIMIT = 60;

async function sendAlert(alert, client, { name, title, url }) {
  const channel = await alertChannel(client, alert);
  if (!channel?.send) return history.deliver(alert, null, '');
  const message = alert.message && alert.message !== legacyMessage ? alert.message
    : t(DEFAULT_MESSAGES[alert.platform], langOf(alert.guildId, channel.id, channel.parentId));
  const text = require('../../utils/replacers').render(message, { subs: { name, title, link: url } }, { name, url });
  if (!text.trim()) return true;
  return history.deliver(alert, channel, text.slice(0, 2000));
}

async function checkTwitch(alert, client, stream) {
  if (!stream) return;
  const { name, title, start } = stream;
  const live = Number.isFinite(start);
  const eventId = live ? 'twitch:' + start : null;
  const recent = !alert.createdAt || start >= +new Date(alert.createdAt);
  // Old subscriptions only tracked the boolean. Adopt the current start date without a duplicate notification.
  if (live && recent && alert.lastSeenId !== eventId && !(alert.isLive && !alert.lastSeenId)) {
    if (!await sendAlert(alert, client, { name, title, url: `https://www.twitch.tv/${alert.targetId}` })) return;
  }
  if (alert.isLive !== live || live && alert.lastSeenId !== eventId || alert.targetName !== name) {
    await alert.update({ targetName: name, isLive: live, ...(live ? { lastSeenId: eventId } : {}) });
  }
}

async function checkFeed(alert, client, releases) {
  if (!releases) return;
  let seen;
  try { seen = JSON.parse(alert.lastSeenId); } catch { /* start from the current feed when the checkpoint is unreadable */ }
  if (!Array.isArray(seen)) {
    await alert.update({ lastSeenId: JSON.stringify(releases.map(entry => entry.id).slice(0, FEED_HISTORY_LIMIT)) });
    return;
  }
  const name = alert.platform === 'reddit' ? 'r/' + alert.targetId : alert.targetId;
  // Feed entries may be reordered. Remember their IDs rather than relying on feed positions.
  for (const release of releases.filter((entry) => !seen.includes(entry.id)).reverse()) {
    if (!await sendAlert(alert, client, { name, title: release.title || release.id.split('/').at(-1), url: release.url })) return;
    seen = [release.id, ...seen].slice(0, FEED_HISTORY_LIMIT);
    await alert.update({ lastSeenId: JSON.stringify(seen) });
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
  const groups = new Map();
  const enabled = new Map();
  for (const alert of await Alert.findAll()) {
    if (!enabled.has(alert.guildId)) {
      enabled.set(alert.guildId, (await getOrCreateSettings(alert.guildId)).alertsEnabled);
    }
    if (!enabled.get(alert.guildId)) continue;
    const key = `${alert.platform}:${alert.targetId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(alert);
  }
  const targets = [...groups.values()];
  const twitch = targets.filter(([a]) => a.platform === 'twitch');
  const helix = twitch.length ? twitchLive(twitch.map(([a]) => a.targetId)).catch((err) => {
    logger.warn('Twitch API unavailable:', err.code || err.response?.status || err.name);
    return null;
  }) : null;
  async function checkGroup(group) {
    const [first] = group;
    try {
      if (first.platform === 'youtube') {
        if (!/^UC[\w-]{20,}$/.test(first.targetId)) return;
        const latest = await fetchLatestUpload(first.targetId);
        for (const alert of group) await checkAlert(alert, latest, () => checkYouTube(alert, client, latest));
      } else if (Object.hasOwn(FEEDS, first.platform)) {
        const entries = await FEEDS[first.platform](first.targetId);
        for (const alert of group) await checkAlert(alert, entries, () => checkFeed(alert, client, entries));
      } else if (first.platform === 'twitch') {
        const map = await helix;
        const live = map?.get(first.targetId);
        const start = Date.parse(live?.started_at);
        const stream = !map || live && !Number.isFinite(start) ? await fetchTwitchPage(first.targetId)
          : { name: live?.user_name || first.targetName || first.targetId, title: live?.title || '', start: live ? start : null };
        for (const alert of group) await checkAlert(alert, stream, () => checkTwitch(alert, client, stream));
      }
    } catch (err) {
      for (const alert of group) await history.checked(alert, false);
      logger.warn(`Alert source unavailable (${first.platform}/${first.targetId}):`, err.code || err.response?.status || err.name);
    }
  }
  for (let i = 0; i < targets.length; i += 6) await Promise.all(targets.slice(i, i + 6).map(checkGroup));
}

async function checkAlert(alert, data, check) {
  try { await check(); await history.checked(alert, Boolean(data)); }
  catch (err) { await history.checked(alert, false); logger.warn(`Alert check failed for ${alert.platform}/${alert.targetId}:`, err.code || err.response?.status || err.name); }
}

function startAlertPoller(client) {
  const minutes = Math.min(59, Math.max(1, Math.floor(Number(process.env.ALERT_POLL_INTERVAL_MINUTES) || 5)));
  const cronExpr = `*/${minutes} * * * *`;
  const task = cron.schedule(cronExpr, () => pollOnce(client).catch((err) => logger.error('Alert poll failed:', err.message)));
  require('../../utils/scheduler').registerStopHook('alerts', () => task.stop());
  logger.info(`Alert poller scheduled every ${minutes} min`);
}

module.exports = { startAlertPoller, pollOnce, parseFeed };
