/* ============================================================
   Exile Cheats — Home page menu preview.
   The switches and sliders drive an illustrated scene so visitors
   can see what each option does. Swap the scene for real footage
   when screenshots are available.

   The features showcase beside it (.hf-tab buttons with
   data-show="esp|aim|radar|loot") drives it too: picking one opens
   the matching menu tab and switches that part on. It is also
   available as window.exileMenuDemo.show(name). Opening a menu tab
   by hand moves the showcase to the same part.
   ============================================================ */
(function () {
  var demo = document.getElementById('menuDemo');
  if (!demo) return;

  // ---- Tabs (a reusable ARIA tab list: click, arrow keys, Home/End) ----
  function tabList(tabs, onSelect) {
    function select(tab, fromUser) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      });
      if (onSelect) onSelect(tab, fromUser);
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () { select(tab, true); });
      tab.addEventListener('keydown', function (e) {
        var next = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = tabs[(i + 1) % tabs.length];
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = tabs[(i + tabs.length - 1) % tabs.length];
        if (e.key === 'Home') next = tabs[0];
        if (e.key === 'End') next = tabs[tabs.length - 1];
        if (!next) return;
        e.preventDefault();
        select(next, true);
        next.focus();
      });
    });
    return select;
  }

  // ---- Switches: each one shows or hides a layer of the scene ----
  function setLayer(layer, on) {
    var sw = demo.querySelector('.demo-switch[data-layer="' + layer + '"]');
    if (sw) sw.setAttribute('aria-checked', String(on));
    demo.classList.toggle('on-' + layer, on);
  }
  demo.querySelectorAll('.demo-switch').forEach(function (sw) {
    sw.addEventListener('click', function () {
      setLayer(sw.dataset.layer, sw.getAttribute('aria-checked') !== 'true');
    });
  });

  // ---- The showcase: each part opens a menu tab and the layers that show it ----
  var PARTS = {
    esp: { tab: 'demoTabVisuals', layers: ['box', 'health', 'label'] },
    aim: { tab: 'demoTabAim', layers: ['aim'] },
    radar: { tab: 'demoTabRadar', layers: ['radar'] },
    loot: { tab: 'demoTabLoot', layers: ['loot'] }
  };
  var partOfTab = {};
  Object.keys(PARTS).forEach(function (name) { partOfTab[PARTS[name].tab] = name; });

  var showcaseTabs = Array.prototype.slice.call(document.querySelectorAll('.hf-tab[data-show]'));
  var selectShowcase = showcaseTabs.length
    ? tabList(showcaseTabs, function (tab, fromUser) { if (fromUser) show(tab.dataset.show, true); })
    : null;

  var menuTabs = Array.prototype.slice.call(demo.querySelectorAll('.demo-tab'));
  var selectMenuTab = tabList(menuTabs, function (tab, fromUser) {
    // Opening a menu tab by hand moves the showcase to the same part (its text only).
    if (!fromUser || !selectShowcase) return;
    var name = partOfTab[tab.id];
    var match = showcaseTabs.filter(function (t) { return t.dataset.show === name; })[0];
    if (match && match.getAttribute('aria-selected') !== 'true') selectShowcase(match, false);
  });

  function show(name, fromShowcase) {
    var part = PARTS[name];
    if (!part) return;
    selectMenuTab(document.getElementById(part.tab), false);
    part.layers.forEach(function (layer) { setLayer(layer, true); });
    if (!fromShowcase && selectShowcase) {
      var match = showcaseTabs.filter(function (t) { return t.dataset.show === name; })[0];
      if (match) selectShowcase(match, false);
    }
  }
  window.exileMenuDemo = { show: function (name) { show(name, false); } };

  // ---- Aimbot: FOV circle and target lock ----
  var CENTER = { x: 320, y: 196 };
  var BONES = { head: { x: 286, y: 139 }, chest: { x: 286, y: 158 } };
  var fov = document.getElementById('demoFov');
  var fovOut = document.getElementById('demoFovOut');
  var bone = document.getElementById('demoBone');
  var ring = document.getElementById('demoFovRing');
  var lockLine = document.getElementById('demoLockLine');
  var lockDot = document.getElementById('demoLockDot');

  function updateAim() {
    var r = Number(fov.value);
    var target = BONES[bone.value];
    var dist = Math.hypot(target.x - CENTER.x, target.y - CENTER.y);
    ring.setAttribute('r', r);
    fovOut.textContent = r + ' px';
    lockLine.setAttribute('x2', target.x);
    lockLine.setAttribute('y2', target.y);
    lockDot.setAttribute('cx', target.x);
    lockDot.setAttribute('cy', target.y);
    // The aimbot only locks on to a target inside the FOV circle.
    demo.classList.toggle('no-lock', dist > r);
  }
  fov.addEventListener('input', updateAim);
  bone.addEventListener('change', updateAim);
  updateAim();

  // ---- Loot: hide anything below the chosen rarity ----
  var rarity = document.getElementById('demoRarity');
  var lootItems = demo.querySelectorAll('.ov-loot [data-tier]');
  function updateLoot() {
    var min = Number(rarity.value);
    lootItems.forEach(function (item) {
      item.classList.toggle('is-filtered', Number(item.dataset.tier) < min);
    });
  }
  rarity.addEventListener('change', updateLoot);
  updateLoot();

  // ---- Radar: a longer range pulls the dots toward the centre ----
  var range = document.getElementById('demoRange');
  var rangeOut = document.getElementById('demoRangeOut');
  var blips = demo.querySelectorAll('.ov-radar [data-m]');
  function updateRadar() {
    var meters = Number(range.value);
    rangeOut.textContent = meters + ' m';
    blips.forEach(function (blip) {
      var d = Number(blip.dataset.m);
      var a = Number(blip.dataset.a) * Math.PI / 180;
      var px = Math.min(d / meters, 1) * 34;
      blip.setAttribute('cx', (56 + Math.sin(a) * px).toFixed(1));
      blip.setAttribute('cy', (56 - Math.cos(a) * px).toFixed(1));
      blip.style.opacity = d > meters ? 0 : 1;
    });
  }
  range.addEventListener('input', updateRadar);
  updateRadar();
})();
