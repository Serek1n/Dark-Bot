// Where people reach the team: the support page, the documents and the home page show the same contacts.
// From .env: SUPPORT_EMAIL, SUPPORT_TELEGRAM (@name or a t.me link), SUPPORT_DISCORD (an invite link); CONTACT_INFO is the
// free-text fallback («разработчику в Discord: ник»).
function discordInvite() {
  const url = String(process.env.SUPPORT_DISCORD || '').trim();
  return /^https:\/\/(discord\.gg|discord\.com\/invite)\/[\w-]+$/i.test(url) ? url : null;
}

function contacts() {
  const out = [];
  const email = String(process.env.SUPPORT_EMAIL || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.push({ label: 'Почта', value: email, href: `mailto:${email}` });
  const tg = String(process.env.SUPPORT_TELEGRAM || '').trim();
  if (tg) {
    const name = tg.replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').replace(/[^\w]/g, '');
    if (name) out.push({ label: 'Telegram', value: '@' + name, href: `https://t.me/${name}` });
  }
  const ds = discordInvite();
  if (ds) out.push({ label: 'Сервер поддержки в Discord', value: ds.replace(/^https:\/\//, ''), href: ds });
  const free = String(process.env.CONTACT_INFO || '').trim();
  if (free) out.push({ label: 'Discord', value: free, href: null });
  return out;
}
/** One line for the documents: «почта x@y.ru, Telegram @name, …», or a fallback. */
function line() {
  const c = contacts();
  return c.length ? c.map((x) => `${x.label.toLowerCase()}: ${x.value}`).join('; ') : 'через страницу «Поддержка» на сайте';
}
/** The name of the service in the documents: the site's address and the bot. */
function serviceName() {
  let host = 'darkbot.space';
  try { host = new URL(process.env.WEB_BASE_URL).host || host; } catch { /* the default */ }
  return `Dark — сайт ${host} и Discord-бот Dark`;
}
module.exports = { contacts, discordInvite, line, serviceName };
