// The payment window of /wallet and /support-pack (markup: web/views/partials/checkout.ejs). «Оплатить» on a tariff opens
// it instead of reloading the page: what is bought, for whom, how, the total and the email for the receipt; one button
// makes the order (fetch with Accept: application/json, see web/checkout.js) and goes straight to the provider's page.
// Without JavaScript the tariff forms post as before and the page shows the link to the payment form.
(function () {
  var tpl = document.getElementById('coTpl');
  if (!tpl || !window.fetch || !window.URLSearchParams) return;
  var closeOpen = null;

  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form || !form.matches || !form.matches('form[data-checkout]')) return;
    e.preventDefault();
    show(form);
  });

  function from(form, k) { var el = form.querySelector('[data-co-src="' + k + '"]'); return el ? el.textContent.trim() : ''; }

  function show(form) {
    if (closeOpen) closeOpen();
    var opener = document.activeElement;
    var root = tpl.content.firstElementChild.cloneNode(true);
    ['title', 'sub', 'note', 'price'].forEach(function (k) {
      Array.prototype.forEach.call(root.querySelectorAll('[data-co="' + k + '"]'), function (el) { el.textContent = from(form, k); if (k !== 'price') el.hidden = !el.textContent; });
    });
    var panel = root.querySelector('.co-panel'), f = root.querySelector('.co-form'), email = root.querySelector('#coEmail');
    var err = root.querySelector('.co-err'), pay = root.querySelector('.co-pay'), wait = root.querySelector('.co-wait'), go = root.querySelector('.co-go');
    var said = function (k) { return root.querySelector('[data-text="' + k + '"]').textContent.trim(); };
    var busy = false;

    document.body.appendChild(root);
    // the funnel on /platform «Платежи»: the window was opened (a counter only); a failure here never stops paying
    try { fetch('/wallet/checkout-open', { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(function () {}); } catch (e) { /* old browser */ }
    var restore = window.darkFocus ? window.darkFocus.inertOthers(root) : function () {};
    requestAnimationFrame(function () { root.classList.add('in'); });
    (email.value ? pay : email).focus();

    function close() {
      if (busy || closeOpen !== close) return;
      closeOpen = null;
      restore(); root.remove(); document.removeEventListener('keydown', key, true);
      if (opener && opener.focus && document.contains(opener)) opener.focus();
    }
    function key(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (window.darkFocus) window.darkFocus.trapTab(panel, e);
    }
    closeOpen = close;
    document.addEventListener('keydown', key, true);
    root.addEventListener('mousedown', function (e) { if (e.target === root) close(); });
    root.querySelector('.co-x').addEventListener('click', close);

    function setBusy(on) {
      busy = on; pay.disabled = on; pay.classList.toggle('is-busy', on);
      if (on) pay.setAttribute('aria-busy', 'true'); else pay.removeAttribute('aria-busy');
    }
    function fail(text, field) {
      err.textContent = text; err.hidden = false;
      if (field === 'email') { email.setAttribute('aria-invalid', 'true'); email.focus(); } else email.removeAttribute('aria-invalid');
    }
    email.addEventListener('input', function () { if (email.getAttribute('aria-invalid')) { email.removeAttribute('aria-invalid'); err.hidden = true; } });

    f.addEventListener('submit', function (e) {
      e.preventDefault();
      if (busy) return;
      var address = email.value.trim();
      if (!address || !email.checkValidity()) { fail(said('email'), 'email'); return; }
      err.hidden = true; email.removeAttribute('aria-invalid');
      setBusy(true);
      var body = new URLSearchParams(new FormData(form)); body.set('email', address);
      fetch(form.action, { method: 'POST', body: body, credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json().catch(function () { return { error: said('net') }; }); })
        .then(function (d) {
          if (d && d.payUrl && /^https:\/\//.test(d.payUrl)) {
            // the order is made: on to the provider's page (a link too, in case the browser holds the move back)
            f.hidden = true; wait.hidden = false; go.href = d.payUrl;
            busy = false; go.focus();
            window.location.assign(d.payUrl);
            return;
          }
          setBusy(false); fail((d && d.error) || said('net'), d && d.field);
        }, function () { setBusy(false); fail(said('net')); });
    });
  }
})();
