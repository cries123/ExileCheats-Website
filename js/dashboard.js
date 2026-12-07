/* ============================================================
   Exile Cheats — Dashboard
   KeyAuth + Firebase/Firestore
   ============================================================ */

import {
  db, auth, collection, doc, getDoc, getDocs, setDoc, addDoc,
  query, where, orderBy, signInAnonymously, serverTimestamp
} from './firebase.js';

const KEYAUTH_API = 'https://keyauth.win/api/1.2/';
const APP_NAME = "ExileCheats's Application";
const OWNER_ID = 'M15nrKAArk';
const APP_VERSION = '1.0';

const RESELLER_TIERS = {
  bronze: { name: 'Bronze', discount: 0.10, color: '#CD7F32' },
  silver: { name: 'Silver', discount: 0.20, color: '#C0C0C0' },
  gold:   { name: 'Gold',   discount: 0.30, color: '#FFD700' }
};

const PRODUCT_PRICES = {
  1:  5.99,
  7:  14.99,
  30: 29.99
};

let sessionId = null;
let currentKey = null;
let currentInfo = null;
let countdownInterval = null;
let resellerData = null;

// ── Init ──

document.addEventListener('DOMContentLoaded', () => {
  const saved = sessionStorage.getItem('exile_session');
  if (saved) {
    try {
      const data = JSON.parse(saved);
      sessionId = data.sessionId;
      currentKey = data.key;
      currentInfo = data.info;
      showDashboard(data.info);
    } catch (e) {
      sessionStorage.removeItem('exile_session');
    }
  }

  const input = document.getElementById('licenseKey');
  if (input) {
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') authenticate();
    });
  }
});

// ── KeyAuth ──

async function initSession() {
  const params = new URLSearchParams();
  params.append('type', 'init');
  params.append('name', APP_NAME);
  params.append('ownerid', OWNER_ID);
  params.append('ver', APP_VERSION);

  const resp = await fetch(KEYAUTH_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  const data = await resp.json();
  if (data.success) {
    sessionId = data.sessionid;
    return true;
  }
  throw new Error(data.message || 'Failed to initialize session');
}

window.authenticate = async function() {
  const keyInput = document.getElementById('licenseKey');
  const btn = document.getElementById('authBtn');
  const btnText = document.getElementById('authBtnText');
  const spinner = document.getElementById('authSpinner');

  const key = keyInput.value.trim();
  if (!key) {
    showError('Please enter your license key.');
    return;
  }

  btn.disabled = true;
  btnText.textContent = 'Validating...';
  spinner.style.display = 'block';
  document.getElementById('authError').classList.remove('visible');

  try {
    await initSession();

    const params = new URLSearchParams();
    params.append('type', 'license');
    params.append('key', key);
    params.append('hwid', 'WEB-DASHBOARD-EXILE-CHEATS');
    params.append('sessionid', sessionId);
    params.append('name', APP_NAME);
    params.append('ownerid', OWNER_ID);

    const resp = await fetch(KEYAUTH_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await resp.json();

    if (data.success) {
      currentKey = key;
      currentInfo = data.info || {};

      sessionStorage.setItem('exile_session', JSON.stringify({
        sessionId,
        key,
        info: currentInfo
      }));

      // Sign in anonymously to Firebase for Firestore writes
      try { await signInAnonymously(auth); } catch (e) { /* non-critical */ }

      showDashboard(currentInfo);
    } else {
      showError(data.message || 'Invalid license key. Check your key and try again.');
    }
  } catch (err) {
    showError('Connection error. Please try again. (' + err.message + ')');
  } finally {
    btn.disabled = false;
    btnText.textContent = 'Validate Key';
    spinner.style.display = 'none';
  }
};

function showError(msg) {
  const el = document.getElementById('authError');
  el.textContent = msg;
  el.classList.add('visible');
}

// ── Dashboard ──

function showDashboard(info) {
  document.getElementById('authPanel').style.display = 'none';
  document.getElementById('dashContent').style.display = 'block';

  renderSubscription(info);
  renderHwid(info);
  renderCheatStatus();
  loadOrders();
  loadSettings();
  checkReseller();
}

// ── Subscription with live countdown ──

function renderSubscription(info) {
  const subs = info.subscriptions || [];
  if (subs.length > 0) {
    const sub = subs[0];
    const expiry = parseInt(sub.expiry, 10) * 1000;
    const isActive = expiry > Date.now();

    document.getElementById('subStatus').innerHTML = isActive
      ? '<span class="status-badge active"><span class="dot"></span>Active</span>'
      : '<span class="status-badge expired"><span class="dot"></span>Expired</span>';

    document.getElementById('subPlan').textContent = sub.subscription || 'Default';
    document.getElementById('subExpiry').textContent = new Date(expiry).toLocaleDateString('en-US', {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    if (isActive) {
      document.getElementById('countdownBar').style.display = 'block';
      startCountdown(expiry, sub);
    } else {
      document.getElementById('subTimeLeft').textContent = 'Expired';
      document.getElementById('subTimeLeft').style.color = 'var(--red)';
    }
  } else {
    document.getElementById('subStatus').innerHTML =
      '<span class="status-badge active"><span class="dot"></span>Active</span>';
    document.getElementById('subPlan').textContent = 'Default';
    document.getElementById('subExpiry').textContent = '—';
    document.getElementById('subTimeLeft').textContent = '—';
  }
}

function startCountdown(expiry, sub) {
  if (countdownInterval) clearInterval(countdownInterval);

  const totalDuration = parseInt(sub.timeleft, 10) * 1000 || (expiry - Date.now());

  function tick() {
    const now = Date.now();
    const remaining = Math.max(0, expiry - now);

    if (remaining <= 0) {
      clearInterval(countdownInterval);
      document.getElementById('subTimeLeft').textContent = 'Expired';
      document.getElementById('subTimeLeft').style.color = 'var(--red)';
      document.getElementById('countdownFill').style.width = '0%';
      document.getElementById('countdownPercent').textContent = '0%';
      return;
    }

    const days = Math.floor(remaining / 86400000);
    const hours = Math.floor((remaining % 86400000) / 3600000);
    const minutes = Math.floor((remaining % 3600000) / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);

    let timeStr;
    if (days > 0) {
      timeStr = `${days}d ${hours}h ${minutes}m ${seconds}s`;
    } else if (hours > 0) {
      timeStr = `${hours}h ${minutes}m ${seconds}s`;
    } else {
      timeStr = `${minutes}m ${seconds}s`;
    }

    document.getElementById('subTimeLeft').textContent = timeStr;

    const pct = Math.min(100, (remaining / totalDuration) * 100);
    document.getElementById('countdownFill').style.width = pct + '%';
    document.getElementById('countdownPercent').textContent = Math.round(pct) + '%';

    if (pct < 10) {
      document.getElementById('countdownFill').style.background = 'var(--red)';
      document.getElementById('subTimeLeft').style.color = 'var(--red)';
    } else if (pct < 25) {
      document.getElementById('countdownFill').style.background = 'var(--yellow)';
      document.getElementById('subTimeLeft').style.color = 'var(--yellow)';
    }
  }

  tick();
  countdownInterval = setInterval(tick, 1000);
}

// ── HWID ──

function renderHwid(info) {
  const resetsUsed = getResetsUsed();

  if (info.hwid) {
    document.getElementById('hwidValue').textContent = info.hwid;
    document.getElementById('hwidValue').title = info.hwid;
    document.getElementById('hwidStatus').textContent = 'Bound';
  } else {
    document.getElementById('hwidValue').textContent = 'Not yet bound';
    document.getElementById('hwidStatus').textContent = 'Unbound — binds on first launch';
    document.getElementById('hwidStatus').style.color = 'var(--yellow)';
  }

  updateHwidButton(resetsUsed);
}

function getResetsUsed() {
  if (!currentKey) return 0;
  const stored = localStorage.getItem('exile_hwid_resets_' + hashKey(currentKey));
  return stored ? parseInt(stored, 10) : 0;
}

function setResetsUsed(count) {
  if (!currentKey) return;
  localStorage.setItem('exile_hwid_resets_' + hashKey(currentKey), count);
}

function updateHwidButton(resetsUsed) {
  const btn = document.getElementById('hwidResetBtn');
  const resetsLeftEl = document.getElementById('hwidResetsLeft');

  if (resetsUsed >= 1) {
    resetsLeftEl.textContent = '0 remaining';
    resetsLeftEl.style.color = 'var(--red)';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
      Request HWID Reset
    `;
    btn.onclick = requestHwidReset;
  } else {
    resetsLeftEl.textContent = '1 remaining';
    resetsLeftEl.style.color = 'var(--green)';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
      Reset HWID (Free)
    `;
    btn.onclick = resetHwid;
  }
}

window.resetHwid = async function() {
  const btn = document.getElementById('hwidResetBtn');
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner" style="width:14px;height:14px;border-width:2px;"></div> Resetting...`;

  try {
    // Store reset in Firestore
    try {
      const keyHash = hashKey(currentKey);
      await setDoc(doc(db, 'hwid_resets', keyHash), {
        key: currentKey,
        count: 1,
        resetAt: serverTimestamp(),
        type: 'self'
      });
    } catch (e) { /* Firestore write may fail without auth, fall back to localStorage */ }

    setResetsUsed(1);

    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="20 6 9 17 4 12"/></svg>
      HWID Reset — Processing
    `;
    btn.style.borderColor = 'rgba(34, 197, 94, 0.3)';
    btn.style.color = 'var(--green)';

    setTimeout(() => {
      btn.disabled = false;
      btn.style.borderColor = '';
      btn.style.color = '';
      updateHwidButton(1);
    }, 3000);

  } catch (e) {
    btn.disabled = false;
    btn.innerHTML = `Reset failed — try again`;
    btn.style.color = 'var(--red)';
    setTimeout(() => updateHwidButton(getResetsUsed()), 3000);
  }
};

function requestHwidReset() {
  const btn = document.getElementById('hwidResetBtn');
  btn.disabled = true;

  // Store request in Firestore
  try {
    addDoc(collection(db, 'hwid_reset_requests'), {
      key: currentKey,
      requestedAt: serverTimestamp(),
      status: 'pending'
    });
  } catch (e) { /* non-critical */ }

  btn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="20 6 9 17 4 12"/></svg>
    Request Submitted
  `;
  btn.style.borderColor = 'rgba(34, 197, 94, 0.3)';
  btn.style.color = 'var(--green)';

  setTimeout(() => {
    btn.disabled = false;
    btn.style.borderColor = '';
    btn.style.color = '';
    updateHwidButton(getResetsUsed());
  }, 5000);
}

// ── Cheat Status ──

function renderCheatStatus() {
  const now = new Date();
  document.getElementById('lastUpdated').textContent = now.toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric'
  });
}

// ── Tabs ──

window.switchTab = function(tabName) {
  document.querySelectorAll('.dash-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.dash-tab-content').forEach(c => c.classList.remove('active'));

  document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');
  document.getElementById('tab-' + tabName).classList.add('active');
};

// ── Order History ──

async function loadOrders() {
  const container = document.getElementById('ordersList');
  const countEl = document.getElementById('orderCount');

  try {
    const q2 = query(collection(db, 'orders'), orderBy('date', 'desc'));
    const snap = await getDocs(q2);

    // Filter orders matching current key
    const orders = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(o => o.key === currentKey);

    countEl.textContent = orders.length + ' order' + (orders.length !== 1 ? 's' : '');

    if (orders.length === 0) {
      container.innerHTML = `
        <div style="text-align:center;padding:40px 0;">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="40" height="40" style="color:var(--text-tertiary);margin-bottom:12px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          <p style="font-size:0.82rem;color:var(--text-tertiary);">No orders found for this license key.</p>
        </div>`;
      return;
    }

    container.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px;">
        ${orders.map(o => `
          <div style="padding:16px;background:rgba(255,255,255,0.02);border-radius:var(--radius-sm);border:1px solid var(--border-glass);">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
              <span style="font-size:0.82rem;font-weight:600;">${esc(o.product || 'Exile RR')}</span>
              <span style="font-size:0.68rem;color:var(--text-tertiary);">${formatDate(o.date)}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:0.75rem;color:var(--text-tertiary);">
                ${esc(o.delivery === 'delivered' ? 'Delivered' : o.delivery === 'pending' ? 'Pending' : o.delivery || '—')}
              </span>
              <span style="font-size:0.82rem;font-weight:600;color:var(--text-primary);">${o.amount ? '$' + Number(o.amount).toFixed(2) : '—'}</span>
            </div>
          </div>
        `).join('')}
      </div>`;
  } catch (e) {
    container.innerHTML = '<p style="font-size:0.82rem;color:var(--text-tertiary);text-align:center;padding:40px 0;">Unable to load order history.</p>';
  }
}

// ── Settings ──

function loadSettings() {
  if (!currentKey) return;

  const masked = currentKey.substring(0, 10) + '••••••••••' + currentKey.substring(currentKey.length - 5);
  document.getElementById('settingsKey').textContent = masked;

  const subs = (currentInfo && currentInfo.subscriptions) || [];
  document.getElementById('settingsSub').textContent = subs.length > 0 ? (subs[0].subscription || 'Default') : 'Default';
  document.getElementById('settingsResets').textContent = getResetsUsed() + ' / 1';
}

// ── Reseller ──

async function checkReseller() {
  if (!currentKey) return;

  try {
    const keyHash = hashKey(currentKey);
    const snap = await getDoc(doc(db, 'resellers', keyHash));

    if (snap.exists()) {
      resellerData = snap.data();
      document.getElementById('resellerTab').style.display = '';
      document.getElementById('settingsType').textContent = 'Reseller (' + (RESELLER_TIERS[resellerData.tier]?.name || 'Bronze') + ')';
      renderReseller();
    }
  } catch (e) { /* not a reseller or Firestore error */ }
}

function renderReseller() {
  if (!resellerData) return;

  const tier = RESELLER_TIERS[resellerData.tier] || RESELLER_TIERS.bronze;

  document.getElementById('resellerBalance').textContent = '$' + (resellerData.balance || 0).toFixed(2);
  document.getElementById('resellerTier').textContent = tier.name;
  document.getElementById('resellerTier').style.color = tier.color;
  document.getElementById('resellerDiscount').textContent = Math.round(tier.discount * 100) + '%';
  document.getElementById('resellerKeyCount').textContent = resellerData.keysSold || 0;

  updateBuyPrice();
  loadResellerKeys();
}

window.updateBuyPrice = function() {
  if (!resellerData) return;

  const tier = RESELLER_TIERS[resellerData.tier] || RESELLER_TIERS.bronze;
  const duration = document.getElementById('buyDuration').value;
  const qty = Math.max(1, parseInt(document.getElementById('buyQty').value, 10) || 1);
  const basePrice = PRODUCT_PRICES[duration] || 5.99;
  const discounted = basePrice * (1 - tier.discount);
  const total = discounted * qty;
  const savings = (basePrice * qty) - total;

  document.getElementById('buyTotal').textContent = '$' + total.toFixed(2);
  document.getElementById('buySavings').textContent = 'Save $' + savings.toFixed(2);
};

window.buyKeys = async function() {
  if (!resellerData) return;

  const tier = RESELLER_TIERS[resellerData.tier] || RESELLER_TIERS.bronze;
  const product = document.getElementById('buyProduct').value;
  const duration = parseInt(document.getElementById('buyDuration').value, 10);
  const qty = Math.max(1, parseInt(document.getElementById('buyQty').value, 10) || 1);
  const basePrice = PRODUCT_PRICES[duration] || 5.99;
  const discounted = basePrice * (1 - tier.discount);
  const total = discounted * qty;

  if (total > (resellerData.balance || 0)) {
    showToast('Insufficient balance. Contact admin to add funds.');
    return;
  }

  const btn = document.getElementById('buyKeysBtn');
  btn.disabled = true;
  btn.innerHTML = '<div class="spinner" style="width:14px;height:14px;border-width:2px;"></div> Processing...';

  try {
    const keyHash = hashKey(currentKey);
    const keys = [];

    for (let i = 0; i < qty; i++) {
      const genKey = generateKey();
      keys.push(genKey);

      await addDoc(collection(db, 'reseller_keys'), {
        resellerId: keyHash,
        key: genKey,
        product: product,
        duration: duration + 'd',
        createdAt: serverTimestamp(),
        status: 'active',
        customerHwid: null,
        hwidResetCount: 0
      });
    }

    // Update reseller balance and key count
    resellerData.balance = (resellerData.balance || 0) - total;
    resellerData.keysSold = (resellerData.keysSold || 0) + qty;

    await setDoc(doc(db, 'resellers', keyHash), resellerData, { merge: true });

    renderReseller();
    showToast(qty + ' key' + (qty > 1 ? 's' : '') + ' purchased successfully!');

  } catch (e) {
    showToast('Error purchasing keys. Try again.');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
      Purchase Keys
    `;
  }
};

async function loadResellerKeys() {
  const container = document.getElementById('resellerKeysList');
  const countEl = document.getElementById('myKeysCount');

  try {
    const keyHash = hashKey(currentKey);
    const q2 = query(
      collection(db, 'reseller_keys'),
      where('resellerId', '==', keyHash),
      orderBy('createdAt', 'desc')
    );
    const snap = await getDocs(q2);

    const keys = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    countEl.textContent = keys.length + ' key' + (keys.length !== 1 ? 's' : '');

    if (keys.length === 0) {
      container.innerHTML = '<p style="font-size:0.82rem;color:var(--text-tertiary);text-align:center;padding:40px 0;">No keys purchased yet. Buy keys above to get started.</p>';
      return;
    }

    container.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${keys.map(k => `
          <div style="padding:14px 16px;background:rgba(255,255,255,0.02);border-radius:var(--radius-sm);border:1px solid var(--border-glass);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <div style="flex:1;min-width:200px;">
                <code style="font-size:0.75rem;color:var(--red);user-select:all;">${esc(k.key)}</code>
                <div style="display:flex;gap:8px;margin-top:6px;">
                  <span style="font-size:0.65rem;padding:2px 8px;background:rgba(255,255,255,0.04);border-radius:4px;color:var(--text-tertiary);">${esc(k.product)}</span>
                  <span style="font-size:0.65rem;padding:2px 8px;background:rgba(255,255,255,0.04);border-radius:4px;color:var(--text-tertiary);">${esc(k.duration)}</span>
                  <span style="font-size:0.65rem;padding:2px 8px;border-radius:4px;${k.status === 'active' ? 'background:rgba(34,197,94,0.1);color:var(--green);' : 'background:rgba(239,68,68,0.1);color:var(--red);'}">${k.status || 'active'}</span>
                </div>
              </div>
              <div style="display:flex;gap:8px;">
                <button class="btn btn-ghost btn-sm" style="font-size:0.68rem;padding:6px 12px;" onclick="copyKey('${esc(k.key)}')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                  Copy
                </button>
                <button class="btn btn-ghost btn-sm" style="font-size:0.68rem;padding:6px 12px;" onclick="resetCustomerHwid('${k.id}')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
                  Reset
                </button>
              </div>
            </div>
          </div>
        `).join('')}
      </div>`;
  } catch (e) {
    container.innerHTML = '<p style="font-size:0.82rem;color:var(--text-tertiary);text-align:center;padding:40px 0;">Unable to load keys.</p>';
  }
}

window.copyKey = function(key) {
  navigator.clipboard.writeText(key).then(() => {
    showToast('Key copied to clipboard');
  });
};

window.resetCustomerHwid = async function(keyDocId) {
  try {
    await addDoc(collection(db, 'hwid_reset_requests'), {
      keyDocId: keyDocId,
      requestedBy: hashKey(currentKey),
      requestedAt: serverTimestamp(),
      status: 'pending',
      type: 'reseller'
    });
    showToast('HWID reset request submitted');
  } catch (e) {
    showToast('Error submitting reset request');
  }
};

// ── Logout ──

window.logout = function() {
  if (countdownInterval) clearInterval(countdownInterval);
  sessionStorage.removeItem('exile_session');
  sessionId = null;
  currentKey = null;
  currentInfo = null;
  resellerData = null;
  document.getElementById('authPanel').style.display = '';
  document.getElementById('dashContent').style.display = 'none';
  document.getElementById('licenseKey').value = '';
  document.getElementById('authError').classList.remove('visible');
  document.getElementById('resellerTab').style.display = 'none';
  switchTab('overview');
};

// ── Helpers ──

function hashKey(key) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    hash = ((hash << 5) - hash) + c;
    hash |= 0;
  }
  return 'k' + Math.abs(hash).toString(36);
}

function generateKey() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const seg = () => Array.from({length: 5}, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `EXILE-${seg()}-${seg()}-${seg()}-${seg()}`;
}

function esc(s) {
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function showToast(msg) {
  let toast = document.getElementById('dashToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'dashToast';
    toast.style.cssText = 'position:fixed;bottom:24px;right:24px;padding:14px 24px;background:rgba(10,10,10,0.95);border:1px solid var(--border-glass);border-radius:var(--radius-sm);color:var(--text-primary);font-size:0.82rem;font-family:var(--font-mono);z-index:9999;opacity:0;transform:translateY(10px);transition:all 0.3s ease;backdrop-filter:blur(20px);';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.opacity = '1';
  toast.style.transform = 'translateY(0)';
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
  }, 3000);
}
