(() => {
  const panel = document.getElementById('pulse-notifications');
  const opener = document.querySelector('[data-pulse-open]');
  if (!opener || !panel) return;
  const pulseUrl = opener.dataset.pulseUrl;
  if (typeof panel.showPopover !== 'function') {
    opener.addEventListener('click', () => { location.href = pulseUrl; });
    return;
  }
  const list = panel.querySelector('[data-pulse-list]');
  const status = panel.querySelector('[data-pulse-status]');
  const readAll = panel.querySelector('[data-pulse-all]');
  const filters = [...panel.querySelectorAll('[data-pulse-filter]')];
  const count = opener.querySelector('[data-pulse-count]');
  const feedUrl = new URL(pulseUrl + '/feed', location.href);
  const isOpen = () => panel.matches(':popover-open');
  let pending = false;
  let unread = Number(count.textContent) || 0;
  let view = 'all';

  function position() {
    const rect = opener.getBoundingClientRect();
    const compact = matchMedia('(max-width: 560px)').matches;
    const width = Math.min(436, innerWidth - 24);
    const left = compact ? (innerWidth - width) / 2 : Math.max(12, Math.min(rect.right - width, innerWidth - width - 12));
    panel.style.setProperty('--pulse-left', left + 'px');
    panel.style.setProperty('--pulse-top', rect.bottom + 10 + 'px');
  }

  async function load(fields, nextView = view) {
    if (pending) return;
    pending = true;
    const restoreFocus = list.contains(document.activeElement) || document.activeElement === readAll;
    const scrollTop = list.scrollTop;
    list.setAttribute('aria-busy', 'true');
    status.textContent = fields || list.firstElementChild ? '' : 'Загружаем уведомления…';
    try {
      const url = new URL(feedUrl);
      if (nextView === 'unread') url.searchParams.set('view', 'unread');
      const response = await fetch(url, fields ? { method: 'POST', body: new URLSearchParams(fields) } : {});
      if (!response.ok || response.redirected) throw new Error('Notification request failed');
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const feed = doc.querySelector('[data-pulse-feed]');
      if (!feed) throw new Error('Notification feed missing');
      unread = Number(feed.dataset.unread) || 0;
      count.textContent = unread > 99 ? '99+' : unread;
      count.hidden = !unread;
      view = nextView;
      for (const filter of filters) filter.setAttribute('aria-pressed', String(filter.dataset.pulseFilter === view));
      list.replaceChildren(feed);
      list.scrollTop = fields ? scrollTop : 0;
      if (restoreFocus && isOpen()) list.focus({ preventScroll: true });
      status.textContent = '';
    } catch {
      status.textContent = 'Не удалось обновить уведомления. Попробуйте ещё раз.';
    } finally {
      pending = false;
      readAll.disabled = !unread || !list.firstElementChild;
      list.removeAttribute('aria-busy');
    }
  }

  function closePanel() {
    panel.hidePopover();
    opener.focus({ preventScroll: true });
  }
  opener.setAttribute('aria-haspopup', 'dialog');
  opener.setAttribute('aria-controls', panel.id);
  opener.setAttribute('aria-expanded', 'false');
  panel.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    position();
    load();
  });
  panel.addEventListener('toggle', () => opener.setAttribute('aria-expanded', String(isOpen())));
  panel.querySelector('[data-pulse-close]').addEventListener('click', closePanel);
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closePanel();
  });
  window.addEventListener('resize', () => { if (isOpen()) position(); });
  for (const filter of filters) filter.addEventListener('click', () => load(null, filter.dataset.pulseFilter));
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-pulse-read]');
    if (button) load({ action: 'read', id: button.dataset.pulseRead });
  });
  readAll.addEventListener('click', () => load({ action: 'all' }));
})();
