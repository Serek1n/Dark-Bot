// A model file that is not shipped with the bot: downloaded once (from Hugging Face or a mirror) into data/models,
// checked by its size and SHA-256, and only then put in place — a cut or replaced download is never used.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('./logger');

const modelsDir = () => process.env.IMAGE_MOD_MODELS_DIR || path.join(__dirname, '..', '..', 'data', 'models');

/** model: { file, sha256, bytes, url, mirror: () => string|undefined, name } */
function create(model) {
  const file = () => path.join(modelsDir(), model.file);
  const state = { download: null, lastError: null, failedAt: 0 }; // download: null | 'running' | 'done'
  const RETRY_MS = 10 * 60_000; // after a failed download the next try waits (every picture would ask again)
  let downloading = null;

  const ready = () => { try { return fs.statSync(file()).size === model.bytes; } catch { return false; } };
  const status = () => ({ ready: ready(), downloading: state.download === 'running', lastError: state.lastError });

  function ensure() {
    if (ready()) return Promise.resolve(file());
    if (downloading) return downloading;
    if (state.failedAt && Date.now() - state.failedAt < RETRY_MS) return Promise.reject(Object.assign(new Error(state.lastError), { code: 'ELOCAL' }));
    downloading = (async () => {
      state.download = 'running';
      const axios = require('axios');
      fs.mkdirSync(modelsDir(), { recursive: true });
      const part = file() + '.part';
      try {
        const res = await axios.get(model.mirror?.() || model.url, { responseType: 'stream', timeout: 60_000, maxContentLength: model.bytes + 1024, maxRedirects: 5 });
        const hash = crypto.createHash('sha256'); let size = 0;
        await new Promise((resolve, reject) => {
          const out = fs.createWriteStream(part);
          res.data.on('data', (c) => { size += c.length; hash.update(c); if (size > model.bytes) res.data.destroy(new Error('файл модели больше ожидаемого')); });
          res.data.on('error', reject); out.on('error', reject); out.on('finish', resolve);
          res.data.pipe(out);
        });
        if (hash.digest('hex') !== model.sha256 || size !== model.bytes) throw new Error('файл модели не совпал с ожидаемым (контрольная сумма)');
        fs.renameSync(part, file());
        state.download = 'done'; state.lastError = null; state.failedAt = 0;
        logger.info(`AI model downloaded: ${model.name}`);
        return file();
      } catch (err) {
        fs.rmSync(part, { force: true });
        state.download = null; state.failedAt = Date.now();
        state.lastError = `не удалось скачать модель ${model.name}: ${err?.response?.status ? `ответ ${err.response.status}` : err.message}`;
        logger.warn(`AI model download failed (${model.file}): ${err?.response?.status ? 'HTTP ' + err.response.status : err.message}`);
        throw Object.assign(new Error(state.lastError), { code: 'ELOCAL' });
      } finally { downloading = null; }
    })();
    return downloading;
  }

  return { file, ready, status, ensure, state };
}

module.exports = { create, modelsDir };
