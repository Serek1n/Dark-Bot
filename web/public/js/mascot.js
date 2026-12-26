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
  let pending = null;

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

  function showArticle(article) {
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
    answer.replaceChildren(title, body);
  }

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
        body: new URLSearchParams(fields),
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
      if (result.article) showArticle(result.article);
      else {
        answer.textContent = 'Не нашёл точного ответа. Уточните вопрос или выберите тему.';
        topics.replaceChildren(...result.topics.map(({ slug, title }) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.topic = slug;
          button.textContent = title;
          return button;
        }));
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
