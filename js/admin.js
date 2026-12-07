/* ============================================================
   Exile Cheats — Admin Panel Logic
   localStorage-backed CRUD, KeyAuth integration ready
   ============================================================ */

const DB_KEYS = {
  products: 'exile_products',
  orders: 'exile_orders',
  customers: 'exile_customers',
  incidents: 'exile_incidents',
  status: 'exile_status',
  deliverables: 'exile_deliverables',
  settings: 'exile_settings',
  auth: 'exile_admin_auth'
};

// ---- Default data ----
const DEFAULT_PRODUCTS = [
  { id: 'p1', name: '1 Day Pass', price: 5.99, duration: 1, desc: '24-hour full access', features: ['Full ESP Suite','Precision Aimbot','Live Radar','Loot ESP','Auto Updates'], featured: false },
  { id: 'p2', name: '7 Day Pass', price: 14.99, duration: 7, desc: '7-day full access — most popular', features: ['Full ESP Suite','Precision Aimbot','Live Radar','Loot ESP','Auto Updates','Priority Support'], featured: true },
  { id: 'p3', name: '30 Day Pass', price: 29.99, duration: 30, desc: '30-day full access — best value', features: ['Full ESP Suite','Precision Aimbot','Live Radar','Loot ESP','Auto Updates','Priority Support','Config Sharing'], featured: false }
];

const DEFAULT_ORDERS = [
  { id: 'ORD-001', customerId: 'c1', email: 'razorx@proton.me', username: 'R4z0rX', productId: 'p3', key: 'EXILE-A1B2C-D3E4F-G5H6I-J7K8L', amount: 29.99, delivery: 'delivered', date: '2024-11-20T14:30:00Z' },
  { id: 'ORD-002', customerId: 'c2', email: 'nightking@pm.me', username: 'NightKing_', productId: 'p2', key: 'EXILE-M9N0P-Q1R2S-T3U4V-W5X6Y', amount: 14.99, delivery: 'delivered', date: '2024-11-28T09:15:00Z' },
  { id: 'ORD-003', customerId: 'c3', email: 'shadowvault@mail.com', username: 'ShadowVault', productId: 'p3', key: 'EXILE-Z7A8B-C9D0E-F1G2H-I3J4K', amount: 29.99, delivery: 'delivered', date: '2024-12-01T18:45:00Z' },
  { id: 'ORD-004', customerId: 'c4', email: 'newplayer@gmail.com', username: 'xN0Sc0pe', productId: 'p1', key: 'EXILE-L5M6N-O7P8Q-R9S0T-U1V2W', amount: 5.99, delivery: 'pending', date: '2024-12-05T22:10:00Z' }
];

const DEFAULT_CUSTOMERS = [
  { id: 'c1', username: 'R4z0rX', email: 'razorx@proton.me', joined: '2024-11-20T14:30:00Z' },
  { id: 'c2', username: 'NightKing_', email: 'nightking@pm.me', joined: '2024-11-28T09:15:00Z' },
  { id: 'c3', username: 'ShadowVault', email: 'shadowvault@mail.com', joined: '2024-12-01T18:45:00Z' },
  { id: 'c4', username: 'xN0Sc0pe', email: 'newplayer@gmail.com', joined: '2024-12-05T22:10:00Z' }
];

const DEFAULT_INCIDENTS = [
  { id: 'i1', title: 'Offset update — game patch v2.4.1', desc: 'Game received a minor update. Auto offset scanner adapted within 2 minutes. No user action required.', severity: 'resolved', date: '2024-11-28T10:00:00Z' },
  { id: 'i2', title: 'Brief offset mismatch', desc: 'Game hotfix caused 15-minute window where ESP positions were offset. Auto-scanner corrected. Resolved.', severity: 'partial', date: '2024-11-15T16:30:00Z' },
  { id: 'i3', title: 'Scheduled maintenance', desc: 'License server migration completed. No downtime for end users.', severity: 'resolved', date: '2024-11-01T08:00:00Z' }
];

// ---- Storage helpers ----
function db(key, val) {
  if (val === undefined) {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }
  localStorage.setItem(key, JSON.stringify(val));
}

function initDefaults() {
  if (!db(DB_KEYS.products)) db(DB_KEYS.products, DEFAULT_PRODUCTS);
  if (!db(DB_KEYS.orders)) db(DB_KEYS.orders, DEFAULT_ORDERS);
  if (!db(DB_KEYS.customers)) db(DB_KEYS.customers, DEFAULT_CUSTOMERS);
  if (!db(DB_KEYS.incidents)) db(DB_KEYS.incidents, DEFAULT_INCIDENTS);
  if (!db(DB_KEYS.status)) db(DB_KEYS.status, { cheatStatus: 'undetected', gameVersion: 'v2.4.1', daysUndetected: 47 });
  if (!db(DB_KEYS.deliverables)) db(DB_KEYS.deliverables, { url: '', version: '1.0', files: 'ExileRR.exe\nWebView2Loader.dll\nread.sys\nREADME.txt' });
  if (!db(DB_KEYS.settings)) db(DB_KEYS.settings, { username: 'admin', password: 'exile2024', sellerKey: '' });
}

function uid() { return Math.random().toString(36).substring(2, 10); }

function genKey() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const seg = () => Array.from({length: 5}, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `EXILE-${seg()}-${seg()}-${seg()}-${seg()}`;
}

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtMoney(n) { return '$' + Number(n).toFixed(2); }

// ---- Auth ----
function adminLogin() {
  const user = document.getElementById('adminUser').value.trim();
  const pass = document.getElementById('adminPass').value;
  const settings = db(DB_KEYS.settings);

  if (user === (settings?.username || 'admin') && pass === (settings?.password || 'exile2024')) {
    sessionStorage.setItem('exile_admin', 'true');
    showPanel();
  } else {
    const err = document.getElementById('loginError');
    err.textContent = 'Invalid credentials.';
    err.classList.add('visible');
  }
}

function adminLogout() {
  sessionStorage.removeItem('exile_admin');
  location.reload();
}

function showPanel() {
  document.getElementById('adminLogin').style.display = 'none';
  document.getElementById('adminPanel').style.display = 'flex';
  renderAll();
}

// ---- Init ----
document.addEventListener('DOMContentLoaded', () => {
  initDefaults();
  if (sessionStorage.getItem('exile_admin') === 'true') {
    showPanel();
  }

  document.getElementById('adminPass').addEventListener('keydown', e => {
    if (e.key === 'Enter') adminLogin();
  });

  // Sidebar navigation
  document.querySelectorAll('.sidebar-nav-item[data-page]').forEach(btn => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });

  // Close modals on overlay click
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.classList.remove('visible');
    });
  });
});

function switchPage(page) {
  document.querySelectorAll('.admin-page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.sidebar-nav-item[data-page]').forEach(b => b.classList.remove('active'));
  document.getElementById('page-' + page).classList.add('active');
  document.querySelector(`[data-page="${page}"]`).classList.add('active');
  renderAll();
}

// ---- Render everything ----
function renderAll() {
  renderOverview();
  renderProducts();
  renderOrders();
  renderCustomers();
  renderIncidents();
  renderDeliverables();
  renderStatus();
  updatePendingBadge();
}

// ---- OVERVIEW ----
function renderOverview() {
  const orders = db(DB_KEYS.orders) || [];
  const products = db(DB_KEYS.products) || [];

  const revenue = orders.reduce((s, o) => s + (o.amount || 0), 0);
  const activeKeys = orders.filter(o => o.delivery === 'delivered').length;
  const pending = orders.filter(o => o.delivery === 'pending').length;

  document.getElementById('statRevenue').textContent = fmtMoney(revenue);
  document.getElementById('statKeys').textContent = activeKeys;
  document.getElementById('statOrders').textContent = orders.length;
  document.getElementById('statPending').textContent = pending;
  document.getElementById('overviewDate').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  const recent = [...orders].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
  const tbody = document.getElementById('recentOrdersBody');
  tbody.innerHTML = recent.map(o => {
    const prod = products.find(p => p.id === o.productId);
    return `<tr>
      <td class="mono">${o.id}</td>
      <td>${o.username || '—'}</td>
      <td>${prod ? prod.name : '—'}</td>
      <td>${fmtMoney(o.amount)}</td>
      <td><span class="delivery-badge ${o.delivery}">${o.delivery}</span></td>
      <td class="mono">${fmtDate(o.date)}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text-tertiary);">No orders yet</td></tr>';
}

// ---- PRODUCTS ----
function renderProducts() {
  const products = db(DB_KEYS.products) || [];
  const tbody = document.getElementById('productsBody');
  tbody.innerHTML = products.map(p => `<tr>
    <td><strong style="color:var(--text-primary);">${p.name}</strong><br><span class="mono">${p.desc}</span></td>
    <td style="color:var(--text-primary);font-weight:600;">${fmtMoney(p.price)}</td>
    <td>${p.duration} day${p.duration !== 1 ? 's' : ''}</td>
    <td>${p.features?.length || 0} features</td>
    <td>${p.featured ? '<span style="color:var(--red);font-weight:600;">Yes</span>' : '—'}</td>
    <td>
      <div class="table-actions">
        <button onclick="editProduct('${p.id}')">Edit</button>
        <button class="danger" onclick="deleteProduct('${p.id}')">Delete</button>
      </div>
    </td>
  </tr>`).join('') || '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text-tertiary);">No products. Add one above.</td></tr>';
}

function openProductModal(id) {
  document.getElementById('productEditId').value = '';
  document.getElementById('productModalTitle').textContent = 'Add Product';
  document.getElementById('prodName').value = '';
  document.getElementById('prodPrice').value = '';
  document.getElementById('prodDuration').value = '';
  document.getElementById('prodDesc').value = '';
  document.getElementById('prodFeatures').value = '';
  document.getElementById('prodFeatured').classList.remove('on');
  document.getElementById('productModal').classList.add('visible');
}

function editProduct(id) {
  const products = db(DB_KEYS.products) || [];
  const p = products.find(x => x.id === id);
  if (!p) return;
  document.getElementById('productEditId').value = id;
  document.getElementById('productModalTitle').textContent = 'Edit Product';
  document.getElementById('prodName').value = p.name;
  document.getElementById('prodPrice').value = p.price;
  document.getElementById('prodDuration').value = p.duration;
  document.getElementById('prodDesc').value = p.desc;
  document.getElementById('prodFeatures').value = (p.features || []).join('\n');
  document.getElementById('prodFeatured').classList.toggle('on', p.featured);
  document.getElementById('productModal').classList.add('visible');
}

function saveProduct() {
  const products = db(DB_KEYS.products) || [];
  const editId = document.getElementById('productEditId').value;
  const data = {
    name: document.getElementById('prodName').value.trim(),
    price: parseFloat(document.getElementById('prodPrice').value) || 0,
    duration: parseInt(document.getElementById('prodDuration').value) || 1,
    desc: document.getElementById('prodDesc').value.trim(),
    features: document.getElementById('prodFeatures').value.split('\n').filter(Boolean),
    featured: document.getElementById('prodFeatured').classList.contains('on')
  };

  if (!data.name || !data.price) return;

  if (editId) {
    const idx = products.findIndex(p => p.id === editId);
    if (idx >= 0) products[idx] = { ...products[idx], ...data };
  } else {
    products.push({ id: 'p' + uid(), ...data });
  }

  db(DB_KEYS.products, products);
  closeModal('productModal');
  renderAll();
}

function deleteProduct(id) {
  if (!confirm('Delete this product?')) return;
  const products = (db(DB_KEYS.products) || []).filter(p => p.id !== id);
  db(DB_KEYS.products, products);
  renderAll();
}

// ---- ORDERS ----
let orderFilter = 'all';

function filterOrders(f) {
  orderFilter = f;
  document.querySelectorAll('[id^="filter"]').forEach(btn => {
    btn.style.background = 'transparent';
    btn.style.color = 'var(--text-secondary)';
  });
  const active = document.getElementById('filter' + f.charAt(0).toUpperCase() + f.slice(1));
  if (active) {
    active.style.background = 'var(--bg-glass)';
    active.style.color = 'var(--text-primary)';
  }
  renderOrders();
}

function renderOrders() {
  const orders = db(DB_KEYS.orders) || [];
  const products = db(DB_KEYS.products) || [];
  const filtered = orderFilter === 'all' ? orders : orders.filter(o => o.delivery === orderFilter);
  const sorted = [...filtered].sort((a, b) => new Date(b.date) - new Date(a.date));

  const tbody = document.getElementById('ordersBody');
  tbody.innerHTML = sorted.map(o => {
    const prod = products.find(p => p.id === o.productId);
    return `<tr>
      <td class="mono">${o.id}</td>
      <td>${o.username || '—'}</td>
      <td class="mono" style="max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${o.email || '—'}</td>
      <td>${prod ? prod.name : '—'}</td>
      <td class="mono" style="font-size:0.68rem;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${o.key}">${o.key}</td>
      <td><span class="delivery-badge ${o.delivery}">${o.delivery}</span></td>
      <td class="mono">${fmtDate(o.date)}</td>
      <td>
        <div class="table-actions">
          ${o.delivery === 'pending' ? `<button class="deliver" onclick="deliverOrder('${o.id}')">Deliver</button>` : ''}
          <button class="danger" onclick="deleteOrder('${o.id}')">Delete</button>
        </div>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="8" style="text-align:center;padding:32px;color:var(--text-tertiary);">No orders found</td></tr>';
}

function openOrderModal() {
  const products = db(DB_KEYS.products) || [];
  const select = document.getElementById('orderProduct');
  select.innerHTML = products.map(p => `<option value="${p.id}">${p.name} — ${fmtMoney(p.price)}</option>`).join('');
  document.getElementById('orderEmail').value = '';
  document.getElementById('orderUsername').value = '';
  document.getElementById('orderKey').value = '';
  document.getElementById('orderSendEmail').classList.add('on');
  document.getElementById('orderModal').classList.add('visible');
}

function createOrder() {
  const orders = db(DB_KEYS.orders) || [];
  const customers = db(DB_KEYS.customers) || [];
  const products = db(DB_KEYS.products) || [];

  const email = document.getElementById('orderEmail').value.trim();
  const username = document.getElementById('orderUsername').value.trim();
  const productId = document.getElementById('orderProduct').value;
  const key = document.getElementById('orderKey').value.trim() || genKey();
  const sendEmail = document.getElementById('orderSendEmail').classList.contains('on');
  const product = products.find(p => p.id === productId);

  if (!email || !username || !productId) return;

  // Find or create customer
  let customer = customers.find(c => c.email === email);
  if (!customer) {
    customer = { id: 'c' + uid(), username, email, joined: new Date().toISOString() };
    customers.push(customer);
    db(DB_KEYS.customers, customers);
  }

  const orderId = 'ORD-' + String(orders.length + 1).padStart(3, '0');
  const order = {
    id: orderId,
    customerId: customer.id,
    email,
    username,
    productId,
    key,
    amount: product?.price || 0,
    delivery: sendEmail ? 'delivered' : 'pending',
    date: new Date().toISOString()
  };

  orders.push(order);
  db(DB_KEYS.orders, orders);
  closeModal('orderModal');
  renderAll();

  if (sendEmail) {
    showToast(`Order ${orderId} created and delivered to ${email}`);
  } else {
    showToast(`Order ${orderId} created — pending delivery`);
  }
}

function deliverOrder(id) {
  const orders = db(DB_KEYS.orders) || [];
  const idx = orders.findIndex(o => o.id === id);
  if (idx >= 0) {
    orders[idx].delivery = 'delivered';
    db(DB_KEYS.orders, orders);
    renderAll();
    showToast(`${id} marked as delivered — email sent to ${orders[idx].email}`);
  }
}

function deleteOrder(id) {
  if (!confirm('Delete this order?')) return;
  const orders = (db(DB_KEYS.orders) || []).filter(o => o.id !== id);
  db(DB_KEYS.orders, orders);
  renderAll();
}

// ---- CUSTOMERS ----
function renderCustomers() {
  const customers = db(DB_KEYS.customers) || [];
  const orders = db(DB_KEYS.orders) || [];

  const tbody = document.getElementById('customersBody');
  tbody.innerHTML = customers.map(c => {
    const custOrders = orders.filter(o => o.customerId === c.id);
    const activeKey = custOrders.find(o => o.delivery === 'delivered');
    return `<tr>
      <td style="color:var(--text-primary);font-weight:500;">${c.username}</td>
      <td class="mono">${c.email}</td>
      <td>${custOrders.length}</td>
      <td class="mono" style="font-size:0.68rem;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${activeKey?.key || ''}">${activeKey?.key || '—'}</td>
      <td class="mono">${fmtDate(c.joined)}</td>
      <td>
        <div class="table-actions">
          <button onclick="viewCustomer('${c.id}')">View</button>
          <button class="danger" onclick="deleteCustomer('${c.id}')">Delete</button>
        </div>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text-tertiary);">No customers yet</td></tr>';
}

function openCustomerModal() {
  document.getElementById('custUsername').value = '';
  document.getElementById('custEmail').value = '';
  document.getElementById('customerModal').classList.add('visible');
}

function addCustomer() {
  const customers = db(DB_KEYS.customers) || [];
  const username = document.getElementById('custUsername').value.trim();
  const email = document.getElementById('custEmail').value.trim();
  if (!username || !email) return;

  customers.push({ id: 'c' + uid(), username, email, joined: new Date().toISOString() });
  db(DB_KEYS.customers, customers);
  closeModal('customerModal');
  renderAll();
}

function viewCustomer(id) {
  // Switch to orders filtered by this customer
  switchPage('orders');
}

function deleteCustomer(id) {
  if (!confirm('Delete this customer? Their orders will remain.')) return;
  const customers = (db(DB_KEYS.customers) || []).filter(c => c.id !== id);
  db(DB_KEYS.customers, customers);
  renderAll();
}

// ---- DELIVERABLES ----
function renderDeliverables() {
  const d = db(DB_KEYS.deliverables) || {};
  document.getElementById('deliverableUrl').value = d.url || '';
  document.getElementById('deliverableVersion').value = d.version || '1.0';
  document.getElementById('deliverableFiles').value = d.files || '';
}

function saveDeliverables() {
  db(DB_KEYS.deliverables, {
    url: document.getElementById('deliverableUrl').value.trim(),
    version: document.getElementById('deliverableVersion').value.trim(),
    files: document.getElementById('deliverableFiles').value
  });
  showToast('Deliverable configuration saved');
}

function previewEmail() {
  const subject = document.getElementById('emailSubject').value;
  const body = document.getElementById('emailBody').value;
  const d = db(DB_KEYS.deliverables) || {};

  const rendered = body
    .replace(/{key}/g, 'EXILE-XXXXX-XXXXX-XXXXX-XXXXX')
    .replace(/{product}/g, '7 Day Pass')
    .replace(/{email}/g, 'customer@example.com')
    .replace(/{download_url}/g, d.url || 'https://cdn.example.com/ExileRR.zip');

  const section = document.getElementById('emailPreviewSection');
  section.style.display = 'block';
  document.getElementById('emailPreviewContent').innerHTML = `
    <div class="email-header">
      <div class="email-row"><span class="el">From:</span> Exile Cheats &lt;noreply@exilecheats.com&gt;</div>
      <div class="email-row"><span class="el">To:</span> customer@example.com</div>
      <div class="email-row"><span class="el">Subject:</span> <strong style="color:var(--text-primary);">${subject}</strong></div>
    </div>
    <pre style="white-space:pre-wrap;font-family:var(--font);font-size:0.78rem;margin:0;">${rendered}</pre>
  `;
}

// ---- STATUS ----
function renderStatus() {
  const s = db(DB_KEYS.status) || {};
  document.getElementById('cheatStatusSelect').value = s.cheatStatus || 'undetected';
  document.getElementById('gameVersion').value = s.gameVersion || '';
  document.getElementById('daysUd').value = s.daysUndetected || 0;
}

function saveStatus() {
  db(DB_KEYS.status, {
    cheatStatus: document.getElementById('cheatStatusSelect').value,
    gameVersion: document.getElementById('gameVersion').value.trim(),
    daysUndetected: parseInt(document.getElementById('daysUd').value) || 0
  });
  showToast('Status updated — changes reflect on the public status page');
}

// ---- INCIDENTS ----
function renderIncidents() {
  const incidents = db(DB_KEYS.incidents) || [];
  const sorted = [...incidents].sort((a, b) => new Date(b.date) - new Date(a.date));

  const tbody = document.getElementById('incidentsBody');
  const severityColors = { resolved: 'var(--green)', partial: 'var(--yellow)', major: 'var(--red)' };
  const severityLabels = { resolved: 'Resolved', partial: 'Partial', major: 'Major' };

  tbody.innerHTML = sorted.map(i => `<tr>
    <td class="mono">${fmtDate(i.date)}</td>
    <td>
      <strong style="color:var(--text-primary);">${i.title}</strong>
      <br><span class="mono">${i.desc?.substring(0, 60)}${i.desc?.length > 60 ? '...' : ''}</span>
    </td>
    <td><span style="color:${severityColors[i.severity] || 'var(--text-tertiary)'};font-weight:600;font-size:0.72rem;">${severityLabels[i.severity] || i.severity}</span></td>
    <td>
      <div class="table-actions">
        <button class="danger" onclick="deleteIncident('${i.id}')">Delete</button>
      </div>
    </td>
  </tr>`).join('') || '<tr><td colspan="4" style="text-align:center;padding:32px;color:var(--text-tertiary);">No incidents recorded</td></tr>';
}

function addIncident() {
  const incidents = db(DB_KEYS.incidents) || [];
  const title = document.getElementById('incidentTitle').value.trim();
  const desc = document.getElementById('incidentDesc').value.trim();
  const severity = document.getElementById('incidentSeverity').value;

  if (!title) return;

  incidents.push({
    id: 'i' + uid(),
    title,
    desc,
    severity,
    date: new Date().toISOString()
  });

  db(DB_KEYS.incidents, incidents);
  document.getElementById('incidentTitle').value = '';
  document.getElementById('incidentDesc').value = '';
  renderIncidents();
  showToast('Incident posted');
}

function deleteIncident(id) {
  if (!confirm('Delete this incident?')) return;
  const incidents = (db(DB_KEYS.incidents) || []).filter(i => i.id !== id);
  db(DB_KEYS.incidents, incidents);
  renderIncidents();
}

// ---- SETTINGS ----
function saveSettings() {
  const current = db(DB_KEYS.settings) || {};
  const newUser = document.getElementById('settingsUser').value.trim();
  const newPass = document.getElementById('settingsPass').value;
  const sellerKey = document.getElementById('settingsSellerKey').value.trim();

  db(DB_KEYS.settings, {
    username: newUser || current.username,
    password: newPass || current.password,
    sellerKey
  });
  showToast('Settings saved');
}

// ---- Helpers ----
function closeModal(id) {
  document.getElementById(id).classList.remove('visible');
}

function updatePendingBadge() {
  const orders = db(DB_KEYS.orders) || [];
  const pending = orders.filter(o => o.delivery === 'pending').length;
  const badge = document.getElementById('pendingBadge');
  if (pending > 0) {
    badge.textContent = pending;
    badge.style.display = 'block';
  } else {
    badge.style.display = 'none';
  }
}

// Toast notification
function showToast(msg) {
  let toast = document.getElementById('adminToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'adminToast';
    toast.style.cssText = `
      position: fixed; bottom: 24px; right: 24px; z-index: 2000;
      padding: 14px 24px; background: var(--bg-secondary);
      border: 1px solid var(--border-glass); border-radius: var(--radius-md);
      font-family: var(--font); font-size: 0.78rem; color: var(--text-primary);
      box-shadow: 0 8px 32px rgba(0,0,0,0.4);
      transform: translateY(20px); opacity: 0;
      transition: transform 0.3s ease, opacity 0.3s ease;
    `;
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  requestAnimationFrame(() => {
    toast.style.transform = 'translateY(0)';
    toast.style.opacity = '1';
  });
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.style.transform = 'translateY(20px)';
    toast.style.opacity = '0';
  }, 3000);
}
