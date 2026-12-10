/* ============================================================
   Exile Cheats — behaviour shared by every public page:
   the top menu, the FAQ accordion and the live chat button.
   ============================================================ */
(function () {
  // Where this script was loaded from (a /v/<hash>/ copy after the build): chat.js and
  // chat.css are fetched from the same place, so they match this version of the site.
  var scriptUrl = document.currentScript && document.currentScript.src;

  // ---- Menu buttons: "Log in / Sign up", or the member's name once signed in ----
  // forum-data.js leaves the name in this browser; pages that never load it read it here.
  var paintMenu = function () {
    var name = null;
    try { name = localStorage.getItem('exile:menuUser'); } catch (e) { /* storage is blocked */ }
    document.querySelectorAll('[data-auth]').forEach(function (el) {
      el.hidden = (el.getAttribute('data-auth') === 'in') !== !!name;
    });
    document.querySelectorAll('[data-user-name]').forEach(function (el) {
      el.textContent = name || 'Dashboard';
    });
  };
  paintMenu();
  window.addEventListener('exile:menu', paintMenu);
  window.addEventListener('storage', paintMenu);

  // ---- Header: transparent over the Home hero, solid once scrolled ----
  var header = document.querySelector('.header');
  if (header && header.hasAttribute('data-transparent')) {
    var onScroll = function () {
      header.classList.toggle('scrolled', window.scrollY > 50);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // ---- Mobile menu ----
  var toggle = document.getElementById('mobileToggle');
  var nav = document.getElementById('navLinks');
  if (toggle && nav) {
    var setOpen = function (open) {
      toggle.classList.toggle('active', open);
      nav.classList.toggle('active', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', function () {
      setOpen(!nav.classList.contains('active'));
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('active')) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  // ---- FAQ accordion (one open at a time) ----
  var questions = document.querySelectorAll('.faq-question');
  questions.forEach(function (btn, i) {
    var panel = btn.parentElement.querySelector('.faq-answer');
    if (panel) {
      if (!panel.id) panel.id = 'faq-answer-' + (i + 1);
      btn.setAttribute('aria-controls', panel.id);
    }
    btn.setAttribute('type', 'button');
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', function () {
      var item = btn.parentElement;
      var wasOpen = item.classList.contains('open');

      document.querySelectorAll('.faq-item.open').forEach(function (openItem) {
        openItem.classList.remove('open');
        openItem.querySelector('.faq-answer').style.maxHeight = '0';
        openItem.querySelector('.faq-question').setAttribute('aria-expanded', 'false');
      });

      if (!wasOpen) {
        var answer = item.querySelector('.faq-answer');
        item.classList.add('open');
        answer.style.maxHeight = answer.scrollHeight + 'px';
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });

  // ---- Footer: the live Exile RR status, read only once the footer is close to the screen,
  // so a page that doesn't otherwise need the database doesn't load it up front. ----
  var footerStatus = document.querySelector('[data-footer-status]');
  if (scriptUrl && footerStatus && 'IntersectionObserver' in window) {
    var seen = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      seen.disconnect();
      import(new URL('status.js', scriptUrl).href).then(function (mod) {
        mod.watchStatus(function (status, meta) {
          if (!meta) { footerStatus.hidden = true; return; }
          footerStatus.className = 'status-badge footer-status ' + meta.cls;
          // Brand-wide while all is well; name the product when it isn't, so people know which game.
          footerStatus.querySelector('[data-footer-status-text]').textContent =
            meta.cls === 'undetected' ? 'All systems operational' : 'Exile RR: ' + meta.label;
          footerStatus.hidden = false;
        }, function () { footerStatus.hidden = true; });
      }).catch(function () { /* no status line is better than a wrong one */ });
    }, { rootMargin: '300px' });
    seen.observe(footerStatus.closest('footer') || footerStatus.parentNode);   // a hidden element is never "on screen"
  }

  // ---- Live chat: a button on every page; the box (js/chat.js) loads on the first press,
  // or at once from a ?chat=1 link. A page can opt out with <body data-no-chat>. ----
  if (scriptUrl && !document.body.hasAttribute('data-no-chat')) {
    var chatCss = document.createElement('link');
    chatCss.rel = 'stylesheet';
    chatCss.href = new URL('../css/chat.css', scriptUrl).href;
    document.head.appendChild(chatCss);

    var launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.className = 'chat-launcher';
    launcher.setAttribute('aria-expanded', 'false');
    launcher.title = 'Live chat';
    launcher.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span>Chat</span>';
    document.body.appendChild(launcher);

    var loadChat = function () {
      launcher.removeEventListener('click', loadChat);
      var script = document.createElement('script');
      script.type = 'module';
      script.src = new URL('chat.js', scriptUrl).href;
      document.body.appendChild(script);
    };
    launcher.addEventListener('click', loadChat);
    if (/[?&]chat=1(&|$)/.test(location.search)) loadChat();
  }
})();
