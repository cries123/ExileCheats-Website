/* ============================================================
   Exile Cheats — stand-ins for Firestore, Firebase Auth, Storage
   and the network, used only by the tests. Nothing here talks to
   a real service.

   FakeFirestore supports exactly what the server code uses:
   collection().doc().get/set/update/delete, collection().add(),
   where(field, '==', value).limit(n).get(), batch(), and
   runTransaction() with the two rules of the real thing that
   matter for correctness:
     - every read must come before the first write;
     - if a document read by the transaction was changed by someone
       else before it commits, the whole function runs again.
   Reads inside a transaction yield to the event loop, so two
   transactions started together really do interleave.
   ============================================================ */

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

class Snapshot {
  constructor(ref, data) {
    this.ref = ref;
    this.id = ref.id;
    this.exists = data !== undefined;
    this._data = data;
  }
  data() { return clone(this._data); }
}

class QuerySnapshot {
  constructor(docs) {
    this.docs = docs;
    this.size = docs.length;
    this.empty = docs.length === 0;
  }
  forEach(fn) { this.docs.forEach(fn); }
}

class DocRef {
  constructor(db, collection, id) {
    this.db = db;
    this.collection = collection;
    this.id = id;
    this.path = `${collection}/${id}`;
  }
  async get() { return new Snapshot(this, this.db._read(this.path)); }
  async set(data, options) { this.db._write(this.path, data, options); }
  async update(data) { this.db._update(this.path, data); }
  async delete() { this.db._delete(this.path); }
}

class Query {
  constructor(db, collection, filters = [], max = null) {
    this.db = db;
    this.collection = collection;
    this.filters = filters;
    this.max = max;
  }
  where(field, op, value) {
    if (op !== '==') throw new Error(`FakeFirestore only supports ==, got ${op}`);
    return new Query(this.db, this.collection, [...this.filters, [field, value]], this.max);
  }
  limit(n) { return new Query(this.db, this.collection, this.filters, n); }
  _run() {
    const docs = [];
    for (const [id, data] of this.db._collection(this.collection)) {
      if (this.filters.every(([field, value]) => data[field] === value)) {
        docs.push(new Snapshot(new DocRef(this.db, this.collection, id), data));
        if (this.max !== null && docs.length >= this.max) break;
      }
    }
    return new QuerySnapshot(docs);
  }
  async get() { return this._run(); }
}

class CollectionRef extends Query {
  doc(id) {
    if (id === undefined) id = 'auto' + (++this.db._autoId);
    if (typeof id !== 'string' || !id || id.includes('/')) throw new Error(`Invalid document id: ${id}`);
    return new DocRef(this.db, this.collection, id);
  }
  async add(data) {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }
}

class Batch {
  constructor(db) { this.db = db; this.ops = []; }
  set(ref, data, options) { this.ops.push(() => this.db._write(ref.path, data, options)); return this; }
  update(ref, data) { this.ops.push(() => this.db._update(ref.path, data)); return this; }
  delete(ref) { this.ops.push(() => this.db._delete(ref.path)); return this; }
  async commit() { for (const op of this.ops) op(); }
}

class Transaction {
  constructor(db) {
    this.db = db;
    this.reads = new Map();   // path → version seen
    this.writes = [];
  }
  async get(target) {
    if (this.writes.length) throw new Error('Firestore transactions require all reads to be executed before all writes.');
    await tick();
    if (target instanceof DocRef) {
      this.reads.set(target.path, this.db._version(target.path));
      return new Snapshot(target, this.db._read(target.path));
    }
    const result = target._run();
    for (const doc of result.docs) this.reads.set(doc.ref.path, this.db._version(doc.ref.path));
    return result;
  }
  set(ref, data, options) { this.writes.push(() => this.db._write(ref.path, data, options)); return this; }
  update(ref, data) { this.writes.push(() => this.db._update(ref.path, data)); return this; }
  delete(ref) { this.writes.push(() => this.db._delete(ref.path)); return this; }
  _unchanged() {
    for (const [path, version] of this.reads) {
      if (this.db._version(path) !== version) return false;
    }
    return true;
  }
}

export class FakeFirestore {
  constructor(seed = {}) {
    this._data = new Map();
    this._versions = new Map();
    this._autoId = 0;
    this.transactionAttempts = 0;
    for (const [collection, docs] of Object.entries(seed)) {
      for (const [id, data] of Object.entries(docs)) this._write(`${collection}/${id}`, data);
    }
  }

  collection(name) { return new CollectionRef(this, name); }
  batch() { return new Batch(this); }

  async runTransaction(fn) {
    for (let attempt = 0; attempt < 5; attempt++) {
      this.transactionAttempts++;
      const tx = new Transaction(this);
      const result = await fn(tx);
      if (tx._unchanged()) {
        for (const write of tx.writes) write();
        return result;
      }
    }
    throw Object.assign(new Error('Transaction was aborted after too many attempts'), { code: 10 });
  }

  /* ---- helpers for the tests ---- */
  seed(collection, id, data) { this._write(`${collection}/${id}`, data); }
  read(collection, id) { return clone(this._collection(collection).get(id)); }
  all(collection) { return [...this._collection(collection)].map(([id, data]) => ({ id, ...clone(data) })); }

  /* ---- internals ---- */
  _collection(name) {
    if (!this._data.has(name)) this._data.set(name, new Map());
    return this._data.get(name);
  }
  _split(path) {
    const i = path.indexOf('/');
    return [path.slice(0, i), path.slice(i + 1)];
  }
  _version(path) { return this._versions.get(path) || 0; }
  _bump(path) { this._versions.set(path, this._version(path) + 1); }
  _read(path) {
    const [collection, id] = this._split(path);
    return clone(this._collection(collection).get(id));
  }
  _write(path, data, options) {
    const [collection, id] = this._split(path);
    const docs = this._collection(collection);
    const next = options && options.merge && docs.has(id) ? { ...docs.get(id), ...clone(data) } : clone(data);
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    docs.set(id, next);
    this._bump(path);
  }
  _update(path, data) {
    const [collection, id] = this._split(path);
    const docs = this._collection(collection);
    if (!docs.has(id)) throw Object.assign(new Error(`No document to update: ${path}`), { code: 5 });
    docs.set(id, { ...docs.get(id), ...clone(data) });
    this._bump(path);
  }
  _delete(path) {
    const [collection, id] = this._split(path);
    this._collection(collection).delete(id);
    this._bump(path);
  }
}

/* ---- Firebase Auth ---- */
const authError = (code) => Object.assign(new Error(code), { code });

export class FakeAuth {
  constructor() {
    this.users = new Map();    // uid → { uid, email, emailVerified }
    this.tokens = new Map();   // token → decoded claims
    this.deleted = [];
    this.linksMade = [];
  }
  /* Adds a user and returns a token that signs them in. */
  addUser({ uid, email, emailVerified = true, tokenVerified, authTime = Date.now() }) {
    this.users.set(uid, { uid, email, emailVerified, disabled: false });
    const token = `token-${uid}`;
    this.tokens.set(token, {
      uid,
      email,
      email_verified: tokenVerified === undefined ? emailVerified : tokenVerified,
      auth_time: Math.floor(authTime / 1000)
    });
    return token;
  }
  async verifyIdToken(token) {
    const decoded = this.tokens.get(token);
    if (!decoded) throw authError('auth/argument-error');
    return { ...decoded };
  }
  async getUser(uid) {
    const user = this.users.get(uid);
    if (!user) throw authError('auth/user-not-found');
    return { ...user, metadata: { creationTime: user.createdAt || null, lastSignInTime: user.lastSignIn || null } };
  }
  async updateUser(uid, changes) {
    const user = this.users.get(uid);
    if (!user) throw authError('auth/user-not-found');
    Object.assign(user, changes);
    return { ...user };
  }
  async revokeRefreshTokens(uid) {
    if (!this.users.has(uid)) throw authError('auth/user-not-found');
    (this.revoked = this.revoked || []).push(uid);
  }
  async getUserByEmail(email) {
    for (const user of this.users.values()) {
      if (user.email && user.email.toLowerCase() === String(email).toLowerCase()) return { ...user };
    }
    throw authError('auth/user-not-found');
  }
  async generateEmailVerificationLink(email) {
    await this.getUserByEmail(email);
    this.linksMade.push({ mode: 'verifyEmail', email });
    return 'https://exile-d3f11.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=VERIFY-CODE-123&apiKey=fake&lang=en';
  }
  async generatePasswordResetLink(email) {
    await this.getUserByEmail(email);
    this.linksMade.push({ mode: 'resetPassword', email });
    return 'https://exile-d3f11.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=RESET-CODE-456&apiKey=fake&lang=en';
  }
  /* Like the real listUsers: pages of at most max, in no particular order. */
  async listUsers(max = 1000, pageToken) {
    const all = [...this.users.values()];
    const start = pageToken ? Number(pageToken) : 0;
    const page = all.slice(start, start + max).map(u => ({
      uid: u.uid, email: u.email, emailVerified: u.emailVerified, disabled: Boolean(u.disabled),
      metadata: { creationTime: u.createdAt || null, lastSignInTime: u.lastSignIn || null }
    }));
    return { users: page, pageToken: start + max < all.length ? String(start + max) : undefined };
  }
  async deleteUser(uid) {
    if (!this.users.has(uid)) throw authError('auth/user-not-found');
    this.users.delete(uid);
    this.deleted.push(uid);
  }
}

/* ---- Firebase Storage ---- */
export class FakeBucket {
  constructor(files = []) {
    this.files = new Set(files);
    this.signed = [];
  }
  file(path) {
    return {
      exists: async () => [this.files.has(path)],
      getSignedUrl: async (options) => {
        this.signed.push({ path, options });
        return [`https://storage.example.test/${encodeURIComponent(path)}?signed=1`];
      }
    };
  }
}

/* ---- The network: Resend and KeyAuth ----
   keyauth.licenses: { [key]: { status, usedby, usedon, duration } }
   keyauth.users:    { [username]: { hwid, banned, subscriptions: [{ subscription, expiry }] } }
   Set `keyauth.down = true` or `resend.fail = true` to make them fail. */
export function installFetch({ keyauth = {}, resend = {}, discord = {} } = {}) {
  const state = {
    keyauth: { licenses: {}, users: {}, down: false, calls: [], ...keyauth },
    resend: { fail: false, sent: [], ...resend },
    // Discord: threads made and messages posted, in order. fail = true answers 500.
    discord: { fail: false, threads: [], messages: [], ...discord },
    other: []
  };
  const original = globalThis.fetch;

  const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json' }
  });

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);

    if (url.host === 'api.resend.com') {
      const message = JSON.parse(init.body);
      if (state.resend.fail) {
        return reply(403, { statusCode: 403, name: 'validation_error', message: 'The domain is not verified. SECRET-UPSTREAM-DETAIL' });
      }
      state.resend.sent.push({ ...message, authorization: init.headers.authorization });
      return reply(200, { id: 'email-' + state.resend.sent.length });
    }

    if (url.host === 'discord.com') {
      const d = state.discord;
      if (d.fail) return reply(500, { message: 'Internal Server Error SECRET-DISCORD-DETAIL' });
      const body = init.body ? JSON.parse(init.body) : {};
      const auth = (init.headers && (init.headers.authorization || init.headers.Authorization)) || '';
      let m = new RegExp('^/api/v10/invites/([^/]+)$').exec(url.pathname);
      if (m && (init.method || 'GET') === 'GET') {
        const invite = (d.invites || {})[m[1]];
        if (!invite) return reply(404, { message: 'Unknown Invite', code: 10006 });
        d.inviteCalls = (d.inviteCalls || 0) + 1;
        return reply(200, { code: m[1], approximate_member_count: invite.members, approximate_presence_count: invite.online });
      }
      m = new RegExp('^/api/v10/channels/([^/]+)/threads$').exec(url.pathname);
      if (m && init.method === 'POST') {
        const thread = { id: 'thread-' + (d.threads.length + 1), parent: m[1], name: body.name, auth };
        d.threads.push(thread);
        return reply(201, { id: thread.id, name: thread.name });
      }
      m = new RegExp('^/api/v10/channels/([^/]+)/messages/([^/]+)$').exec(url.pathname);
      if (m && init.method === 'DELETE') {
        (d.deleted || (d.deleted = [])).push({ channel: m[1], id: m[2], auth });
        return new Response(null, { status: 204 });
      }
      m = new RegExp('^/api/v10/channels/([^/]+)/messages$').exec(url.pathname);
      if (m && init.method === 'POST') {
        const message = { id: 'msg-' + (d.messages.length + 1), channel: m[1], ...body, auth };
        d.messages.push(message);
        return reply(200, { id: message.id });
      }
      return reply(404, { message: 'Unknown route' });
    }

    if (url.host === 'keyauth.win') {
      const type = url.searchParams.get('type');
      const key = url.searchParams.get('key');
      const user = url.searchParams.get('user');
      state.keyauth.calls.push({ type, key, user, sellerkey: url.searchParams.get('sellerkey') });
      if (state.keyauth.down) throw new TypeError('fetch failed');

      if (type === 'info') {
        const license = state.keyauth.licenses[key];
        if (!license) return reply(200, { success: false, message: 'Key Not Found' });
        return reply(200, {
          success: true,
          duration: String(license.duration ?? 604800),
          hwid: '',
          note: '',
          status: license.status || 'Not Used',
          level: '1',
          createdby: 'owner',
          usedby: license.usedby ?? '',
          usedon: license.usedon ? String(license.usedon) : '',
          creationdate: '1700000000'
        });
      }
      if (type === 'userdata') {
        const record = state.keyauth.users[user];
        if (!record) return reply(200, { success: false, message: 'User not found' });
        return reply(200, {
          success: true,
          username: user,
          subscriptions: record.subscriptions || [],
          ip: '203.0.113.9',
          hwid: record.hwid ?? null,
          banned: record.banned ?? null,
          createdate: '1700000000',
          lastlogin: '1700000500',
          cooldown: null,
          token: 'abc'
        });
      }
      if (type === 'resetuser') {
        const record = state.keyauth.users[user];
        if (!record || !record.hwid) return reply(200, { success: false, message: 'Failed to reset user!' });
        record.hwid = null;
        return reply(200, { success: true, message: 'Successfully reset user!' });
      }
      // Staff changes. Every call is also kept in calls with its parameters.
      const params = Object.fromEntries(url.searchParams);
      delete params.sellerkey;
      state.keyauth.calls[state.keyauth.calls.length - 1].params = params;
      if (state.keyauth.refuse && state.keyauth.refuse.includes(type)) return reply(200, { success: false, message: 'Refused' });
      const nowS = () => Math.floor(Date.now() / 1000);
      const subOf = (record) => {
        record.subscriptions = record.subscriptions || [];
        let sub = record.subscriptions.find(x => x.subscription === params.sub);
        if (!sub) { sub = { subscription: params.sub, expiry: String(nowS()) }; record.subscriptions.push(sub); }
        return sub;
      };
      if (type === 'extend') {
        const days = Number(params.expiry);
        const targets = user === 'all'
          ? Object.values(state.keyauth.users).filter(r => (r.subscriptions || []).some(x => x.subscription === params.sub && Number(x.expiry) > nowS()))
          : [state.keyauth.users[user]].filter(Boolean);
        if (!targets.length && user !== 'all') return reply(200, { success: false, message: 'User not found' });
        for (const record of targets) {
          const sub = subOf(record);
          sub.expiry = String(Math.max(Number(sub.expiry), nowS()) + days * 86400);
        }
        return reply(200, { success: true, message: 'Extended' });
      }
      if (type === 'subtract') {
        const record = state.keyauth.users[user];
        if (!record) return reply(200, { success: false, message: 'User not found' });
        const sub = subOf(record);
        sub.expiry = String(Number(sub.expiry) - Number(params.seconds));
        return reply(200, { success: true, message: 'Subtracted' });
      }
      if (type === 'add') {
        const amount = Number(params.amount);
        if (amount > 100) return reply(200, { success: false, message: 'You can only generate 100 licenses at a time' });
        const made = [];
        for (let i = 0; i < amount; i++) {
          state.keyauth.made = (state.keyauth.made || 0) + 1;
          // Random-looking but unique: the * become letters, then a counter.
          const unique = params.mask.split('*').join('K') + '-' + String(state.keyauth.made).padStart(4, '0');
          state.keyauth.licenses[unique] = { status: 'Not Used', duration: Number(params.expiry) * 86400, level: params.level, note: params.note || '' };
          made.push(unique);
        }
        return reply(200, amount === 1
          ? { success: true, message: 'Licenses successfully generated', key: made[0] }
          : { success: true, message: 'Licenses successfully generated', keys: made });
      }
      if (type === 'ban' || type === 'unban') {
        const license = state.keyauth.licenses[key];
        if (!license) return reply(200, { success: false, message: 'Key not found' });
        license.status = type === 'ban' ? 'Banned' : (license.usedby ? 'Used' : 'Not Used');
        license.banReason = type === 'ban' ? params.reason : null;
        return reply(200, { success: true, message: type === 'ban' ? 'Successfully banned license' : 'Successfully unbanned license' });
      }
      if (type === 'banuser' || type === 'unbanuser') {
        const record = state.keyauth.users[user];
        if (!record) return reply(200, { success: false, message: 'User not found' });
        record.banned = type === 'banuser' ? params.reason : null;
        return reply(200, { success: true, message: 'Done' });
      }
      return reply(200, { success: false, message: 'Type not specified' });
    }

    state.other.push(url.href);
    throw new Error(`Unexpected network call in a test: ${url.host}`);
  };

  state.restore = () => { globalThis.fetch = original; };
  return state;
}

/* ---- One-call set-up for an endpoint test ---- */
export function post(path, { token, body, headers = {}, method = 'POST', rawBody } = {}) {
  const all = { 'content-type': 'application/json', ...headers };
  if (token) all.authorization = `Bearer ${token}`;
  const init = { method, headers: all };
  if (method !== 'GET' && method !== 'HEAD') init.body = rawBody !== undefined ? rawBody : JSON.stringify(body || {});
  return new Request(`https://exilecheats.net${path}`, init);
}

export async function call(endpoint, path, options = {}, context = { ip: '198.51.100.7' }) {
  const response = await endpoint(post(path, options), context);
  const data = await response.json();
  return { status: response.status, data, response };
}

/* Silences console.error for a test that expects failures to be logged,
   and hands back what was logged. */
export function captureErrors() {
  const original = console.error;
  const lines = [];
  console.error = (...args) => { lines.push(args.map(a => (a instanceof Error ? a.stack || a.message : String(a))).join(' ')); };
  return { lines, restore: () => { console.error = original; } };
}

/* ---- A whole fake world: Firebase, the network and the environment ---- */
import { setServicesForTests } from '../admin.mjs';

const ENV_NAMES = ['FIREBASE_SERVICE_ACCOUNT', 'FIREBASE_SERVICE_ACCOUNT_KEY', 'RESEND_API_KEY', 'MAIL_FROM', 'MAIL_REPLY_TO', 'KEYAUTH_SELLER_KEY', 'SITE_URL', 'STORAGE_BUCKET', 'DISCORD_BOT_TOKEN', 'DISCORD_CHAT_CHANNEL_ID', 'DISCORD_OWNER_ID', 'CHAT_BOT_SECRET', 'DISCORD_INVITE'];

export const ADMIN = 'nG3q2yxpVUZ2JGOMlpQHyIDPA0A2';

export function world({ seed = {}, files = [], keyauth, resend, discord, env = {} } = {}) {
  const saved = {};
  for (const name of ENV_NAMES) { saved[name] = process.env[name]; delete process.env[name]; }
  // Placeholder values: nothing in the tests reaches a real service.
  Object.assign(process.env, { RESEND_API_KEY: 'test-resend-key', KEYAUTH_SELLER_KEY: 'test-seller-key-0123456789abcdef' }, env);
  for (const [name, value] of Object.entries(env)) if (value === null) delete process.env[name];

  const db = new FakeFirestore(seed);
  const auth = new FakeAuth();
  const bucket = new FakeBucket(files);
  setServicesForTests({ auth, db, bucket });
  const net = installFetch({ keyauth, resend, discord });

  return {
    db, auth, bucket, net,
    close() {
      net.restore();
      setServicesForTests(null);
      for (const name of ENV_NAMES) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
  };
}
