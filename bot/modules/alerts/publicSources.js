const axios = require('axios');

const GITHUB_TARGET = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i;
const TWITCH_TARGET = /^[a-z0-9_]{3,25}$/i;
const decode = (text) => String(text || '').replace(/&(?:lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (entity) => {
  const name = entity.slice(1, -1).toLowerCase();
  if (name[0] !== '#') return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[name];
  const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity;
});

function publicTarget(platform, value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  let target = value.trim();
  if (/^https:\/\//i.test(target)) {
    const url = URL.parse(target);
    if (!url || url.port || url.username || url.password) return null;
    if (platform === 'twitch' && ['www.twitch.tv', 'twitch.tv'].includes(url.hostname)) target = url.pathname.slice(1).replace(/\/$/, '');
    else if (platform === 'github' && url.hostname === 'github.com') {
      target = url.pathname.slice(1).replace(/\/$/, '');
      const parts = target.split('/');
      if (parts.length === 3 && /^releases(?:\.atom)?$/i.test(parts[2])) target = parts.slice(0, 2).join('/');
    }
    else return null;
  }
  const pattern = platform === 'twitch' ? TWITCH_TARGET : platform === 'github' ? GITHUB_TARGET : null;
  if (pattern?.test(target)) return target.toLowerCase();
  return null;
}

function parseTwitchPage(html, login) {
  const nodes = [];
  for (const script of String(html).matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(script[1]);
      if (Array.isArray(data?.['@graph'])) nodes.push(...data['@graph']);
      else if (Array.isArray(data)) nodes.push(...data);
      else if (data) nodes.push(data);
    } catch { /* an incomplete page does not confirm a stream */ }
  }
  const profile = nodes.find((x) => x?.['@type'] === 'ProfilePage' && String(x.mainEntity?.alternateName ?? '').toLowerCase() === login);
  if (!profile) return null;
  const name = String(profile.mainEntity.name || login).slice(0, 200);
  const broadcast = nodes.find((x) => x?.['@type'] === 'VideoObject' && x.publication?.['@type'] === 'BroadcastEvent'
    && x.publication.isLiveBroadcast === true);
  if (broadcast) {
    const start = Date.parse(broadcast.publication.startDate);
    if (!Number.isFinite(start)) return null;
    return { name, title: String(broadcast.description || broadcast.name || '').slice(0, 300), start };
  }
  for (const [tag] of String(html).matchAll(/<meta\b[^>]*>/gi)) {
    if (/\bproperty=["']og:title["']/i.test(tag) && /Live on Twitch/i.test(tag)) return null;
  }
  return { name, start: null };
}

function parseGitHubFeed(xml, repo) {
  const source = String(xml);
  const feedId = source.match(/<id>\s*tag:github\.com,2008:https:\/\/github\.com\/([^<]+)\/releases\s*<\/id>/i);
  if (feedId?.[1].toLowerCase() !== repo || !/<\/feed>\s*$/i.test(source)) return null;
  const releases = new Map();
  for (const entry of source.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const body = entry[1];
    const id = decode(body.match(/<id>([^<]+)<\/id>/i)?.[1]).trim();
    const href = decode(body.match(/<link\b[^>]*\bhref=["']([^"']+)["']/i)?.[1]);
    const url = URL.parse(href);
    if (!id || id.length > 512 || !url || url.origin !== 'https://github.com' || url.username || url.password
        || !url.pathname.toLowerCase().startsWith('/' + repo + '/releases/tag/')) continue;
    const title = decode(body.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1]).trim().slice(0, 300);
    releases.set(id, { id, title, url: 'https://github.com' + url.pathname });
  }
  return releases.size || !/<entry\b/i.test(source) ? [...releases.values()] : null;
}

const options = { timeout: 10000, maxContentLength: 2 * 1024 * 1024, maxRedirects: 0, responseType: 'text' };

async function fetchTwitchPage(login) {
  if (!TWITCH_TARGET.test(login)) return null;
  const { data } = await axios.get(`https://www.twitch.tv/${login}`, options);
  return parseTwitchPage(data, login);
}

async function fetchGitHubReleases(repo) {
  if (!GITHUB_TARGET.test(repo)) return null;
  const { data } = await axios.get(`https://github.com/${repo}/releases.atom`, options);
  return parseGitHubFeed(data, repo);
}

module.exports = { publicTarget, parseGitHubFeed, parseTwitchPage, fetchGitHubReleases, fetchTwitchPage };
