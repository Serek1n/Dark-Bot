// Fixes after a look at the panel on a phone and in a browser, and a check of the panel against what the bot does:
// phones do not enlarge text, filter bars stay one line, the preview in a drawer opens above the fields, a row never
// widens the page; chosen roles and channels are not lost when Discord did not send its lists; a typed cooldown of a
// rule is kept; /repeat follows «Только DJ»; the reminders help says what the bot really does.
process.env.DATABASE_PATH = './data/test_ui_fixes.sqlite';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 't'.repeat(40);
const fs = require('fs'); const path = require('path'); const assert = require('assert');
fs.mkdirSync('./data', { recursive: true });
['', '-shm', '-wal'].forEach((x) => fs.rmSync(process.env.DATABASE_PATH + x, { force: true }));
const G = '777000000000000003';
const results = []; let failed = 0;
async function test(name, fn) { try { await fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`); } }
const css = require('../web/styles').css ? require('../web/styles').css() : fs.readdirSync(path.join(__dirname, '../web/styles')).filter((f) => f.endsWith('.css')).sort().map((f) => fs.readFileSync(path.join(__dirname, '../web/styles', f), 'utf8')).join('\n');

(async () => {
  const db = require('../db'); await db.init();
  const mc = require('../bot/utils/moduleConfig');
  const { getOrCreateSettings } = require('../bot/modules/leveling');

  await test('CSS: no text inflation on phones; filter bars in one row; the preview in a drawer above the fields; rows shrink', async () => {
    assert(/html\s*\{[^}]*-webkit-text-size-adjust:\s*100%[^}]*text-size-adjust:\s*100%/.test(css), 'text-size-adjust');
    assert(/\.table-toolbar\s*\{[^}]*flex-direction:\s*row/.test(css), 'the toolbar is a row even inside .form-stack');
    assert(/form\.econ-filters > \.btn\s*\{[^}]*align-self:\s*end[^}]*justify-self:\s*start/.test(css), 'the filter button');
    assert(/:is\(\.econ-filters, \.table-toolbar\) \.fld:not\(\.me-group \.fld\)\s*\{[^}]*border-top:\s*0/.test(css), 'no divider rows in a filter bar');
    assert(/\.drawer \[data-pv-grid\]\.pv-open\s*\{\s*display:\s*block/.test(css), 'the drawer preview');
    assert(/\.set-ctl > \*\s*\{\s*min-width:\s*0/.test(css), 'row parts shrink');
    assert(!/\.layout-wide \.set-section, \.layout-wide \.set-page \{ max-width/.test(css), 'cards of one page share the width');
  });

  await test('pick-list: a chosen role missing from the list stays chosen (marked), so a save does not drop it', async () => {
    const ejs = require('ejs');
    const file = path.join(__dirname, '../web/views/partials/pick-list.ejs');
    const render = (items, selected, kind = 'roles') => ejs.render(fs.readFileSync(file, 'utf8'), { name: 'supportRoles', items, selected, kind, empty: 'Ролей не найдено' }, { filename: file });
    let html = render([], ['600000000000000001']);
    assert(/name="supportRoles" value="600000000000000001" checked/.test(html) && html.includes('Роли нет в списке') && !html.includes('Ролей не найдено'), html);
    html = render([{ id: '600000000000000002', label: 'A' }], ['600000000000000001', '600000000000000002']);
    assert((html.match(/checked/g) || []).length === 2, 'both kept');
    html = render([], [], 'channels');
    assert(html.includes('Ролей не найдено') && !html.includes('checked'), 'nothing chosen — the empty note');
    assert(render([], ['600000000000000003'], 'channels').includes('Канала нет в списке'));
  });

  await test('saved channels and roles: the gone ones when the lists came; all of them (unknown) when Discord did not answer', async () => {
    const goneRefs = require('../web/utils/goneRefs');
    const s = await getOrCreateSettings(G);
    s.ticketLogChannelId = '800000000000000001';
    mc.write(s, 'tickets', { ...mc.read(s, 'tickets'), slaChannelId: '800000000000000002' });
    mc.write(s, 'music', { ...mc.read(s, 'music'), djRoleId: '600000000000000009' });
    await s.save();
    let g = goneRefs(s, null, null);
    assert(g.ticketLogChannelId?.unknown && g.slaChannelId?.id === '800000000000000002' && g.djRoleId?.kind === 'role', JSON.stringify(g));
    g = goneRefs(s, [{ id: '800000000000000001' }], [{ id: '600000000000000001' }]);
    assert(!g.ticketLogChannelId && g.slaChannelId && !g.slaChannelId.unknown && g.djRoleId, JSON.stringify(g));
    g = goneRefs(s, [{ id: '800000000000000001' }, { id: '800000000000000002' }], [{ id: '600000000000000009' }]);
    assert(!Object.keys(g).some((k) => ['ticketLogChannelId', 'slaChannelId', 'djRoleId'].includes(k)), JSON.stringify(g));
    const js = fs.readFileSync(path.join(__dirname, '../web/public/js/ui-select.js'), 'utf8');
    assert(js.includes('if (g.unknown)') && js.includes("'Канал (ID: {0})'"), 'the page keeps an unknown value without calling it deleted');
  });

  await test('custom commands: a typed cooldown is kept (from 1 s); an empty field takes the default', async () => {
    const { ruleFromBody } = require('../web/routes/dashboard/customCommands');
    const cd = (v, kind = 'command') => ruleFromBody({ kind, trigger: 'правила', response: 'x', act_reply: 'on', cooldownSec: v }, '!').row.cooldownSec;
    assert.strictEqual(cd('0'), 1, '0 is 1 s, not a silent 3');
    assert.strictEqual(cd('0', 'keyword'), 1, 'not a silent 30');
    assert.strictEqual(cd(''), 3); assert.strictEqual(cd('', 'keyword'), 30);
    assert.strictEqual(cd('45'), 45); assert.strictEqual(cd('999999'), 86400);
    assert(fs.readFileSync(path.join(__dirname, '../web/views/dashboard/custom-commands.ejs'), 'utf8').includes('name="cooldownSec" min="1"'));
  });

  await test('/repeat follows «Только DJ» like the repeat button of the player', async () => {
    const q = { playing: { title: 'A' }, voiceChannel: { id: 'V', name: 'Музыка' }, listeners: () => 3, loop: 'off', setLoop(m) { this.loop = m; return true; }, refreshPanel() {} };
    const f = require.resolve('../bot/modules/music/player');
    require.cache[f] = { id: f, filename: f, loaded: true, exports: { getQueue: () => q, getOrCreateQueue: () => q, destroyQueue: () => {}, resolveQuery: async () => [] } };
    const cmd = require('../bot/commands/music/music');
    const s = await getOrCreateSettings(G); mc.write(s, 'music', { ...mc.read(s, 'music'), djOnly: true, djRoleId: null }); await s.save();
    const call = async (perms) => { const out = []; await cmd.execute({ guild: { id: G }, member: { id: 'M1', voice: { channelId: 'V' }, roles: { cache: new Map() }, permissions: { has: () => perms } }, options: { getSubcommand: () => 'repeat', getString: () => 'track' }, reply: async (p) => out.push(p) }); return out[0]; };
    let r = await call(false);
    assert(JSON.stringify(r.embeds[0]).includes('DJ') && q.loop === 'off', 'refused, nothing changed');
    r = await call(true);
    assert(q.loop === 'track', 'a DJ (Manage Server) sets it');
    mc.write(s, 'music', { ...mc.read(s, 'music'), djOnly: false }); await s.save();
    q.loop = 'off'; await call(false); assert(q.loop === 'track', 'without «Только DJ» anyone in the channel');
  });

  await test('reminders: the help tells the truth — a reminder pings only its author', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../web/views/dashboard/reminders.ejs'), 'utf8');
    assert(html.includes('Напоминание пингует только автора'));
    const src = fs.readFileSync(path.join(__dirname, '../bot/modules/reminders.js'), 'utf8');
    assert(/allowedMentions: \{ users: \[reminder\.userId\] \}/.test(src), 'the bot pings the author only');
  });

  await test('cards that fold (<details>): the fields inside keep the 8px gap', async () => {
    assert(/details\.cv-card > :not\(summary\) \+ :not\(summary\)\s*\{\s*margin-top:\s*var\(--sp-1\)/.test(css), 'margin between the fields of a <details> card');
  });

  console.log(results.join('\n')); console.log(`\nИтого: ${results.length - failed}/${results.length} прошли успешно`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
