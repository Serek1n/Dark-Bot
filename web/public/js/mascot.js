(() => {
  const root = document.querySelector('[data-mascot]');
  if (!root) return;
  const dialog = root.querySelector('dialog');
  const launch = root.querySelector('[data-mascot-open]');
  const close = root.querySelector('[data-mascot-close]');
  const form = root.querySelector('form');
  const input = form.elements.question;
  const submit = form.querySelector('button');
  const answer = root.querySelector('[data-mascot-answer]');
  const topics = root.querySelector('[data-mascot-topics]');
  const inspect = root.querySelector('[data-mascot-inspect]');
  let pending = null;
  let previous = null;

  launch.addEventListener('click', () => {
    dialog.showModal();
    close.focus();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    pending?.abort();
    launch.focus();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  answer.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (link.pathname === location.pathname && link.hash.startsWith('#find=')) dialog.close();
  });

  function showArticle(article, parent = answer) {
    const title = document.createElement('h3');
    title.textContent = article.title;
    const body = document.createElement('p');
    article.body.split('`').forEach((part, index) => {
      if (index % 2 === 0) body.append(part);
      else {
        const code = document.createElement('code');
        code.textContent = part;
        body.append(code);
      }
    });
    parent.append(title, body);
  }

  function showTopics(entries) {
    topics.replaceChildren(...entries.map(({ slug, title }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.topic = slug;
      button.textContent = title;
      return button;
    }));
  }

  function showContext(context, parent = answer) {
    if (!context) return;
    const { detail, href, at } = context;
    if (detail) {
      const status = document.createElement('p');
      status.textContent = detail + (at ? ' · ' + new Date(at).toLocaleString(document.documentElement.lang) : '');
      parent.append(status);
    }
    const link = document.createElement('a');
    link.className = 'mascot-answer-link';
    link.href = href;
    link.textContent = 'Открыть настройки модуля';
    parent.append(link);
  }

  function showDiagnostics({ at, stale, total, findings, href }) {
    const status = document.createElement('p');
    if (!at) status.textContent = 'Для этого сервера ещё нет результатов проверки.';
    else if (stale) status.textContent = 'Показаны данные последней проверки.';
    else if (!total) status.textContent = 'В этом разделе нет зарегистрированных проблем.';
    if (at) status.append((status.textContent ? ' · ' : '') + new Date(at).toLocaleString(document.documentElement.lang));
    answer.append(status);
    if (findings.length) {
      const list = document.createElement('ul');
      for (const { text, steps } of findings) {
        const item = document.createElement('li');
        item.textContent = [text, steps].filter(Boolean).join(' ');
        list.append(item);
      }
      answer.append(list);
    }
    const link = document.createElement('a');
    link.className = 'mascot-answer-link';
    link.href = href;
    link.textContent = 'Открыть раздел в «Пульсе»';
    answer.append(link);
  }

  inspect?.addEventListener('click', () => ask({ inspect: 'section' }));

  async function ask(fields) {
    if (pending) return;
    const controller = new AbortController();
    pending = controller;
    dialog.dataset.thinking = 'true';
    submit.disabled = true;
    answer.hidden = false;
    answer.textContent = 'Ищу ответ…';
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        body: new URLSearchParams({ page: form.dataset.page, previous: previous?.slug || '', previousSetting: previous?.setting || '', ...fields }),
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (response.status === 429) {
        answer.textContent = 'Слишком много вопросов. Попробуйте через минуту.';
        return;
      }
      if (!response.ok || response.redirected) throw new Error('Assistant request failed');
      const result = await response.json();
      answer.replaceChildren();
      if (result.article) {
        previous = { slug: result.article.slug, setting: result.article.setting };
        showArticle(result.article);
      } else {
        previous = null;
        answer.textContent = 'Не нашёл точного ответа. Уточните вопрос или выберите тему.';
      }
      showContext(result.context);
      for (const { href, label } of result.settingsLinks || []) {
        const link = document.createElement('a');
        link.className = 'mascot-answer-link';
        link.href = href;
        link.textContent = label;
        answer.append(link);
      }
      if (result.diagnostics) showDiagnostics(result.diagnostics);
      for (const { article, context } of result.sections || []) {
        const section = document.createElement('section');
        section.className = 'mascot-answer-section';
        showArticle(article, section);
        showContext(context, section);
        answer.append(section);
      }
      if (!result.diagnostics) showTopics(result.topics);
      if (result.canVote) {
        const controls = document.createElement('div');
        controls.className = 'mascot-topics';
        for (const [vote, label] of [['1', 'Помогло'], ['-1', 'Не помогло']]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.addEventListener('click', async () => {
            controls.querySelectorAll('button').forEach((item) => { item.disabled = true; });
            try {
              const response = await fetch(form.action, { method: 'POST',
                body: new URLSearchParams({ topic: result.article.slug, vote }),
                headers: { Accept: 'application/json' } });
              if (!response.ok || response.redirected) throw new Error('Feedback failed');
              controls.textContent = 'Спасибо! Оценка учтена.';
            } catch {
              controls.querySelectorAll('button').forEach((item) => { item.disabled = false; });
            }
          });
          controls.append(button);
        }
        answer.append(controls);
      }
    } catch (error) {
      if (error.name === 'AbortError') answer.hidden = true;
      else answer.textContent = 'Не удалось открыть справку. Повторите попытку.';
    } finally {
      pending = null;
      submit.disabled = false;
      delete dialog.dataset.thinking;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const question = input.value.trim();
    if (question) ask({ question });
    else input.focus();
  });
  topics.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-topic]');
    if (button) ask({ topic: button.dataset.topic });
  });
})();
