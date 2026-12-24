// CSRF guard: a request that changes something must come from this very site.
// Browsers always send Origin (or at least Referer) on a form post, so a request with neither, with
// "Origin: null" or with a foreign address is refused. SameSite=Lax on the cookie is the second line of defence.
function csrfGuard(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const source = req.get('origin') || req.get('referer');
  if (source) {
    try {
      const { protocol, origin } = new URL(source);
      if (protocol === 'http:' || protocol === 'https:') {
        const requestOrigin = new URL(`${req.protocol}://${req.get('host')}`).origin;
        const panelOrigin = URL.parse(process.env.WEB_BASE_URL || '')?.origin;
        // The configured address also covers a reverse proxy that rewrites the host or port.
        if (origin === requestOrigin || origin === panelOrigin) return next();
      }
    } catch (_) { /* unreadable address: refuse below */ }
  }
  return res.status(403).render('error', { message: 'Запрос отклонён: он не похож на отправленный с этого сайта. Обновите страницу и повторите.' });
}

module.exports = { csrfGuard };
