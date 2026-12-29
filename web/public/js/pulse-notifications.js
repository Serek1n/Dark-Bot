(() => {
  const dialog = document.getElementById('pulse-notifications');
  const opener = document.querySelector('[data-pulse-open]');
  if (!opener || typeof dialog?.showModal !== 'function') return;
  const close = dialog.querySelector('[data-pulse-close]');
  const list = dialog.querySelector('[data-pulse-list]');
  const status = dialog.querySelector('[data-pulse-status]');
  const readAll = dialog.querySelector('[data-pulse-all]');
  const count = opener.querySelector('[data-pulse-count]');
  const feedUrl = opener.href + '/feed';
  let pending = false;
  let unread = Number(count.textContent) || 0;

  async function load(fields) {
    if (pending) return;
    pending = true;
    const restoreFocus = list.contains(document.activeElement) || document.activeElement === readAll;
    const scrollTop = list.scrollTop;
    list.setAttribute('aria-busy', 'true');
    status.textContent = fields ? '' : 'Загружаем уведомления…';
    try {
      const response = await fetch(feedUrl, fields ? { method: 'POST', body: new URLSearchParams(fields) } : {});
      if (!response.ok || response.redirected) throw new Error('Notification request failed');
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const feed = doc.querySelector('[data-pulse-feed]');
      if (!feed) throw new Error('Notification feed missing');
      unread = Number(feed.dataset.unread) || 0;
      count.textContent = unread;
      count.hidden = !unread;
      list.replaceChildren(feed);
      list.scrollTop = fields ? scrollTop : 0;
      if (restoreFocus && dialog.open) list.focus({ preventScroll: true });
      status.textContent = '';
    } catch {
      status.textContent = 'Не удалось обновить уведомления. Попробуйте ещё раз.';
    } finally {
      pending = false;
      readAll.disabled = !unread || !list.firstElementChild;
      list.removeAttribute('aria-busy');
    }
  }

  opener.setAttribute('aria-haspopup', 'dialog');
  opener.setAttribute('aria-controls', dialog.id);
  opener.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    dialog.showModal();
    load();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-pulse-read]');
    if (button) load({ action: 'read', id: button.dataset.pulseRead });
  });
  readAll.addEventListener('click', () => load({ action: 'all' }));
})();
