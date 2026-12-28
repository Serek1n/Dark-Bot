const { join } = require('node:path');
const { create } = require('../utils/modelThread');
const { run } = require('../utils/renderQueue');
const { registerStopHook } = require('../utils/scheduler');

const worker = create({ file: join(__dirname, 'designPreviewWorker.js'), memoryMb: 256, idleMs: 60_000, jobMs: 30_000 });

function renderPreview(kind, look, layout) {
  return run(async () => {
    registerStopHook('design-previews', worker.stop);
    return Buffer.from(await worker.run({ kind, look, layout }));
  });
}

module.exports = { renderPreview };
