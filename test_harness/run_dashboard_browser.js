const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { chromium } = require('playwright');
const express = require('express');
require('express-async-errors');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dark-browser-'));
process.env.DATABASE_PATH = path.join(dir, 'browser.sqlite');
const G = '777000000000000001', U = '100000000000000001', C = '200000000000000001';
const { makeMember, makeChannel, makeGuild } = require('./mock');
const member = makeMember(U);
let published = 0;
const channel = makeChannel(C, { permissionsFor: () => ({ has: () => true }), send: async () => ({ id: String(++published) }) });
const channels = [channel, ...Array.from({ length: 10 }, (_, i) =>
  makeChannel('2100000000000000' + String(i).padStart(2, '0'), { name: 'browser-channel-' + i }))];
const role = { id: '300000000000000001', name: 'Browser role', position: 1 };
const guild = makeGuild({ id: G, name: 'Browser fixture', owner_id: U, ownerId: U,
  channels: { cache: new Map(channels.map((c) => [c.id, c])) }, members: { me: makeMember('bot', { rolePosition: 10 }), fetch: async () => member }, roles: { cache: new Map([[role.id, role]]) }, emojis: { cache: new Map() } });
const stub = (name, exports) => {
  const file = require.resolve('../web/' + name);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub('utils/userGuilds', { refreshUserGuilds: async () => [{ id: G, name: guild.name, owner: true, permissions: '8' }], isStale: () => false });
stub('discordApi', { getBotGuilds: async () => new Map([[G, guild]]), getGuild: async () => guild, getGuildChannels: async () => channels,
  getGuildRoles: async () => [role], isHidden: () => false, getUsers: async () => ({}), getBotGuildIds: async () => new Set([G]), botApi: {} });
stub('middleware/ensureAuth', { ensureAuth: (req, res, next) => next() });
stub('middleware/ensureGuildAccess', { ensureGuildAccess: (req, res, next) => {
  assert.equal(req.params.guildId, G);
  req.guildAccess = { owner: true, manageable: true };
  const delegated = req.get('x-fixture-delegated') === '1';
  const scopes = delegated ? ['giveaways.manage'] : [];
  res.locals.access = { full: !delegated, scopes };
  req.access = { full: !delegated, scopes: new Set(scopes) };
  next();
} });
const db = require('../db');
require('../web/botBridge').setClient({ guilds: { cache: new Map([[G, guild]]) } });

async function main() {
  await db.init();
  const app = express();
  const webPath = path.join(__dirname, '..', 'web');
  app.set('view engine', 'ejs');
  app.set('views', path.join(webPath, 'views'));
  const i18n = require('../web/i18n');
  app.use(i18n.panelLanguage, i18n.englishScripts);
  app.use(express.urlencoded({ extended: true }), express.json());
  app.use(require('../web/middleware/fetchProtocol').fetchProtocol);
  app.use(require('../web/middleware/csrf').csrfGuard);
  app.use((req, res, next) => {
    req.user = res.locals.user = { id: U, username: 'Admin' };
    res.locals.assetV = 'test';
    next();
  });
  app.get('/css/style.css', (req, res) => res.type('css').send(require('../web/styles').stylesheet().min));
  app.use(express.static(path.join(webPath, 'public')));
  app.use('/dashboard', require('../web/routes/dashboard'));

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined, args: ['--no-sandbox'] });
    const base = `http://127.0.0.1:${server.address().port}/dashboard/${G}`;
    const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'ru' });
    await desktop.route('https://**/*', (route) => route.abort());
    await desktop.goto(base + '/leveling');
    await desktop.locator('#xpCooldownSeconds').fill('37');
    const layoutPicker = desktop.locator('[data-layout-choice]');
    assert.equal(await layoutPicker.inputValue(), 'classic');
    await desktop.locator('[data-dusk-try]').click();
    assert.equal(await layoutPicker.inputValue(), 'dusk');
    assert(await desktop.locator('.dusk-notice').isHidden());
    assert.equal(await desktop.locator('#xpCooldownSeconds').inputValue(), '37');
    const saved = desktop.waitForResponse((response) =>
      response.request().method() === 'PATCH' && response.url().includes('/api/settings/leveling.accrual'));
    await desktop.locator('#sbSave').click();
    const saveResponse = await saved;
    assert(saveResponse.ok(), await saveResponse.text());
    assert.equal((await db.GuildSettings.findByPk(G)).xpCooldownSeconds, 37);
    const settings = await db.GuildSettings.findByPk(G);
    await settings.update({ logForumChannelId: C, logWebhookId: 'stale-webhook' });
    await desktop.goto(base);
    assert.equal(await desktop.locator('html').getAttribute('data-layout'), 'dusk');
    await desktop.locator('.tb-theme').click();
    await layoutPicker.selectOption('classic');
    assert(await desktop.locator('.dusk-notice').isHidden());
    await layoutPicker.selectOption('dusk');
    assert.equal(await desktop.locator('html').getAttribute('data-theme'), 'light');
    await desktop.locator('.tb-theme').click();
    assert.equal(await desktop.locator('html').getAttribute('data-layout'), 'dusk');
    assert.equal(await layoutPicker.locator('option').count(), 2);
    await desktop.goto(base + '/chat-ai');
    assert(await desktop.locator('.dusk-index button').count() >= 3);
    await desktop.locator('.dusk-index button').last().click();
    assert.equal(await desktop.evaluate(() => document.activeElement.tagName), 'H2');
    await desktop.goto(base + '/features');
    await desktop.locator('[data-module-filter]').fill('розыгрыш');
    assert(await desktop.locator('.mods-row:visible').count() > 0);
    assert(await desktop.locator('.mods-row:not(:visible)').count() > 0);
    await layoutPicker.selectOption('classic');
    assert.equal(await desktop.locator('.mods-row:not(:visible)').count(), 0);
    await desktop.evaluate(() => localStorage.setItem('dark-layout:' + document.querySelector('[data-viewer]').dataset.viewer, 'orbit'));
    await desktop.goto(base);
    assert.equal(await layoutPicker.inputValue(), 'classic');
    await layoutPicker.selectOption('dusk');
    assert.equal(await desktop.getByText('Вебхук логов недоступен. Переподключите форум.').count(), 1);
    await desktop.getByRole('button', { name: 'Спросить Даска' }).click();
    const question = desktop.locator('#mascot-question');
    const askButton = desktop.getByRole('button', { name: 'Спросить', exact: true });
    const answer = desktop.locator('[data-mascot-answer]');
    await question.fill('как работает ии?.');
    await askButton.click();
    await answer.getByRole('heading', { name: 'Как работает ИИ в Dark-Bot' }).waitFor();
    const aiLink = answer.getByRole('link');
    assert.equal(await aiLink.getAttribute('href'), `/dashboard/${G}/chat-ai`);
    assert.equal(await aiLink.evaluate((el) => getComputedStyle(el).display), 'block');
    await question.fill('Сколько спутников у Нептуна?');
    await askButton.click();
    await answer.getByText('Не нашёл точного ответа. Уточните вопрос или выберите тему.').waitFor();
    assert.equal(await answer.getByRole('link').count(), 0);
    await desktop.goto(base + '/logs');
    assert.equal(await desktop.getByText('Переподключите форум, чтобы бот восстановил вебхук.').count(), 1);
    await desktop.getByRole('button', { name: 'Спросить Даска' }).click();
    await desktop.locator('#mascot-question').fill('Почему не работают логи?');
    await desktop.getByRole('button', { name: 'Спросить', exact: true }).click();
    await desktop.locator('[data-mascot-answer]').getByText('Вебхук логов недоступен. Переподключите форум.').waitFor();
    await desktop.getByRole('button', { name: 'Помогло', exact: true }).click();
    await desktop.getByText('Спасибо! Оценка учтена.').waitFor();
    await desktop.locator('#mascot-question').fill('Где язык команд?');
    await desktop.getByRole('button', { name: 'Спросить', exact: true }).click();
    const settingsLink = desktop.locator('[data-mascot-answer]').getByRole('link');
    await settingsLink.waitFor();
    assert.equal(decodeURIComponent(await settingsLink.getAttribute('href')), `/dashboard/${G}/settings#find=Язык команд`);
    await desktop.locator('#mascot-question').fill('А где это включить?');
    await desktop.getByRole('button', { name: 'Спросить', exact: true }).click();
    await settingsLink.waitFor();
    assert.equal(decodeURIComponent(await settingsLink.getAttribute('href')), `/dashboard/${G}/settings#find=Язык команд`);
    await desktop.keyboard.press('Escape');
    assert.equal(await desktop.locator('#mascot-dialog').isVisible(), false);
    await desktop.getByRole('button', { name: 'Спросить Даска' }).click();
    await desktop.getByRole('button', { name: 'Помощь по этому разделу' }).click();
    await desktop.locator('[data-mascot-answer]').getByRole('link', { name: 'Открыть раздел в «Пульсе»' }).waitFor();
    await desktop.keyboard.press('Escape');
    const restricted = await desktop.request.post(base + '/assistant', {
      headers: { origin: new URL(base).origin, 'x-fixture-delegated': '1' },
      form: { page: 'logs', question: 'Почему не работают логи?' }
    });
    assert.equal((await restricted.json()).context, null, 'general help never leaks the restricted log status');

    const mobile = await browser.newPage({ viewport: { width: 375, height: 750 }, locale: 'ru', reducedMotion: 'reduce' });
    await mobile.route('https://**/*', (route) => route.abort());
    const alertPage = await browser.newPage({ viewport: { width: 390, height: 680 }, locale: 'ru', isMobile: true, hasTouch: true });
    await alertPage.route('https://**/*', (route) => route.abort());
    // A wide grid cell can clip text even if the document itself has no horizontal scrollbar.
    for (const [section, width, selector] of [
      ['automod', 320, '.page-header h1'],
      ['messages', 320, '.msg-select-inline'],
      ['settings', 768, '#resetModule'],
      ['settings', 1024, '#resetModule']
    ]) {
      await alertPage.setViewportSize({ width, height: 740 });
      await alertPage.goto(base + '/' + section);
      await alertPage.evaluate(() => document.fonts.ready);
      const issues = await alertPage.locator(selector).first().evaluate((field) => {
        const node = field.id === 'resetModule' ? field.closest('.set-ctl').querySelector('button') : field;
        const root = document.documentElement;
        const errors = [];
        if (root.scrollWidth > root.clientWidth + 1) errors.push('horizontal overflow');
        if (!node.clientWidth || node.scrollWidth > node.clientWidth + 1) errors.push('clipped control');
        if (node.tagName === 'H1' && node.clientWidth < 180) errors.push('compressed heading');
        const launcher = document.querySelector('[data-mascot-open]').getBoundingClientRect();
        if (launcher.bottom > document.querySelector('.topbar').getBoundingClientRect().bottom + 1 ||
            launcher.right > root.clientWidth) errors.push('assistant outside toolbar');
        return errors;
      });
      assert.deepEqual(issues, [], section + ' at ' + width + 'px: ' + issues.join(', '));
    }
    await alertPage.setViewportSize({ width: 390, height: 680 });
    await alertPage.goto(base + '/alerts');
    const mobilePicker = alertPage.locator('[data-layout-choice]');
    await mobilePicker.tap({ trial: true });
    await alertPage.locator('[data-dusk-close]').tap();
    await alertPage.reload();
    assert(await alertPage.locator('.dusk-notice').isHidden());
    assert.equal(await alertPage.locator('html').getAttribute('data-layout'), 'classic');
    await mobilePicker.selectOption('dusk');
    const openAlert = alertPage.locator('[data-drawer-open="alertAdd"]:visible');
    await openAlert.tap();
    const alertDrawer = alertPage.getByRole('dialog', { name: 'Новая подписка' });
    const picker = alertDrawer.locator('.fs').filter({ has: alertPage.locator('#alPlatform') }).locator('.fs-btn');
    await picker.tap();
    const twitchOption = alertPage.locator('.fs-pop:visible').getByRole('option', { name: 'Twitch' });
    await twitchOption.tap();
    assert.equal(await alertPage.locator('#alPlatform').inputValue(), 'twitch');
    await picker.tap();
    await alertDrawer.getByRole('listbox').getByRole('option', { name: 'GitHub' }).tap();
    const channelPicker = alertDrawer.locator('.fs').filter({ has: alertPage.locator('#alChannel') }).locator('.fs-btn');
    await channelPicker.tap();
    const search = alertDrawer.getByRole('searchbox', { name: 'Поиск в списке' });
    await search.fill('browser-channel-9');
    await alertDrawer.getByRole('listbox').getByRole('option', { name: 'browser-channel-9' }).tap();
    assert.equal(await alertPage.locator('#alChannel').inputValue(), channels.at(-1).id);
    await channelPicker.tap();
    await search.fill('general');
    await alertDrawer.getByRole('listbox').getByRole('option', { name: 'general' }).tap();

    await alertPage.locator('#alTarget').fill('Serek1n/Dark-Bot');
    await alertDrawer.getByRole('button', { name: 'Добавить', exact: true }).tap();
    await alertPage.locator('#subs').getByText('serek1n/dark-bot').waitFor();
    assert.equal(await db.Alert.count({ where: { guildId: G, platform: 'github', targetId: 'serek1n/dark-bot' } }), 1);

    const subscription = alertPage.locator('.alert-subscriptions tbody tr').first();
    assert(await subscription.evaluate(row => {
      const bottom = row.getBoundingClientRect().bottom;
      return [...row.querySelectorAll('button, a')].every(el => el.getBoundingClientRect().bottom <= bottom + 1);
    }), 'subscription actions stay inside the mobile card');

    await settings.update({ economyMode: 'preset', economyPreset: 'community' });
    for (const [page, id] of [
      ['channel-boosts', 'chAdd'],
      ['channel-boosts', 'roleAdd'],
      ['custom-commands', 'ccAdd'],
      ['economy-treasury', 'goalAdd'],
      ['level-roles', 'lrAdd'],
      ['webhooks', 'whAdd'],
      ['shop', 'shopAdd'],
      ['onboarding', 'stepAdd'],
      ['onboarding-wiki', 'wikiAdd']
    ]) {
      const response = await alertPage.goto(base + '/' + page);
      assert.equal(response.status(), 200, page);
      const opener = alertPage.locator('[data-drawer-open="' + id + '"]:visible').first();
      const drawer = alertPage.locator('.drawer').filter({ has: alertPage.locator('#' + id) });
      await opener.tap();
      await drawer.waitFor();
      const field = drawer.locator('.fs-btn:visible:enabled').first();
      if (await field.count()) {
        await field.tap();
        const option = drawer.getByRole('listbox').locator('.fs-opt:not(.off)').first();
        if (await option.count()) {
          await option.tap();
          assert.equal(await field.getAttribute('aria-expanded'), 'false', page);
        }
      }
      await drawer.locator('.drawer-close').tap();
      // Reopen while the closing transition is still running.
      await opener.tap();
      await drawer.locator('.drawer-close').tap();
      await drawer.waitFor({ state: 'hidden' });
      await opener.tap({ trial: true });
    }

    await desktop.goto(base + '/alerts');
    await desktop.locator('[data-drawer-open="alertAdd"]:visible').click();
    const desktopPicker = desktop.locator('.fs').filter({ has: desktop.locator('#alPlatform') }).locator('.fs-btn');
    await desktopPicker.press('ArrowDown');
    await desktopPicker.press('End');
    await desktopPicker.press('Enter');
    assert.equal(await desktop.locator('#alPlatform').inputValue(), 'reddit');
    await desktopPicker.press('ArrowDown');
    await desktopPicker.press('End');
    await desktopPicker.press('ArrowUp');
    await desktopPicker.press('Enter');
    assert.equal(await desktop.locator('#alPlatform').inputValue(), 'steam');
    await desktopPicker.press('ArrowDown');
    await desktopPicker.press('Escape');
    assert.equal(await desktopPicker.getAttribute('aria-expanded'), 'false');
    assert(await desktop.getByRole('dialog', { name: 'Новая подписка' }).isVisible());

    for (const page of [desktop, mobile]) {
      await page.goto(base + '/leveling');
      const originalUrl = page.url();
      const bell = page.locator('.topbar [data-pulse-open]');
      await bell.click();
      const notifications = page.getByRole('dialog', { name: 'Уведомления' });
      await notifications.locator('[data-pulse-feed]').waitFor();
      assert.equal(page.url(), originalUrl, 'bell keeps the current page');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'notification window fits');
      const bellBox = await bell.boundingBox();
      const panelBox = await notifications.boundingBox();
      assert(panelBox.y >= bellBox.y + bellBox.height && panelBox.y - bellBox.y - bellBox.height <= 12, 'notifications sit directly below the header');
      if (page === desktop) {
        assert(Math.abs(panelBox.x + panelBox.width - bellBox.x - bellBox.width) <= 2, 'aligned to the bell on desktop');
        const unread = notifications.getByRole('button', { name: 'Непрочитанные' });
        await unread.click();
        await page.waitForFunction(() => document.querySelector('[data-pulse-filter="unread"]').getAttribute('aria-pressed') === 'true');
        const updated = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/pulse/feed') && r.request().method() === 'POST');
        await notifications.getByRole('button', { name: 'Прочитать всё' }).click();
        assert.equal((await updated).status(), 200);
        await notifications.locator('[data-unread="0"]').waitFor();
        await notifications.getByText('Нет непрочитанных уведомлений.').waitFor();
        await bell.locator('[data-pulse-count]').waitFor({ state: 'hidden' });
      }
      await page.keyboard.press('Escape');
      await notifications.waitFor({ state: 'hidden' });
      assert.equal(await bell.evaluate(el => el === document.activeElement), true);
      await bell.click();
      await notifications.waitFor();
      await bell.click();
      await notifications.waitFor({ state: 'hidden' });
      await bell.click();
      await notifications.waitFor();
      await page.mouse.click(10, 200);
      await notifications.waitFor({ state: 'hidden' });
    }
    const toolbarPage = await browser.newPage({ viewport: { width: 390, height: 750 }, locale: 'ru', hasTouch: true, isMobile: true });
    await toolbarPage.route('https://**/*', route => route.abort());
    await toolbarPage.goto(base + '/leveling');
    for (const width of [390, 320]) {
      await toolbarPage.setViewportSize({ width, height: 750 });
      for (const style of ['classic', 'dusk']) {
        await toolbarPage.locator('.topbar [data-layout-choice]').selectOption(style, { force: true });
        const layout = await toolbarPage.locator('.topbar').evaluate(top => {
          const controls = [...top.querySelectorAll('.tb-burger, .tb-guild, .tb-search, .pulse-bell, .layout-choice, .mascot-launch, .tb-theme, .tb-user > summary')];
          const boxes = controls.map(control => control.getBoundingClientRect()).filter(box => box.width);
          return {
            widths: boxes.map(box => box.width),
            fits: boxes.every((box, index) => box.left >= 0 && box.right <= innerWidth &&
              (index === 0 || box.left > boxes[index - 1].right)),
            sameShape: getComputedStyle(top.querySelector('.tb-search')).borderRadius === getComputedStyle(top.querySelector('.pulse-bell')).borderRadius
          };
        });
        assert(layout.fits && layout.sameShape && layout.widths.every(size => size === 40), 'toolbar controls fit without touching');
      }
    }
    await toolbarPage.goto(base + '/calendar?month=2026-12');
    await toolbarPage.getByRole('heading', { name: 'Календарь', exact: true }).waitFor();
    assert.equal(await toolbarPage.locator('.calendar-day').count(), 31);
    assert(await toolbarPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'calendar fits at 320px');
    await toolbarPage.getByRole('link', { name: 'Следующий месяц' }).click();
    await toolbarPage.waitForURL('**/calendar?month=2027-01');
    await toolbarPage.close();
    const pickerPage = await browser.newPage({ viewport: { width: 320, height: 750 }, locale: 'ru', hasTouch: true, isMobile: true });
    await pickerPage.route('https://**/*', route => route.abort());
    await pickerPage.goto(new URL('/dashboard', base).href);
    const pickerTools = pickerPage.locator('.picker-tools');
    const design = pickerTools.locator('[data-layout-choice]');
    for (const style of ['classic', 'dusk']) {
      await design.selectOption(style);
      await pickerPage.locator('html[data-layout="' + style + '"]').waitFor();
      const bounds = await Promise.all(['select', '.lang-fab', '.theme-fab'].map(selector => pickerTools.locator(selector).boundingBox()));
      assert(bounds.every(rect => rect && rect.x >= 0 && rect.x + rect.width <= 320), 'server picker controls fit the viewport');
      for (let i = 0; i < bounds.length; i++) for (let j = i + 1; j < bounds.length; j++) {
        const a = bounds[i], b = bounds[j];
        assert(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
          'server picker controls do not overlap');
      }
      assert(bounds.every(rect => Math.abs(rect.y - bounds[0].y) <= 1), 'controls stay in one row at 320px');
      const title = await pickerPage.locator('.guild-picker h1').boundingBox();
      assert(title.y >= Math.max(...bounds.map(rect => rect.y + rect.height)), 'title is below the toolbar');
    }
    await pickerTools.getByRole('button', { name: 'Сменить тему' }).click();
    assert.equal(await pickerPage.locator('html').getAttribute('data-theme'), 'light');
    await pickerPage.close();
    await mobile.goto(base + '/pulse?tab=errors&level=bad');
    await mobile.locator('#diagnostics').waitFor();
    const refreshed = mobile.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/pulse?'));
    await mobile.locator('button[value="refresh"]').click();
    assert.equal((await refreshed).status(), 200);
    await mobile.waitForURL(base + '/pulse?tab=errors&level=bad', { waitUntil: 'load' });
    await mobile.locator('#diagnostics').waitFor();
    if (await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('Pulse mobile overflow');
    const delivery = require('../bot/modules/automodDelivery');
    await delivery.failed(G, C, 'words', 'perm');
    await mobile.goto(base + '/automod/check#delete-failures');
    const deletionFailures = mobile.locator('#delete-failures');
    await deletionFailures.getByText('Проверьте права бота в канале.').waitFor();
    assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'automod checks fit on mobile');
    await delivery.recovered(G, C);
    await mobile.reload();
    assert.equal(await deletionFailures.count(), 0, 'successful deletion clears the channel warning');
    await mobile.goto(base + '/giveaways');
    await mobile.locator('#gw-channel').selectOption(C, { force: true });
    await mobile.locator('#gw-prize').fill('Browser prize');
    await mobile.getByRole('button', { name: 'Предпросмотр', exact: true }).click();
    await mobile.getByText('Предпросмотр публикации').waitFor();
    assert.equal(published, 0);
    await mobile.getByRole('button', { name: 'Сохранить черновик' }).click();
    await mobile.getByRole('heading', { name: 'Черновики и запланированные розыгрыши' }).waitFor();
    await mobile.getByRole('button', { name: 'Опубликовать в Discord', exact: true }).click();
    await mobile.locator('.gw-title').getByText('Browser prize').waitFor();
    assert.equal(published, 1);
    await mobile.getByText('Повторить розыгрыш', { exact: true }).click();
    assert.equal(await mobile.locator('#gw-prize').inputValue(), 'Browser prize');
    await mobile.locator('#gw-start').fill(new Date(Date.now() + 3600000).toISOString().slice(0, 16));
    await mobile.getByRole('button', { name: 'Запланировать публикацию' }).click();
    await mobile.locator('#giveaway-plans .gw-item').filter({ hasText: 'Запланирован' }).waitFor();
    assert.equal((await db.GuildRecord.findAll({ where: { guildId: G, kind: 'giveaway_plan' } })).filter((row) => row.value.state === 'scheduled').length, 1);
    assert.equal(published, 1);
    console.log('Browser: settings, contextual Dusk and feedback, touch and keyboard activation in drawers, mobile giveaway workflow');
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; }).finally(async () => {
  await db.sequelize.close();
  fs.rmSync(dir, { force: true, recursive: true });
});
