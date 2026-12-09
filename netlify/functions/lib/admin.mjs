/* ============================================================
   Exile Cheats — Firebase Admin, started on first use.
   The service-account key comes from FIREBASE_SERVICE_ACCOUNT, or
   FIREBASE_SERVICE_ACCOUNT_KEY if that is the name used in Netlify
   (the JSON file's contents, either as-is or base64-encoded).
   Without it every getter throws a `not-configured` ApiError,
   which the endpoint wrapper turns into a 503.
   ============================================================ */
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth as adminAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { notConfigured } from './errors.mjs';
import { env, DEFAULT_BUCKET } from './config.mjs';

const APP_NAME = 'exile-server';

let services = null;   // { auth, db, bucket } once started
let overrides = null;  // set by the tests

export function parseServiceAccount(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  let json = text;
  if (!text.startsWith('{')) {
    json = Buffer.from(text, 'base64').toString('utf8').trim();
  }
  let account;
  try {
    account = JSON.parse(json);
  } catch {
    return null;
  }
  if (!account || typeof account !== 'object') return null;
  if (!account.project_id || !account.client_email || !account.private_key) return null;
  // A key pasted through some dashboards arrives with literal "\n" pairs.
  account.private_key = String(account.private_key).replace(/\\n/g, '\n');
  return account;
}

/* Either name works: the Netlify setting may have been saved with _KEY on the end. */
const serviceAccountRaw = () => env('FIREBASE_SERVICE_ACCOUNT') || env('FIREBASE_SERVICE_ACCOUNT_KEY');

function start() {
  if (overrides) return overrides;
  if (services) return services;

  const raw = serviceAccountRaw();
  if (!raw) throw notConfigured();
  const account = parseServiceAccount(raw);
  if (!account) {
    console.error('[admin] The Firebase service account is set but is not a readable service-account JSON.');
    throw notConfigured();
  }

  const bucketName = env('STORAGE_BUCKET') || DEFAULT_BUCKET;
  const existing = getApps().find(a => a.name === APP_NAME);
  const app = existing || initializeApp({
    credential: cert({
      projectId: account.project_id,
      clientEmail: account.client_email,
      privateKey: account.private_key
    }),
    projectId: account.project_id,
    storageBucket: bucketName
  }, APP_NAME);

  const db = getFirestore(app);
  try { db.settings({ ignoreUndefinedProperties: true }); } catch { /* already in use */ }

  services = {
    auth: adminAuth(app),
    db,
    bucket: getStorage(app).bucket(bucketName)
  };
  return services;
}

export const getAuth = () => start().auth;
export const getDb = () => start().db;
export const getBucket = () => start().bucket;

export const firebaseConfigured = () => Boolean(overrides) || Boolean(serviceAccountRaw());

/* Tests swap in fakes; passing null goes back to the real thing. */
export function setServicesForTests(fakes) {
  overrides = fakes || null;
}
