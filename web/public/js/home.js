// The home page's motion: blocks rise in as they scroll into view, the real numbers count up once, the questions open
// smoothly and the header gets a backdrop after the first screen. Without this script the page is simply all shown,
// and with «reduce motion» in the system nothing moves.
(function () {
  'use strict';
  var root = document.documentElement;
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!still && 'IntersectionObserver' in window) root.classList.add('hm-js');

  function ready(fn) { if (document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }

  ready(function () {
    // header: a backdrop once the page is scrolled
    var top = document.querySelector('[data-hm-top]');
    if (top) {
      var onScroll = function () { top.classList.toggle('is-scrolled', window.scrollY > 8); };
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
    }

    // blocks rise in one after another inside their section
    var blocks = Array.prototype.slice.call(document.querySelectorAll('[data-reveal]'));
    if (root.classList.contains('hm-js')) {
      blocks.forEach(function (el) {
        var sibs = Array.prototype.filter.call(el.parentNode.children, function (x) { return x.hasAttribute('data-reveal'); });
        el.style.setProperty('--hm-d', Math.min(sibs.indexOf(el), 5) * 70 + 'ms');
      });
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
      blocks.forEach(function (el) { io.observe(el); });
    }

    // the real numbers of the first screen count up once
    var lang = root.getAttribute('lang') || 'ru';
    if (!still && window.requestAnimationFrame) {
      Array.prototype.forEach.call(document.querySelectorAll('[data-count]'), function (el) {
        var end = Number(el.getAttribute('data-count')) || 0; var t0 = null; var dur = 1100;
        if (end < 2) return;
        var step = function (t) {
          if (t0 === null) t0 = t;
          var k = Math.min(1, (t - t0) / dur); var eased = 1 - Math.pow(1 - k, 3);
          el.textContent = Math.round(end * eased).toLocaleString(lang);
          if (k < 1) window.requestAnimationFrame(step);
        };
        el.textContent = '0';
        window.setTimeout(function () { window.requestAnimationFrame(step); }, 450);
      });
    }

    // questions: the answer slides open and closed
    Array.prototype.forEach.call(document.querySelectorAll('.hm-faq details'), function (d) {
      var sum = d.querySelector('summary'); var body = d.querySelector('.hm-faq-a');
      if (!sum || !body || still || !body.animate) return;
      sum.addEventListener('click', function (ev) {
        ev.preventDefault();
        if (d.dataset.busy) return;
        d.dataset.busy = '1';
        if (!d.open) {
          d.open = true;
          var h = body.offsetHeight;
          body.animate([{ height: '0px', opacity: 0 }, { height: h + 'px', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.7,.2,1)' })
            .onfinish = function () { delete d.dataset.busy; };
        } else {
          var a = body.animate([{ height: body.offsetHeight + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 200, easing: 'ease-in' });
          a.onfinish = function () { d.open = false; delete d.dataset.busy; };
        }
      });
    });
  });
})();
