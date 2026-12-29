// Search and shortcuts only expose content already rendered for this viewer.
(function () {
  const filter = document.querySelector('[data-module-filter], [data-server-filter]');
  if (filter) {
    const modules = filter.hasAttribute('data-module-filter');
    const rows = Array.from(document.querySelectorAll(modules ? '.mods-group > .mods-row' : '.guild-list > .guild-card'));
    const count = document.querySelector('[data-module-count]');
    const normalize = value => value.toLowerCase().replace(/ё/g, 'е').trim();
    const names = rows.map(row => normalize(row.querySelector(modules ? '.mods-main' : '.name')?.textContent || row.textContent));
    function update() {
      const query = normalize(filter.value);
      let shown = 0;
      rows.forEach((row, i) => {
        const match = names[i].includes(query);
        row.classList.toggle('dusk-excluded', !match);
        if (match) shown++;
      });
      count.textContent = shown + ' / ' + rows.length;
    }
    filter.addEventListener('input', update);
    update();
  }

  const header = document.querySelector('#main > .page-header');
  if (!header || filter || document.querySelector('#main > .jump')) return;
  const sections = Array.from(document.querySelectorAll('#main > .card > h2, #main > form > .card > h2'))
    .filter(h => !h.closest('[hidden], .drawer, dialog') && h.getClientRects().length);
  if (sections.length < 3) return;
  const nav = document.createElement('nav');
  nav.className = 'dusk-index';
  nav.setAttribute('aria-label', 'На этой странице');
  sections.forEach((heading, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = heading.firstChild?.textContent.trim() || heading.textContent.trim();
    button.addEventListener('click', () => {
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    });
    button.dataset.number = String(index + 1).padStart(2, '0');
    nav.appendChild(button);
  });
  header.after(nav);
})();
