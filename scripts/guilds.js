// The servers the bot is on, for its owner — read only, nothing is created or changed on the servers.
//   node scripts/guilds.js            ID, name and members of every server
//   node scripts/guilds.js invites    the same plus the invites that already exist (needs «Manage Server» for the bot)
// The token is read from .env (DISCORD_TOKEN); it is never printed.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const axios = require('axios');

const token = String(process.env.DISCORD_TOKEN || '').trim();
if (!token) { console.error('В .env нет DISCORD_TOKEN. Запускайте из папки бота: cd /путь/к/Dark-Bot && node scripts/guilds.js'); process.exit(1); }
const withInvites = process.argv[2] === 'invites';
const api = axios.create({ baseURL: 'https://discord.com/api/v10', timeout: 15000, headers: { Authorization: `Bot ${token}` }, validateStatus: () => true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  for (let i = 0; i < 5; i++) {
    const r = await api.get(path);
    if (r.status === 429) { await wait(Math.ceil((Number(r.data?.retry_after) || 1) * 1000) + 250); continue; } // Discord asks to wait
    return r;
  }
  return { status: 429, data: null };
}

(async () => {
  const guilds = [];
  let after = '0';
  for (;;) { // 200 a page
    const r = await get(`/users/@me/guilds?with_counts=true&limit=200&after=${after}`);
    if (r.status === 401) { console.error('Discord не принял токен (401): проверьте DISCORD_TOKEN в .env — возможно, его сбросили.'); process.exit(1); }
    if (r.status !== 200 || !Array.isArray(r.data)) { console.error(`Discord ответил ${r.status}: ${JSON.stringify(r.data)}`); process.exit(1); }
    guilds.push(...r.data);
    if (r.data.length < 200) break;
    after = r.data[r.data.length - 1].id;
  }
  for (const g of guilds) {
    let line = `${g.id} | ${g.name} | ${g.approximate_member_count ?? '?'} участн.`;
    if (withInvites) {
      const r = await get(`/guilds/${g.id}/invites`);
      if (r.status === 200 && Array.isArray(r.data)) {
        const links = r.data.map((i) => `https://discord.gg/${i.code}${i.max_uses ? ` (${i.uses}/${i.max_uses})` : ''}`);
        line += ` | ${links.length ? links.join(', ') : 'приглашений нет'}`;
      } else {
        line += r.status === 403 ? ' | нет права «Управлять сервером»' : ` | ошибка ${r.status}`;
      }
      if (g.features?.includes('VANITY_URL')) line += ' | есть своя ссылка discord.gg/… (в настройках сервера)';
      await wait(500);
    }
    console.log(line);
  }
  console.log(`Всего серверов: ${guilds.length}`);
})().catch((err) => { console.error('Не получилось:', err.code || err.message); process.exit(1); });
