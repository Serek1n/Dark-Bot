// A model file that is not shipped with the bot: downloaded once (from Hugging Face or a mirror) into data/models,
// checked by its size and SHA-256, and only then put in place — a cut or replaced download is never used.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const logger = require('./logger');

const modelsDir = () => process.env.IMAGE_MOD_MODELS_DIR || path.join(__dirname, '..', '..', 'data', 'models');
const modelCdn = (host) => host === 'huggingface.co' || /^(?:cdn-lfs(?:-[a-z0-9-]+)?\.(?:huggingface\.co|hf\.co)|[a-z0-9-]+\.xethub\.hf\.co)$/.test(host);

function restrictRedirect(source, target) {
  if (target.protocol !== 'https:' || target.auth) throw new Error('Unexpected model download redirect');
  const host = String(target.hostname || '').toLowerCase();
  const port = String(target.port || '443');
  if (host === source.hostname && port === (source.port || '443')) return;
  if (!modelCdn(source.hostname) || !modelCdn(host) || port !== '443') throw new Error('Unexpected model download redirect');
}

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
      const part = file() + '.part';
      try {
        fs.mkdirSync(modelsDir(), { recursive: true });
        const source = new URL(model.mirror?.() || model.url);
        const res = await axios.get(source.href, {
          responseType: 'stream', timeout: 60_000, maxContentLength: model.bytes + 1024, maxRedirects: 5,
          beforeRedirect: (target) => restrictRedirect(source, target)
        });
        const hash = crypto.createHash('sha256'); let size = 0;
        const verifyBytes = new Transform({ transform(chunk, encoding, done) {
          size += chunk.length;
          if (size > model.bytes) return done(new Error('файл модели больше ожидаемого'));
          hash.update(chunk);
          return done(null, chunk);
        } });
        await pipeline(res.data, verifyBytes, fs.createWriteStream(part));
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
