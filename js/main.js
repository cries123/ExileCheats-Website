/* ============================================================
   Exile Cheats — Home page only: the one entrance as the page
   opens, smooth scrolling to #anchors and the back-to-top button.
   The rest of the page doesn't animate on scroll: it is simply there.
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
  initIntro();
  initSmoothScroll();
  initBackToTop();
});

/* Elements marked data-intro in the top section fade up once, in page order.
   They are only hidden after this script runs, so without it (or with reduced
   motion) everything is simply visible. */
function initIntro() {
  const items = Array.from(document.querySelectorAll('[data-intro]'));
  if (!items.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  items.forEach((el, i) => {
    el.style.setProperty('--intro-delay', (0.08 + i * 0.09).toFixed(2) + 's');
    el.classList.add('intro-wait');
  });
  // Two frames so the hidden state is painted before the transition starts.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    items.forEach(el => el.classList.add('intro-play'));
  }));
}

// The menu and the FAQ accordion live in js/site.js, shared by every page.
function initSmoothScroll() {
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('a[href^="#"]').forEach(a => {
    a.addEventListener('click', e => {
      const id = a.getAttribute('href');
      if (id.length < 2) return;
      const target = document.querySelector(id);
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      history.replaceState(null, '', id);
    });
  });
}

function initBackToTop() {
  const button = document.getElementById('backToTop');
  if (!button) return;
  window.addEventListener('scroll', () => {
    button.classList.toggle('visible', window.scrollY > 600);
  }, { passive: true });
  button.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}
