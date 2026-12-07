/* ============================================================
   Exile Cheats — Home page menu preview.
   The switches and sliders drive an illustrated scene so visitors
   can see what each option does. Swap the scene for real footage
   when screenshots are available.
   ============================================================ */
(function () {
  var demo = document.getElementById('menuDemo');
  if (!demo) return;

  // ---- Tabs ----
  var tabs = Array.prototype.slice.call(demo.querySelectorAll('.demo-tab'));
  function selectTab(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
  }
  tabs.forEach(function (tab, i) {
    tab.addEventListener('click', function () { selectTab(tab); });
    tab.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      selectTab(next);
      next.focus();
    });
  });

  // ---- Switches: each one shows or hides a layer of the scene ----
  demo.querySelectorAll('.demo-switch').forEach(function (sw) {
    sw.addEventListener('click', function () {
      var on = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', String(on));
      demo.classList.toggle('on-' + sw.dataset.layer, on);
    });
  });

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
