const { createScheduler } = require('../utils/scheduler');

const INTERVAL = 6 * 3600 * 1000;
const jobs = [
  ['meet', () => require('./meetPlanner').prune()],
  ['forum-board', (client) => require('./forumBoard').prune(client)],
  ['kudos', () => require('./kudos').prune()],
  ['inbound-hooks', () => require('./inboundHooks').prune()],
  ['api-keys', () => require('./apiKeys').sweep()],
  ['outbound-hooks', () => require('./outboundHooks').prune()]
];
let schedulers = [];

function startMaintenance(client) {
  if (schedulers.some((job) => job.running)) return;
  schedulers = jobs.map(([name, run]) => createScheduler({
    name: `prune-${name}`,
    nextDue: () => null,
    maxWaitMs: INTERVAL,
    run: () => run(client)
  }).start());
}

module.exports = { startMaintenance };
