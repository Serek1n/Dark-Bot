function fetchDirect(url, options, fetchImpl = globalThis.fetch) {
  return fetchImpl(url, { ...options, redirect: 'error' });
}

module.exports = { fetchDirect };
