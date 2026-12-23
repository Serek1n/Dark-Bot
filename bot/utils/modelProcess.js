// Run existing worker modules in a separate Node process. Advanced IPC preserves typed arrays.
const { fork } = require('node:child_process');

function spawn(file, options) {
  const child = fork(__filename, [], {
    serialization: 'advanced', execArgv: ['--max-old-space-size=' + options.resourceLimits.maxOldGenerationSizeMb],
    stdio: ['ignore', 'inherit', 'inherit', 'ipc']
  });
  child.send({ file, options });
  child.postMessage = (data) => child.send({ data });
  child.terminate = async () => child.kill('SIGKILL');
  return child;
}
if (require.main === module) {
  let worker;
  process.on('disconnect', () => process.exit(0));
  process.on('message', (message) => {
    if (worker) return worker.postMessage(message.data);
    const { Worker } = require('node:worker_threads');
    worker = new Worker(message.file, message.options);
    worker.on('message', (data) => process.send(data));
    worker.on('exit', (code) => process.exit(code));
  });
}
module.exports = { spawn };
