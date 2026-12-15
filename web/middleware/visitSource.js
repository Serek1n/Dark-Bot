// Where a visitor came from, for the payment funnel (/platform «Платежи») and the referral program (bot/modules/referrals.js).
// The FIRST source is kept for 30 days in a cookie — no database row for an anonymous visit, and nothing about the person:
//   ?utm_source=x → "utm:x"; ?ref=<Discord ID> → "ref" (and the inviter in the cookie dk_ref); a link from another site →
//   "site:<host>"; nothing → no cookie (an order counts it as "direct").
const COOKIE_SRC = 'dk_src';
const COOKIE_REF = 'dk_ref';
const MAX_AGE = 30 * 86400 * 1000;

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    const k = part.slice(0, i).trim(); if (k !== COOKIE_SRC && k !== COOKIE_REF) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* a broken value: ignored */ }
  }
  return out;
}
const clean = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40);
const isId = (v) => /^\d{17,20}$/.test(String(v || ''));

/** The source of this visit from the address and the Referer, or null. */
function sourceOf(req) {
  const utm = clean(req.query?.utm_source);
  if (utm) return `utm:${utm}`;
  if (isId(req.query?.ref)) return 'ref';
  const from = req.get('referer');
  if (from) {
    try {
      const host = new URL(from).host.toLowerCase();
      const own = String(req.get('host') || '').toLowerCase();
      let site = ''; try { site = new URL(process.env.WEB_BASE_URL).host.toLowerCase(); } catch { /* no address */ }
      if (host && host !== own && host !== site) return `site:${clean(host.replace(/^www\./, ''))}`.slice(0, 48);
    } catch { /* not an address */ }
  }
  return null;
}

function visitSource(req, res, next) {
  const have = cookies(req);
  req.visitSource = have[COOKIE_SRC] || null;
  req.visitRef = isId(have[COOKIE_REF]) ? have[COOKIE_REF] : null;
  if (req.method === 'GET') {
    const opts = { maxAge: MAX_AGE, httpOnly: true, sameSite: 'lax', secure: /^https:/.test(String(process.env.WEB_BASE_URL || '')), path: '/' };
    if (!req.visitSource) {
      const src = sourceOf(req);
      if (src) { res.cookie(COOKIE_SRC, src, opts); req.visitSource = src; }
    }
    // the inviter: the first invitation link wins, and only until the person signs in (then it is written or dropped)
    if (!req.visitRef && isId(req.query?.ref) && !req.user) { res.cookie(COOKIE_REF, String(req.query.ref), opts); req.visitRef = String(req.query.ref); }
  }
  next();
}

/** The source as an order keeps it: the visit's, or "direct". */
const orderSource = (req) => (req.visitSource && /^(utm:|site:)?[a-z0-9._:-]{1,48}$/.test(req.visitSource) ? req.visitSource : 'direct').slice(0, 48);

module.exports = { visitSource, orderSource, sourceOf, COOKIE_REF, cookies };
