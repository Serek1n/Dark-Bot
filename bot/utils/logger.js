// Webhook links and bot/OAuth tokens must never reach the log files: replace them before printing.
const SECRET_PATTERNS = [
  [/(webhooks\/\d+\/)[\w-]{20,}/g, '$1<скрыто>'],
  [/(Bearer |Bot )[\w.-]{20,}/g, '$1<скрыто>'],
  [/([?&](?:access_token|refresh_token|token|key|secret|api_key)=)[^&\s]+/gi, '$1<скрыто>'],
  [/\b[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}\b/g, '<токен скрыт>']
];
const SECRET_FIELDS = /^(?:authorization|.*token|.*secret|apikey|xapikey|datakey|password|webhookurl)$/;
const hideText = (text) => SECRET_PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);

function filter(value, seen, depth) {
  if (typeof value === 'string') return hideText(value);
  if (value instanceof Error) return hideText(value.stack || value.message);
  if (!value || typeof value !== 'object') return value;
  if (Buffer.isBuffer(value)) return `<Buffer: ${value.length} bytes>`;
  if (value instanceof Date) return value.toString();
  if (depth >= 6) return '<…>';
  if (seen.has(value)) return '<circular>';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.slice(0, 64).map((child) => filter(child, seen, depth + 1));
    const entries = Object.entries(Object.getOwnPropertyDescriptors(value)).filter(([, desc]) => desc.enumerable).slice(0, 64);
    return Object.fromEntries(entries.map(([key, desc]) => [
      hideText(key),
      SECRET_FIELDS.test(key.toLowerCase().replace(/[^a-z]/g, '')) ? '<скрыто>'
        : 'value' in desc ? filter(desc.value, seen, depth + 1) : '<getter>'
    ]));
  } finally { seen.delete(value); }
}

const redact = (value) => filter(value, new WeakSet(), 0);

function ts() {
  return new Date().toISOString();
}

module.exports = {
  redact,
  info: (...args) => console.log(`[${ts()}] [INFO]`, ...args.map(redact)),
  warn: (...args) => console.warn(`[${ts()}] [WARN]`, ...args.map(redact)),
  error: (...args) => console.error(`[${ts()}] [ERROR]`, ...args.map(redact))
};
