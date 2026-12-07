/* ============================================================
   Exile Cheats — Dashboard KeyAuth Integration
   ============================================================ */

const KEYAUTH_API = 'https://keyauth.win/api/1.2/';
const APP_NAME = "ExileCheats's Application";
const OWNER_ID = 'M15nrKAArk';
const APP_VERSION = '1.0';

let sessionId = null;
let currentKey = null;

// Check for saved session on load
document.addEventListener('DOMContentLoaded', () => {
  const saved = sessionStorage.getItem('exile_session');
  if (saved) {
    try {
      const data = JSON.parse(saved);
      sessionId = data.sessionId;
      currentKey = data.key;
      showDashboard(data.info);
    } catch (e) {
      sessionStorage.removeItem('exile_session');
    }
  }

  // Enter key to submit
  const input = document.getElementById('licenseKey');
  if (input) {
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') authenticate();
    });
  }
});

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

async function authenticate() {
  const keyInput = document.getElementById('licenseKey');
  const errorEl = document.getElementById('authError');
  const btn = document.getElementById('authBtn');
  const btnText = document.getElementById('authBtnText');
  const spinner = document.getElementById('authSpinner');

  const key = keyInput.value.trim();
  if (!key) {
    showError('Please enter your license key.');
    return;
  }

  // Loading state
  btn.disabled = true;
  btnText.textContent = 'Validating...';
  spinner.style.display = 'block';
  errorEl.classList.remove('visible');

  try {
    // Init session first
    await initSession();

    // Validate license
    const params = new URLSearchParams();
    params.append('type', 'license');
    params.append('key', key);
    params.append('hwid', 'WEB-DASHBOARD');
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
      const info = data.info || {};

      // Save session
      sessionStorage.setItem('exile_session', JSON.stringify({
        sessionId,
        key,
        info
      }));

      showDashboard(info);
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
}

function showError(msg) {
  const errorEl = document.getElementById('authError');
  errorEl.textContent = msg;
  errorEl.classList.add('visible');
}

function showDashboard(info) {
  document.getElementById('authPanel').style.display = 'none';
  document.getElementById('dashContent').style.display = 'block';

  // Parse subscription info
  const subs = info.subscriptions || [];
  if (subs.length > 0) {
    const sub = subs[0];
    const expiry = parseInt(sub.expiry, 10) * 1000;
    const expiryDate = new Date(expiry);
    const now = Date.now();
    const daysLeft = Math.max(0, Math.ceil((expiry - now) / (1000 * 60 * 60 * 24)));
    const isActive = expiry > now;

    document.getElementById('subStatus').innerHTML = isActive
      ? '<span class="status-badge active"><span class="dot"></span>Active</span>'
      : '<span class="status-badge expired"><span class="dot"></span>Expired</span>';

    document.getElementById('subPlan').textContent = sub.subscription || 'Default';
    document.getElementById('subExpiry').textContent = expiryDate.toLocaleDateString('en-US', {
      year: 'numeric', month: 'short', day: 'numeric'
    });
    document.getElementById('subDays').textContent = isActive ? daysLeft + ' days' : 'Expired';

    if (!isActive) {
      document.getElementById('subDays').style.color = 'var(--red)';
    }
  } else {
    document.getElementById('subStatus').innerHTML =
      '<span class="status-badge active"><span class="dot"></span>Active</span>';
    document.getElementById('subPlan').textContent = 'Default';
    document.getElementById('subExpiry').textContent = '—';
    document.getElementById('subDays').textContent = '—';
  }

  // HWID info
  if (info.hwid) {
    document.getElementById('hwidValue').textContent = info.hwid;
    document.getElementById('hwidValue').title = info.hwid;
    document.getElementById('hwidStatus').textContent = 'Bound';
  } else {
    document.getElementById('hwidValue').textContent = 'Not yet bound';
    document.getElementById('hwidStatus').textContent = 'Unbound — binds on first launch';
    document.getElementById('hwidStatus').style.color = 'var(--yellow)';
  }

  // Update date
  const now = new Date();
  document.getElementById('lastUpdated').textContent = now.toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric'
  });
}

function logout() {
  sessionStorage.removeItem('exile_session');
  sessionId = null;
  currentKey = null;
  document.getElementById('authPanel').style.display = '';
  document.getElementById('dashContent').style.display = 'none';
  document.getElementById('licenseKey').value = '';
  document.getElementById('authError').classList.remove('visible');
}

function requestHwidReset() {
  const btn = document.getElementById('hwidResetBtn');
  btn.disabled = true;
  btn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="20 6 9 17 4 12"/></svg>
    Request Submitted
  `;
  btn.style.borderColor = 'rgba(34, 197, 94, 0.3)';
  btn.style.color = 'var(--green)';

  // In production this would call the KeyAuth API or a backend
  setTimeout(() => {
    btn.disabled = false;
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
      Request HWID Reset
    `;
    btn.style.borderColor = '';
    btn.style.color = '';
  }, 3000);
}
