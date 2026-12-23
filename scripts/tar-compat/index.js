// Adapt the two tar 7 extraction calls used by sqlite3 and the native binary installers.
// tar 8 owns all parsing and filesystem operations. Remove once upstream uses its new API.
const tar = require('tar8');
const { Duplex } = require('node:stream');

function extract({ sync, ...options }) {
  if (sync) return tar.extractSync(options);
  if (options.file || options.input) return tar.extract(options);
  // node-gyp and @discordjs/node-pre-gyp pipe the compressed response into extract().
  // The write stream must finish only after tar has finished writing the files.
  return Duplex.from(async (input) => { await tar.extract({ ...options, input }); });
}

module.exports = { ...tar, extract, x: extract };
