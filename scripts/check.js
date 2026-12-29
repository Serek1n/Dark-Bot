// One release check. Run every suite even after a failure, then report all failed steps.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { scripts } = require('../package.json');
const root = path.join(__dirname, '..');
const tests = scripts.test.split(' && ').map(command => {
  const match = /^node (test_harness\/[\w-]+\.js)$/.exec(command);
  if (!match) throw new Error('Unsupported npm test step: ' + command);
  return match[1];
});
const checks = [
  ['lint', path.join(path.dirname(require.resolve('eslint/package.json')), 'bin/eslint.js'), '.'],
  ['build', 'scripts/build.js'],
  ['translations', 'i18n/check.js'],
  ...tests.map(file => [file, file]),
  ['browser', 'test_harness/run_dashboard_browser.js']
];
const failed = [];
for (const [label, ...args] of checks) {
  console.log('\n> ' + label);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    failed.push(label);
    if (result.error) console.error(result.error.message);
    if (result.signal === 'SIGINT' || result.signal === 'SIGTERM') break;
  }
}
if (failed.length) {
  console.error('Failed steps: ' + failed.join(', '));
  process.exitCode = 1;
} else console.log('All release checks passed (' + checks.length + ' steps).');
