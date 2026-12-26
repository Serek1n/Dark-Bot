const { increment } = require('./aiMetrics');

function mediaFingerprint(message) {
  return JSON.stringify([
    [...(message.attachments?.values?.() || [])].map((item) => [item.id || item.url, item.size]),
    (message.embeds || []).map((item) => [item.url, item.image?.url, item.image?.proxyURL ?? item.image?.proxy_url,
      item.thumbnail?.url, item.thumbnail?.proxyURL ?? item.thumbnail?.proxy_url, item.video?.url, item.video?.proxyURL ?? item.video?.proxy_url]),
    [...(message.stickers?.keys?.() || [])]
  ]);
}

function capture(message, media = false) {
  return { text: message.content, edited: message.editedTimestamp ?? null, media: media ? mediaFingerprint(message) : null };
}

function matches(message, revision) {
  return message && message.content === revision.text && (message.editedTimestamp ?? null) === revision.edited &&
    (revision.media === null || mediaFingerprint(message) === revision.media);
}

async function current(message, revision, kind) {
  // Check in-memory edits immediately. Force a fresh read before an irreversible action when Discord supports it.
  const actual = matches(message, revision)
    ? (typeof message.fetch === 'function' ? await message.fetch(true).catch(() => null) : message)
    : null;
  if (matches(actual, revision)) return actual;
  increment(kind + '_stale_total');
  return null;
}

module.exports = { capture, matches, current };
