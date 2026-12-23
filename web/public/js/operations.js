(() => {
  const preview = document.querySelector('[data-studio-preview]');
  const studio = preview.closest('form');
  const update = () => {
    const data = new FormData(studio);
    const traits = [...studio.querySelectorAll('input[type=range]')].filter(el => el.value !== '50')
      .map(el => el.name + ' ' + el.value + '/100').join(', ');
    const prompt = [data.get('persona'), traits, data.get('examples'), data.get('boundaries')]
      .filter(Boolean).join('\n').replaceAll('{{guildName}}', () => preview.dataset.studioPreview);
    preview.textContent = prompt + '\n≈ ' + Math.ceil(new TextEncoder().encode(prompt).length / 3) + ' tokens';
  };
  studio.addEventListener('input', update);
  update();
  const compare = document.querySelector('[data-compare]');
  if (!compare) return;
  compare.addEventListener('submit', async (event) => {
    event.preventDefault();
    const out = compare.querySelector('output');
    const btn = compare.querySelector('button');
    btn.disabled = true;
    out.textContent = '…';
    try {
      const response = await fetch(location.pathname, { method: 'POST', body: new URLSearchParams(new FormData(compare)) });
      if (!response.ok) throw new Error();
      const results = await response.json();
      out.replaceChildren(...results.map((r, i) => {
        const p = document.createElement('p');
        p.textContent = (i === 0 ? 'A · ' : 'B · ') + (r.ok ? r.text : 'Guard · ' + r.reason);
        return p;
      }));
    } catch { out.textContent = 'API unavailable'; }
    finally { btn.disabled = false; }
  });
})();
