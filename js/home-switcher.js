/* ============================================================
   Exile Cheats — home page game switcher (index.html #hero).
   One slide per game; the tabs under them switch, and the slides
   move on by themselves: the active tab's progress bar is a CSS
   animation, and when it ends the next game comes up. Pausing the
   animation (hover, keyboard focus, a hidden browser tab) pauses the
   rotation; with reduced motion there is no animation, so nothing
   moves on its own. Without this script the first game shows alone.
   ============================================================ */
(function () {
  var hero = document.getElementById('hero');
  if (!hero) return;
  var slides = Array.prototype.slice.call(hero.querySelectorAll('.hs-slide'));
  var tabs = Array.prototype.slice.call(hero.querySelectorAll('.hs-tab'));
  if (slides.length < 2) return;
  var current = 0;

  hero.classList.add('hs-ready');   // the slides stack and fade (CSS); until now only the first showed

  function show(index, fromUser) {
    current = (index + slides.length) % slides.length;
    slides.forEach(function (slide, i) {
      var on = i === current;
      slide.hidden = false;
      slide.classList.toggle('is-on', on);
      slide.setAttribute('aria-hidden', on ? 'false' : 'true');
      if (on) slide.removeAttribute('inert'); else slide.setAttribute('inert', '');
    });
    tabs.forEach(function (tab, i) {
      var on = i === current;
      tab.classList.toggle('is-on', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      // Restart the progress bar on the tab that is now on.
      var bar = tab.querySelector('.hs-progress');
      bar.classList.remove('is-running');
      if (on) { void bar.offsetWidth; bar.classList.add('is-running'); }
    });
    // Someone chose a game: stop moving on by themselves until they leave the hero.
    if (fromUser) hero.classList.add('is-chosen');
  }

  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () { show(i, true); });
    tab.querySelector('.hs-progress').addEventListener('animationend', function () {
      if (i === current && !hero.classList.contains('is-chosen')) show(current + 1, false);
    });
  });

  // Arrow keys move along the tabs, as tab lists do.
  hero.querySelector('.hs-tabs').addEventListener('keydown', function (e) {
    var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    show(current + step, true);
    tabs[current].focus();
  });

  // Pause while the pointer or keyboard focus is on the hero, or the browser tab is hidden.
  function pause(on) { hero.classList.toggle('is-paused', on); }
  hero.addEventListener('mouseenter', function () { pause(true); });
  hero.addEventListener('mouseleave', function () { pause(false); hero.classList.remove('is-chosen'); show(current, false); });
  hero.addEventListener('focusin', function () { pause(true); });
  hero.addEventListener('focusout', function (e) { if (!hero.contains(e.relatedTarget)) pause(false); });
  document.addEventListener('visibilitychange', function () { pause(document.hidden || hero.matches(':hover')); });

  show(0, false);
})();
