const windows = new Map();
const counters = Object.create(null);

function increment(name, amount = 1) {
  counters[name] = (counters[name] || 0) + amount;
}

function time(name, value) {
  if (!Number.isFinite(value) || value < 0) return;
  let window = windows.get(name);
  if (!window) {
    window = { values: [], cursor: 0 };
    windows.set(name, window);
  }
  window.values[window.cursor] = value;
  window.cursor = (window.cursor + 1) % 512;
}

function snapshot() {
  const output = { ...counters };
  for (const [name, { values }] of windows) {
    const sorted = [...values].sort((a, b) => a - b);
    output[name + '_samples'] = sorted.length;
    for (const [label, quantile] of [['p50', .5], ['p95', .95]]) {
      output[name + '_' + label + '_ms'] = Math.round(sorted[Math.ceil(sorted.length * quantile) - 1]);
    }
  }
  return output;
}

module.exports = { increment, time, snapshot };
