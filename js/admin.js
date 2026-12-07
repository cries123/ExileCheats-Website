/* ============================================================
   Exile Cheats — Admin Panel Logic
   Firebase Firestore-backed CRUD
   ============================================================ */

import {
  db, collection, doc, getDoc, getDocs, setDoc, addDoc,
  updateDoc, deleteDoc, query, orderBy, onSnapshot, serverTimestamp
} from './firebase.js';

// ---- Local cache (loaded from Firestore on init) ----
let cache = {
  products: [],
  orders: [],
  customers: [],
  incidents: [],
  status: {},
  deliverables: {},
  settings: {}
};

// ---- Default seed data ----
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

const DEFAULT_STATUS = { cheatStatus: 'undetected', gameVersion: 'v2.4.1', daysUndetected: 47 };
const DEFAULT_DELIVERABLES = { url: '', version: '1.0', files: 'ExileRR.exe\nWebView2Loader.dll\nread.sys\nREADME.txt' };
const DEFAULT_SETTINGS = { username: 'admin', password: 'exile2024', sellerKey: '' };

// ---- Helpers ----
function uid() { return Math.random().toString(36).substring(2, 10); }

function genKey() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const seg = () => Array.from({length: 5}, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `EXILE-${seg()}-${seg()}-${seg()}-${seg()}`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtMoney(n) { return '$' + Number(n).toFixed(2); }

// ---- Firestore helpers ----
async function loadCollection(name) {
  const snap = await getDocs(collection(db, name));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function loadConfig(name) {
  const snap = await getDoc(doc(db, 'site', name));
  return snap.exists() ? snap.data() : null;
}

async function saveConfig(name, data) {
  await setDoc(doc(db, 'site', name), data, { merge: true });
}

// ---- Init: seed defaults if Firestore is empty ----
async function initDefaults() {
  const products = await loadCollection('products');
  if (products.length === 0) {
    for (const p of DEFAULT_PRODUCTS) await setDoc(doc(db, 'products', p.id), p);
    cache.products = [...DEFAULT_PRODUCTS];
  } else {
    cache.products = products;
  }

  const orders = await loadCollection('orders');
  if (orders.length === 0) {
    for (const o of DEFAULT_ORDERS) await setDoc(doc(db, 'orders', o.id), o);
    cache.orders = [...DEFAULT_ORDERS];
  } else {
    cache.orders = orders;
  }

  const customers = await loadCollection('customers');
  if (customers.length === 0) {
    for (const c of DEFAULT_CUSTOMERS) await setDoc(doc(db, 'customers', c.id), c);
    cache.customers = [...DEFAULT_CUSTOMERS];
  } else {
    cache.customers = customers;
  }

  const incidents = await loadCollection('incidents');
  if (incidents.length === 0) {
    for (const i of DEFAULT_INCIDENTS) await setDoc(doc(db, 'incidents', i.id), i);
    cache.incidents = [...DEFAULT_INCIDENTS];
  } else {
    cache.incidents = incidents;
  }

  const status = await loadConfig('status');
  cache.status = status || { ...DEFAULT_STATUS };
  if (!status) await saveConfig('status', DEFAULT_STATUS);

  const deliverables = await loadConfig('deliverables');
  cache.deliverables = deliverables || { ...DEFAULT_DELIVERABLES };
  if (!deliverables) await saveConfig('deliverables', DEFAULT_DELIVERABLES);

  const settings = await loadConfig('settings');
  cache.settings = settings || { ...DEFAULT_SETTINGS };
  if (!settings) await saveConfig('settings', DEFAULT_SETTINGS);
}

// ---- Auth ----
async function adminLogin() {
  const user = document.getElementById('adminUser').value.trim();
  const pass = document.getElementById('adminPass').value;
  const btn = document.querySelector('#adminLogin .btn-primary');
  const err = document.getElementById('loginError');

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="display:inline-block;width:16px;height:16px;border-width:2px;margin:0 auto;"></span>';
  err.classList.remove('visible');

  try {
    const settings = await loadConfig('settings');
    const checkUser = settings?.username || 'admin';
    const checkPass = settings?.password || 'exile2024';

    if (user === checkUser && pass === checkPass) {
      sessionStorage.setItem('exile_admin', 'true');
      await showPanel();
    } else {
      err.textContent = 'Invalid credentials.';
      err.classList.add('visible');
    }
  } catch (e) {
    err.textContent = 'Connection error. Check your network.';
    err.classList.add('visible');
  }

  btn.disabled = false;
  btn.textContent = 'Sign In';
}

function adminLogout() {
  sessionStorage.removeItem('exile_admin');
  location.reload();
}

async function showPanel() {
  document.getElementById('adminLogin').style.display = 'none';
  document.getElementById('adminPanel').style.display = 'flex';

  showLoading(true);
  try {
    await initDefaults();
    renderAll();
  } catch (e) {
    console.error('Failed to load admin data:', e);
    showToast('Error loading data — check console');
  }
  showLoading(false);
}

function showLoading(on) {
  let el = document.getElementById('adminLoading');
  if (!el && on) {
    el = document.createElement('div');
    el.id = 'adminLoading';
    el.style.cssText = 'position:fixed;inset:0;background:rgba(6,6,11,0.85);z-index:500;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:16px;';
    el.innerHTML = '<div class="spinner" style="width:32px;height:32px;"></div><div style="font-size:0.78rem;color:var(--text-secondary);">Loading admin data...</div>';
    document.body.appendChild(el);
  }
  if (el) el.style.display = on ? 'flex' : 'none';
}

// ---- Init ----
document.addEventListener('DOMContentLoaded', async () => {
  if (sessionStorage.getItem('exile_admin') === 'true') {
    await showPanel();
  }

  document.getElementById('adminPass').addEventListener('keydown', e => {
    if (e.key === 'Enter') adminLogin();
  });

  document.querySelectorAll('.sidebar-nav-item[data-page]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchPage(btn.dataset.page);
      closeSidebarMobile();
    });
  });

  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.classList.remove('visible');
    });
  });
});

// ---- Sidebar toggle (mobile) ----
function toggleSidebar() {
  const sidebar = document.querySelector('.admin-sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  sidebar.classList.toggle('open');
  backdrop.classList.toggle('visible');
}

function closeSidebarMobile() {
  const sidebar = document.querySelector('.admin-sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  sidebar.classList.remove('open');
  backdrop.classList.remove('visible');
}

// ---- Page navigation ----
function switchPage(page) {
  document.querySelectorAll('.admin-page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.sidebar-nav-item[data-page]').forEach(b => b.classList.remove('active'));
  document.getElementById('page-' + page).classList.add('active');
  document.querySelector(`[data-page="${page}"]`).classList.add('active');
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
  const orders = cache.orders;
  const products = cache.products;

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
  const products = cache.products;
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

function openProductModal() {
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
  const p = cache.products.find(x => x.id === id);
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

async function saveProduct() {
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

  try {
    if (editId) {
      await updateDoc(doc(db, 'products', editId), data);
      const idx = cache.products.findIndex(p => p.id === editId);
      if (idx >= 0) cache.products[idx] = { ...cache.products[idx], ...data };
    } else {
      const newId = 'p' + uid();
      const newProduct = { id: newId, ...data };
      await setDoc(doc(db, 'products', newId), newProduct);
      cache.products.push(newProduct);
    }
    closeModal('productModal');
    renderAll();
    showToast('Product saved');
  } catch (e) {
    showToast('Error saving product');
    console.error(e);
  }
}

async function deleteProduct(id) {
  if (!confirm('Delete this product?')) return;
  try {
    await deleteDoc(doc(db, 'products', id));
    cache.products = cache.products.filter(p => p.id !== id);
    renderAll();
    showToast('Product deleted');
  } catch (e) {
    showToast('Error deleting product');
    console.error(e);
  }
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
  const orders = cache.orders;
  const products = cache.products;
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
  const products = cache.products;
  const select = document.getElementById('orderProduct');
  select.innerHTML = products.map(p => `<option value="${p.id}">${p.name} — ${fmtMoney(p.price)}</option>`).join('');
  document.getElementById('orderEmail').value = '';
  document.getElementById('orderUsername').value = '';
  document.getElementById('orderKey').value = '';
  document.getElementById('orderSendEmail').classList.add('on');
  document.getElementById('orderModal').classList.add('visible');
}

async function createOrder() {
  const email = document.getElementById('orderEmail').value.trim();
  const username = document.getElementById('orderUsername').value.trim();
  const productId = document.getElementById('orderProduct').value;
  const key = document.getElementById('orderKey').value.trim() || genKey();
  const sendEmail = document.getElementById('orderSendEmail').classList.contains('on');
  const product = cache.products.find(p => p.id === productId);

  if (!email || !username || !productId) return;

  try {
    let customer = cache.customers.find(c => c.email === email);
    if (!customer) {
      const custId = 'c' + uid();
      customer = { id: custId, username, email, joined: new Date().toISOString() };
      await setDoc(doc(db, 'customers', custId), customer);
      cache.customers.push(customer);
    }

    const orderId = 'ORD-' + String(cache.orders.length + 1).padStart(3, '0');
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

    await setDoc(doc(db, 'orders', orderId), order);
    cache.orders.push(order);
    closeModal('orderModal');
    renderAll();

    if (sendEmail) {
      showToast(`Order ${orderId} created and delivered to ${email}`);
    } else {
      showToast(`Order ${orderId} created — pending delivery`);
    }
  } catch (e) {
    showToast('Error creating order');
    console.error(e);
  }
}

async function deliverOrder(id) {
  try {
    await updateDoc(doc(db, 'orders', id), { delivery: 'delivered' });
    const idx = cache.orders.findIndex(o => o.id === id);
    if (idx >= 0) {
      cache.orders[idx].delivery = 'delivered';
      renderAll();
      showToast(`${id} marked as delivered`);
    }
  } catch (e) {
    showToast('Error updating order');
    console.error(e);
  }
}

async function deleteOrder(id) {
  if (!confirm('Delete this order?')) return;
  try {
    await deleteDoc(doc(db, 'orders', id));
    cache.orders = cache.orders.filter(o => o.id !== id);
    renderAll();
    showToast('Order deleted');
  } catch (e) {
    showToast('Error deleting order');
    console.error(e);
  }
}

// ---- CUSTOMERS ----
function renderCustomers() {
  const customers = cache.customers;
  const orders = cache.orders;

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

async function addCustomer() {
  const username = document.getElementById('custUsername').value.trim();
  const email = document.getElementById('custEmail').value.trim();
  if (!username || !email) return;

  try {
    const custId = 'c' + uid();
    const customer = { id: custId, username, email, joined: new Date().toISOString() };
    await setDoc(doc(db, 'customers', custId), customer);
    cache.customers.push(customer);
    closeModal('customerModal');
    renderAll();
    showToast('Customer added');
  } catch (e) {
    showToast('Error adding customer');
    console.error(e);
  }
}

function viewCustomer(id) {
  switchPage('orders');
}

async function deleteCustomer(id) {
  if (!confirm('Delete this customer? Their orders will remain.')) return;
  try {
    await deleteDoc(doc(db, 'customers', id));
    cache.customers = cache.customers.filter(c => c.id !== id);
    renderAll();
    showToast('Customer deleted');
  } catch (e) {
    showToast('Error deleting customer');
    console.error(e);
  }
}

// ---- DELIVERABLES ----
function renderDeliverables() {
  const d = cache.deliverables;
  document.getElementById('deliverableUrl').value = d.url || '';
  document.getElementById('deliverableVersion').value = d.version || '1.0';
  document.getElementById('deliverableFiles').value = d.files || '';
}

async function saveDeliverables() {
  const data = {
    url: document.getElementById('deliverableUrl').value.trim(),
    version: document.getElementById('deliverableVersion').value.trim(),
    files: document.getElementById('deliverableFiles').value
  };
  try {
    await saveConfig('deliverables', data);
    cache.deliverables = data;
    showToast('Deliverable configuration saved');
  } catch (e) {
    showToast('Error saving deliverables');
    console.error(e);
  }
}

function previewEmail() {
  const subject = document.getElementById('emailSubject').value;
  const body = document.getElementById('emailBody').value;
  const d = cache.deliverables;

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
  const s = cache.status;
  document.getElementById('cheatStatusSelect').value = s.cheatStatus || 'undetected';
  document.getElementById('gameVersion').value = s.gameVersion || '';
  document.getElementById('daysUd').value = s.daysUndetected || 0;
}

async function saveStatus() {
  const data = {
    cheatStatus: document.getElementById('cheatStatusSelect').value,
    gameVersion: document.getElementById('gameVersion').value.trim(),
    daysUndetected: parseInt(document.getElementById('daysUd').value) || 0
  };
  try {
    await saveConfig('status', data);
    cache.status = data;
    showToast('Status updated — changes reflect on the public status page');
  } catch (e) {
    showToast('Error saving status');
    console.error(e);
  }
}

// ---- INCIDENTS ----
function renderIncidents() {
  const incidents = cache.incidents;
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

async function addIncident() {
  const title = document.getElementById('incidentTitle').value.trim();
  const desc = document.getElementById('incidentDesc').value.trim();
  const severity = document.getElementById('incidentSeverity').value;

  if (!title) return;

  try {
    const incidentId = 'i' + uid();
    const incident = { id: incidentId, title, desc, severity, date: new Date().toISOString() };
    await setDoc(doc(db, 'incidents', incidentId), incident);
    cache.incidents.push(incident);

    document.getElementById('incidentTitle').value = '';
    document.getElementById('incidentDesc').value = '';
    renderIncidents();
    showToast('Incident posted');
  } catch (e) {
    showToast('Error posting incident');
    console.error(e);
  }
}

async function deleteIncident(id) {
  if (!confirm('Delete this incident?')) return;
  try {
    await deleteDoc(doc(db, 'incidents', id));
    cache.incidents = cache.incidents.filter(i => i.id !== id);
    renderIncidents();
    showToast('Incident deleted');
  } catch (e) {
    showToast('Error deleting incident');
    console.error(e);
  }
}

// ---- SETTINGS ----
async function saveSettings() {
  const current = cache.settings;
  const newUser = document.getElementById('settingsUser').value.trim();
  const newPass = document.getElementById('settingsPass').value;
  const sellerKey = document.getElementById('settingsSellerKey').value.trim();

  const data = {
    username: newUser || current.username,
    password: newPass || current.password,
    sellerKey
  };

  try {
    await saveConfig('settings', data);
    cache.settings = data;
    showToast('Settings saved');
  } catch (e) {
    showToast('Error saving settings');
    console.error(e);
  }
}

// ---- Helpers ----
function closeModal(id) {
  document.getElementById(id).classList.remove('visible');
}

function updatePendingBadge() {
  const orders = cache.orders;
  const pending = orders.filter(o => o.delivery === 'pending').length;
  const badge = document.getElementById('pendingBadge');
  if (pending > 0) {
    badge.textContent = pending;
    badge.style.display = 'block';
  } else {
    badge.style.display = 'none';
  }
}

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

// ---- Expose to window for inline onclick handlers ----
Object.assign(window, {
  adminLogin, adminLogout, switchPage, toggleSidebar,
  openProductModal, editProduct, saveProduct, deleteProduct,
  filterOrders, openOrderModal, createOrder, deliverOrder, deleteOrder,
  openCustomerModal, addCustomer, viewCustomer, deleteCustomer,
  saveDeliverables, previewEmail,
  saveStatus, addIncident, deleteIncident,
  saveSettings, closeModal
});
