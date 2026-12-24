const { rateLimit } = require('../middleware/rateLimit');
const { requireProviderManager } = require('./aiProviderAccess');
const { ProviderError } = require('../../bot/modules/providers');

const failures = {
  credentials: 'Сохраните читаемый API-ключ для этого сервера и повторите проверку.',
  budget: 'Суточного лимита ключа не хватает для проверки подключения.',
  'request-budget': 'Суточный лимит запросов исчерпан.',
  busy: 'Проверка изображений занята. Повторите попытку позже.',
  timeout: 'Поставщик ИИ не ответил вовремя. Повторите попытку позже.',
  network: 'Не удалось соединиться с поставщиком ИИ. Проверьте доступность API.',
  response: 'Поставщик вернул ответ в неподдерживаемом формате.',
  classification: 'Модель ответила, но результат не подходит для модерации. Проверьте выбранную модель.',
  'deepseek-model': 'Укажите ID модели DeepSeek, например deepseek-v4-flash. DeepSeek — название поставщика.',
  empty: 'Поставщик ответил, но модель вернула пустой результат.',
  400: 'Поставщик отклонил запрос (HTTP 400). Проверьте ID модели и её совместимость с этим разделом.',
  401: 'Поставщик отклонил API-ключ (HTTP 401). Проверьте ключ и выбранного поставщика.',
  402: 'Поставщик запросил оплату (HTTP 402). Проверьте баланс в аккаунте поставщика.',
  403: 'Поставщик запретил запрос (HTTP 403). Проверьте права ключа и доступ к модели.',
  404: 'Поставщик не нашёл модель или ресурс (HTTP 404). Проверьте ID модели.',
  429: 'Поставщик ограничил запросы (HTTP 429). Проверьте квоту поставщика или повторите попытку позже.',
  unavailable: 'Поставщик ИИ временно недоступен. Повторите попытку позже.'
};
const genericFailure = 'ИИ-проверка не прошла. Проверьте сохранённый ключ, модель и остаток суточного лимита.';

function probeHandlers(probe, page, anchor = '') {
  return [
    requireProviderManager,
    rateLimit({ windowMs: 60_000, max: 3, key: (req) => req.params.guildId }),
    async (req, res) => {
      try {
        if (await probe(req.params.guildId)) return res.redirect(`/dashboard/${req.params.guildId}/${page}?aitested=1${anchor}`);
      } catch (error) {
        // The provider may include credentials or submitted text in raw errors.
        const status = error instanceof ProviderError ? error.providerStatus : null;
        const code = status >= 500 ? 'unavailable' : (status ?? (error instanceof ProviderError ? error.code : null));
        if (Object.hasOwn(failures, code)) return res.status(400).render('error', { message: failures[code] });
      }
      return res.status(400).render('error', { message: genericFailure });
    }
  ];
}

module.exports = { probeHandlers };
