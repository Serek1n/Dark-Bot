const fs = require('fs');
const path = require('path');
const { eventStep } = require('../utils/eventStep');

function loadEvents(client) {
  const eventsDir = path.join(__dirname, '..', 'events');

  // sorted: the order of readdir depends on the disk, and with it the order of the listeners of one event
  for (const file of fs.readdirSync(eventsDir).filter((f) => f.endsWith('.js')).sort()) {
    const loaded = require(path.join(eventsDir, file));
    // A file may export one event or a list of them (the log events live in one file).
    for (const event of Array.isArray(loaded) ? loaded : [loaded]) {
      const handle = (...args) => eventStep(`Discord event ${event.name} (${file})`, () => event.execute(...args, client));
      if (event.once) {
        client.once(event.name, handle);
      } else {
        client.on(event.name, handle);
      }
    }
  }
}

module.exports = { loadEvents };
