/* ============================================================
   Exile Cheats — Admin Panel Logic
   Firebase Auth + Firestore-backed CRUD
   ============================================================ */

import {
  db, auth, collection, doc, getDoc, getDocs, setDoc, addDoc,
  updateDoc, deleteDoc, query, orderBy, onSnapshot, serverTimestamp,
  signInWithEmailAndPassword, onAuthStateChanged, signOut, updatePassword
} from './firebase.js';

// ---- Local cache (loaded from Firestore on init) ----
let cache = {
  products: [],
  orders: [],
  customers: [],
  incidents: [],
  resellers: [],
  status: {},
  deliverables: {},
  settings: {}
};

// ---- Default seed data (products only — orders/customers come from real usage) ----
const DEFAULT_PRODUCTS = [
  { id: 'p1', name: '1 Day Pass', price: 5.99, duration: 1, desc: '24-hour full access', features: ['Full ESP Suite','Precision Aimbot','Live Radar','Loot ESP','Auto Updates'], featured: false },
  { id: 'p2', name: '7 Day Pass', price: 14.99, duration: 7, desc: '7-day full access — most popular', features: ['Full ESP Suite','Precision Aimbot','Live Radar','Loot ESP','Auto Updates','Priority Support'], featured: true },
  { id: 'p3', name: '30 Day Pass', price: 29.99, duration: 30, desc: '30-day full access — best value', features: ['Full ESP Suite','Precision Aimbot','Live Radar','Loot ESP','Auto Updates','Priority Support','Config Sharing'], featured: false }
];

const DEFAULT_STATUS = { cheatStatus: 'undetected', gameVersion: 'v2.4.1', daysUndetected: 47 };
const DEFAULT_DELIVERABLES = { url: '', version: '1.0', files: 'ExileRR.exe\nWebView2Loader.dll\nread.sys\nREADME.txt' };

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

function esc(s) {
  if (s == null) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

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

  cache.orders = await loadCollection('orders');
  cache.customers = await loadCollection('customers');
  cache.incidents = await loadCollection('incidents');

  const status = await loadConfig('status');
  cache.status = status || { ...DEFAULT_STATUS };
  if (!status) await saveConfig('status', DEFAULT_STATUS);

  const deliverables = await loadConfig('deliverables');
  cache.deliverables = deliverables || { ...DEFAULT_DELIVERABLES };
  if (!deliverables) await saveConfig('deliverables', DEFAULT_DELIVERABLES);

  cache.resellers = await loadCollection('resellers');

  const settings = await loadConfig('settings');
  cache.settings = settings || {};
}

// ---- Auth (Firebase Auth) ----
// Must match isAdmin() in firestore.rules. Forum members have email accounts in the same
// Firebase project, so being signed in is not enough to be shown the panel.
const ADMIN_EMAIL = 'criesemail123@gmail.com';
const isAdminUser = (user) => !!user && !user.isAnonymous && user.email === ADMIN_EMAIL;

async function adminLogin() {
  const email = document.getElementById('adminUser').value.trim();
  const pass = document.getElementById('adminPass').value;
  const btn = document.querySelector('#adminLogin .btn-primary');
  const err = document.getElementById('loginError');

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="display:inline-block;width:16px;height:16px;border-width:2px;margin:0 auto;"></span>';
  err.classList.remove('visible');

  try {
    const cred = await signInWithEmailAndPassword(auth, email, pass);
    if (!isAdminUser(cred.user)) {
      await signOut(auth);
      err.textContent = 'This account does not have admin access.';
      err.classList.add('visible');
    }
  } catch (e) {
    let msg = 'Invalid credentials.';
    if (e.code === 'auth/invalid-email') msg = 'Enter a valid email address.';
    else if (e.code === 'auth/user-not-found') msg = 'No admin account found for this email.';
    else if (e.code === 'auth/wrong-password' || e.code === 'auth/invalid-credential') msg = 'Wrong password.';
    else if (e.code === 'auth/too-many-requests') msg = 'Too many attempts. Try again later.';
    else if (e.code === 'auth/network-request-failed') msg = 'Network error. Check your connection.';
    err.textContent = msg;
    err.classList.add('visible');
  }

  btn.disabled = false;
  btn.textContent = 'Sign In';
}

function adminLogout() {
  signOut(auth).then(() => location.reload());
}

async function showPanel() {
  document.getElementById('adminLogin').style.display = 'none';
  document.getElementById('adminPanel').style.display = 'flex';

  showLoading(true);
  try {
    await initDefaults();
    renderAll();
  } catch (e) {
    showToast('Error loading data');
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
document.addEventListener('DOMContentLoaded', () => {
  // Listen for Firebase Auth state changes
  onAuthStateChanged(auth, async (user) => {
    // The dashboard signs visitors in anonymously on the same Firebase app; that is not an admin session.
    if (isAdminUser(user)) {
      await showPanel();
    } else {
      document.getElementById('adminLogin').style.display = 'flex';
      document.getElementById('adminPanel').style.display = 'none';
    }
  });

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
  renderResellers();
  renderSettings();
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
      <td class="mono">${esc(o.id)}</td>
      <td>${esc(o.username) || '—'}</td>
      <td>${prod ? esc(prod.name) : '—'}</td>
      <td>${fmtMoney(o.amount)}</td>
      <td><span class="delivery-badge ${esc(o.delivery)}">${esc(o.delivery)}</span></td>
      <td class="mono">${fmtDate(o.date)}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text-tertiary);">No orders yet</td></tr>';
}

// ---- PRODUCTS ----
function renderProducts() {
  const products = cache.products;
  const tbody = document.getElementById('productsBody');
  tbody.innerHTML = products.map(p => `<tr>
    <td data-label="Name"><strong style="color:var(--text-primary);">${esc(p.name)}</strong><br><span class="mono">${esc(p.desc)}</span></td>
    <td data-label="Price" style="color:var(--text-primary);font-weight:600;">${fmtMoney(p.price)}</td>
    <td data-label="Duration">${p.duration} day${p.duration !== 1 ? 's' : ''}</td>
    <td data-label="Features">${p.features?.length || 0} features</td>
    <td data-label="Featured">${p.featured ? '<span style="color:var(--red);font-weight:600;">Yes</span>' : '—'}</td>
    <td data-label="">
      <div class="table-actions">
        <button onclick="editProduct('${esc(p.id)}')">Edit</button>
        <button class="danger" onclick="deleteProduct('${esc(p.id)}')">Delete</button>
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
      <td data-label="Order" class="mono">${esc(o.id)}</td>
      <td data-label="User">${esc(o.username) || '—'}</td>
      <td data-label="Email" class="mono" style="max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(o.email) || '—'}</td>
      <td data-label="Product">${prod ? esc(prod.name) : '—'}</td>
      <td data-label="Key" class="mono" style="font-size:0.68rem;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(o.key)}">${esc(o.key)}</td>
      <td data-label="Status"><span class="delivery-badge ${esc(o.delivery)}">${esc(o.delivery)}</span></td>
      <td data-label="Date" class="mono">${fmtDate(o.date)}</td>
      <td data-label="">
        <div class="table-actions">
          ${o.delivery === 'pending' ? `<button class="deliver" onclick="deliverOrder('${esc(o.id)}')">Deliver</button>` : ''}
          <button class="danger" onclick="deleteOrder('${esc(o.id)}')">Delete</button>
        </div>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="8" style="text-align:center;padding:32px;color:var(--text-tertiary);">No orders found</td></tr>';
}

function openOrderModal() {
  const products = cache.products;
  const select = document.getElementById('orderProduct');
  select.innerHTML = products.map(p => `<option value="${esc(p.id)}">${esc(p.name)} — ${fmtMoney(p.price)}</option>`).join('');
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
      <td data-label="User" style="color:var(--text-primary);font-weight:500;">${esc(c.username)}</td>
      <td data-label="Email" class="mono">${esc(c.email)}</td>
      <td data-label="Orders">${custOrders.length}</td>
      <td data-label="Key" class="mono" style="font-size:0.68rem;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(activeKey?.key)}">${esc(activeKey?.key) || '—'}</td>
      <td data-label="Joined" class="mono">${fmtDate(c.joined)}</td>
      <td data-label="">
        <div class="table-actions">
          <button onclick="viewCustomer('${esc(c.id)}')">View</button>
          <button class="danger" onclick="deleteCustomer('${esc(c.id)}')">Delete</button>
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
      <div class="email-row"><span class="el">From:</span> Exile Cheats &lt;noreply@exilecheats.net&gt;</div>
      <div class="email-row"><span class="el">To:</span> customer@example.com</div>
      <div class="email-row"><span class="el">Subject:</span> <strong style="color:var(--text-primary);">${esc(subject)}</strong></div>
    </div>
    <pre style="white-space:pre-wrap;font-family:var(--font);font-size:0.78rem;margin:0;">${esc(rendered)}</pre>
  `;
}

// ---- STATUS ----
function renderStatus() {
  const s = cache.status;
  document.getElementById('cheatStatusSelect').value = s.cheatStatus || 'undetected';
  document.getElementById('gameVersion').value = s.gameVersion || '';
  document.getElementById('daysUd').value = currentDaysUndetected(s);
}

// The public pages count the days up from `undetectedSince`, so show the same number here
// instead of the figure that was typed in on the last save.
function currentDaysUndetected(s) {
  if (s.cheatStatus === 'undetected' && s.undetectedSince) {
    const since = new Date(s.undetectedSince).getTime();
    if (!Number.isNaN(since)) return Math.max(0, Math.floor((Date.now() - since) / 86400000));
  }
  return s.daysUndetected || 0;
}

async function saveStatus() {
  const days = parseInt(document.getElementById('daysUd').value) || 0;
  const data = {
    cheatStatus: document.getElementById('cheatStatusSelect').value,
    gameVersion: document.getElementById('gameVersion').value.trim(),
    daysUndetected: days,
    // Lets the status page count the days up on its own and show when this was last changed.
    undetectedSince: new Date(Date.now() - days * 86400000).toISOString(),
    updatedAt: new Date().toISOString()
  };
  try {
    await saveConfig('status', data);
    cache.status = data;
    showToast('Status updated — changes reflect on the public status page');
  } catch (e) {
    showToast('Error saving status');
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
    <td data-label="Date" class="mono">${fmtDate(i.date)}</td>
    <td data-label="Incident">
      <strong style="color:var(--text-primary);">${esc(i.title)}</strong>
      <br><span class="mono">${esc(i.desc?.substring(0, 60))}${i.desc?.length > 60 ? '...' : ''}</span>
    </td>
    <td data-label="Severity"><span style="color:${severityColors[i.severity] || 'var(--text-tertiary)'};font-weight:600;font-size:0.72rem;">${severityLabels[i.severity] || esc(i.severity)}</span></td>
    <td data-label="">
      <div class="table-actions">
        <button class="danger" onclick="deleteIncident('${esc(i.id)}')">Delete</button>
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
  }
}

// ---- SETTINGS ----
function renderSettings() {
  const user = auth.currentUser;
  if (user) {
    document.getElementById('settingsUser').value = user.email || '';
  }
}

async function saveSettings() {
  const newPass = document.getElementById('settingsPass').value;
  const sellerKey = document.getElementById('settingsSellerKey').value.trim();

  try {
    if (newPass && newPass.length >= 6) {
      await updatePassword(auth.currentUser, newPass);
      document.getElementById('settingsPass').value = '';
      showToast('Password updated');
    } else if (newPass) {
      showToast('Password must be at least 6 characters');
      return;
    }

    await saveConfig('settings', { sellerKey });
    cache.settings = { sellerKey };
    showToast('Settings saved');
  } catch (e) {
    if (e.code === 'auth/requires-recent-login') {
      showToast('Please sign out and back in to change your password');
    } else {
      showToast('Error saving settings');
    }
  }
}

// ---- RESELLERS ----
function renderResellers() {
  const resellers = cache.resellers;
  const tbody = document.getElementById('resellersTableBody');
  if (!tbody) return;

  document.getElementById('totalResellers').textContent = resellers.length;
  document.getElementById('totalResellerBalance').textContent = fmtMoney(resellers.reduce((s, r) => s + (r.balance || 0), 0));
  document.getElementById('totalResellerKeys').textContent = resellers.reduce((s, r) => s + (r.keysSold || 0), 0);

  if (resellers.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:40px;color:var(--text-tertiary);">No resellers yet</td></tr>';
    return;
  }

  const tierColors = { bronze: '#CD7F32', silver: '#C0C0C0', gold: '#FFD700' };
  tbody.innerHTML = resellers.map(r => `
    <tr>
      <td><code style="font-size:0.72rem;color:var(--red);">${esc(r.key || r.id)}</code></td>
      <td><span style="color:${tierColors[r.tier] || '#CD7F32'};font-weight:600;text-transform:capitalize;">${esc(r.tier || 'bronze')}</span></td>
      <td>${fmtMoney(r.balance || 0)}</td>
      <td>${r.keysSold || 0}</td>
      <td>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-ghost btn-sm" style="font-size:0.65rem;padding:4px 10px;" onclick="showAddFundsModal('${esc(r.id)}')">+ Funds</button>
          <button class="btn btn-ghost btn-sm" style="font-size:0.65rem;padding:4px 10px;" onclick="editReseller('${esc(r.id)}')">Edit</button>
          <button class="btn btn-ghost btn-sm" style="font-size:0.65rem;padding:4px 10px;color:var(--red);" onclick="deleteReseller('${esc(r.id)}')">Delete</button>
        </div>
      </td>
    </tr>
  `).join('');
}

window.showAddResellerModal = function() {
  document.getElementById('resellerEditId').value = '';
  document.getElementById('resellerKey').value = '';
  document.getElementById('resellerKey').disabled = false;
  document.getElementById('resellerTierSelect').value = 'bronze';
  document.getElementById('resellerBalanceInput').value = '0';
  document.getElementById('resellerModal').classList.add('visible');
};

window.editReseller = function(id) {
  const r = cache.resellers.find(x => x.id === id);
  if (!r) return;
  document.getElementById('resellerEditId').value = id;
  document.getElementById('resellerKey').value = r.key || id;
  document.getElementById('resellerKey').disabled = true;
  document.getElementById('resellerTierSelect').value = r.tier || 'bronze';
  document.getElementById('resellerBalanceInput').value = r.balance || 0;
  document.getElementById('resellerModal').classList.add('visible');
};

window.saveReseller = async function() {
  const editId = document.getElementById('resellerEditId').value;
  const key = document.getElementById('resellerKey').value.trim();
  const tier = document.getElementById('resellerTierSelect').value;
  const balance = parseFloat(document.getElementById('resellerBalanceInput').value) || 0;

  if (!key) { showToast('Enter a license key'); return; }

  try {
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      const c = key.charCodeAt(i);
      hash = ((hash << 5) - hash) + c;
      hash |= 0;
    }
    const docId = editId || ('k' + Math.abs(hash).toString(36));

    const data = { key, tier, balance, keysSold: 0 };

    if (editId) {
      const existing = cache.resellers.find(x => x.id === editId);
      if (existing) data.keysSold = existing.keysSold || 0;
    }

    await setDoc(doc(db, 'resellers', docId), data, { merge: true });

    if (editId) {
      const idx = cache.resellers.findIndex(x => x.id === editId);
      if (idx >= 0) cache.resellers[idx] = { id: editId, ...data };
    } else {
      cache.resellers.push({ id: docId, ...data });
    }

    renderResellers();
    closeModal('resellerModal');
    showToast(editId ? 'Reseller updated' : 'Reseller added');
  } catch (e) {
    showToast('Error saving reseller');
  }
};

window.showAddFundsModal = function(id) {
  document.getElementById('fundsResellerId').value = id;
  document.getElementById('fundsAmount').value = '10';
  document.getElementById('fundsModal').classList.add('visible');
};

window.addFunds = async function() {
  const id = document.getElementById('fundsResellerId').value;
  const amount = parseFloat(document.getElementById('fundsAmount').value) || 0;
  if (amount <= 0) { showToast('Enter a valid amount'); return; }

  try {
    const r = cache.resellers.find(x => x.id === id);
    if (!r) { showToast('Reseller not found'); return; }

    r.balance = (r.balance || 0) + amount;
    await setDoc(doc(db, 'resellers', id), { balance: r.balance }, { merge: true });

    renderResellers();
    closeModal('fundsModal');
    showToast('$' + amount.toFixed(2) + ' added to balance');
  } catch (e) {
    showToast('Error adding funds');
  }
};

window.deleteReseller = async function(id) {
  if (!confirm('Delete this reseller?')) return;
  try {
    await deleteDoc(doc(db, 'resellers', id));
    cache.resellers = cache.resellers.filter(x => x.id !== id);
    renderResellers();
    showToast('Reseller deleted');
  } catch (e) {
    showToast('Error deleting reseller');
  }
};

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
